import type {
  AssistantModelMessage,
  ContentPart,
  FinishReason,
  LanguageModelUsage,
  ModelMessage,
  ToolSet,
  Warning,
} from "ai"
import type { ChatModel } from "./model"
import type { ChatToolEntry } from "./tools"
import type { FeatureProviderAnalytics } from "@/types/analytics"
import type { StepRun } from "@/utils/chat/endings"
import type { ChatStepImage } from "@/utils/chat/images"
import type { ProjectionOptions } from "@/utils/chat/projection"
import type { ChatConversationRecord } from "@/utils/chat/store"
import type {
  ChatCompactionData,
  ChatErrorPayload,
  ChatFailureKind,
  ChatMessageMetadata,
  ChatPageContext,
  ChatSendRequest,
  ChatToolOutput,
  ChatTurnState,
  ChatUIMessage,
  ChatUIMessageChunk,
} from "@/utils/chat/types"
import type { ErrorAction } from "@/utils/error-action"
import {
  asSchema,
  getToolName,
  InvalidToolInputError,
  isStepCount,
  isToolUIPart,
  readUIMessageStream,
  streamText,
  toUIMessageStream,
} from "ai"
import { browser } from "#imports"
import { ANALYTICS_FEATURE } from "@/types/analytics"
import { buildFeatureUsedEventProperties } from "@/utils/analytics"
import { classifyFailureReason } from "@/utils/analytics-failure-reason"
import { UNKNOWN_FEATURE_PROVIDER } from "@/utils/analytics-provider"
import {
  measureContext,
  roomLeft,
  tokenScale,
  usedFraction,
  withTokenScale,
} from "@/utils/chat/budget"
import {
  buildSummaryRequest,
  COMPACT_AT,
  COMPACT_TO,
  keptFromCandidates,
  STEP_FITS_AT,
  SUMMARY_FREES_AT_LEAST,
  withRecord,
} from "@/utils/chat/compaction"
import { contextFingerprint } from "@/utils/chat/context"
import {
  answerAllowedCalls,
  answerOpenCalls,
  decideCall,
  INTERRUPTED_CALL_NOTE,
  isAnsweredCall,
  isWaitingCall,
  MODEL_ENDED,
  NOT_RUN_CALL_NOTE,
  settleStep,
  STOPPED_NOT_RUN_CALL_NOTE,
  withoutCutOffText,
} from "@/utils/chat/endings"
import { imageIdsOf, readStepImages } from "@/utils/chat/image-store"
import { clipSelection, getMessageText, toChatHighlights } from "@/utils/chat/page-context"
import { toolPermission } from "@/utils/chat/permissions"
import { projectContext } from "@/utils/chat/projection"
import {
  ChatAnswerCutOffError,
  ChatContextOverflowError,
  ChatImagesRefusedError,
  ChatStepTooLargeError,
  getContextRecovery,
  isImageRefusal,
} from "@/utils/chat/recovery"
import { chunksOfAnswer } from "@/utils/chat/replay"
import {
  createConversationRecord,
  pruneConversations,
  readConversation,
  writeConversation,
} from "@/utils/chat/store"
import { chatSystemPrompt } from "@/utils/chat/system-prompt"
import { dropSurplusClosers } from "@/utils/chat/tool-input"
import { admitToolOutputs } from "@/utils/chat/tool-output"
import { getRandomUUID } from "@/utils/crypto-polyfill"
import { upgradeAction } from "@/utils/error-action"
import { extractAISDKErrorMessage } from "@/utils/error/extract-message"
import { getLocalDayKey, recordFeatureActiveDay } from "@/utils/feature-active-days"
import { isConnectionLostMidway } from "@/utils/fetch-network-error"
import { getBuiltInAiRequestId } from "@/utils/hosted-ai/request-id"
import { i18n } from "@/utils/i18n"
import { createLogger } from "@/utils/logging/logger"
import { truncateText } from "@/utils/truncate-text"
import { captureFeatureUsedEventInBackground } from "../analytics"
import { BackgroundStreamError } from "../background-stream"
import { createActionTools } from "./action-tools"
import { refreshChatBadge } from "./badge"
import { previewCall } from "./call-preview"
import { resolveChatModel } from "./model"
import { createNotebookTools, listNotebookTools } from "./notebook-tools"
import { createPageReader, createPageTools } from "./page-tools"
import { readToolPermissionChoices } from "./tool-permissions"
import { toToolSet } from "./tools"
import { createWebTools } from "./web-tools"

const log = createLogger("background/chat/turn")

/**
 * The most steps one run of a turn finishes. Reading a long page part by part
 * takes a step a part; a turn that is still calling tools after this many is
 * ended rather than left to spend the user's quota.
 */
const MAX_STEPS = 30
const TITLE_MAX_CHARS = 60

/** What the model reads of a call the user allowed, of a tool the turn no longer has. */
const GONE_TOOL_NOTE =
  "This tool is no longer available to you, so the call did not run and nothing was changed."

type Part = ChatUIMessage["parts"][number]
type ToolPart = Extract<Part, { toolCallId: string }>

/** Whether the part is a call the user allowed that has not run. */
function isAllowedCall(part: Part): part is ToolPart {
  return isToolUIPart(part) && part.state === "approval-responded" && part.approval.approved
}

export interface ChatTurn {
  /**
   * The answer as the side panel's chat reads it. It never ends on an error
   * part: a stopped turn ends with `abort`, any other with `finish`, and the
   * answer's `turn` says how it ended.
   */
  stream: ReadableStream<ChatUIMessageChunk>
}

/** Thrown for a turn that took every step one may: it has no error of its own. */
class ChatTooManyStepsError extends Error {}

/** What the user can do about a failure: what the error names, or the way past a plan's wall. */
function failureAction(error: unknown): ErrorAction | undefined {
  if (!(error instanceof BackgroundStreamError)) return undefined
  if (error.action) return error.action
  // The model menu grays out a model the plan does not include, but a turn can
  // still be set on one: a plan that ended, a model the server moved up a tier.
  // The server's refusal names no way past the wall, so it gets one here.
  return error.code === "HOSTED_AI_TIER_RESTRICTED"
    ? upgradeAction("extension_upgrade", ANALYTICS_FEATURE.CHAT)
    : undefined
}

function failureMessage(error: unknown): string {
  if (error instanceof ChatContextOverflowError) return i18n.t("sidePanel.chat.errors.tooLong")
  if (error instanceof ChatImagesRefusedError) return i18n.t("sidePanel.chat.errors.imagesDropped")
  if (error instanceof ChatAnswerCutOffError) return i18n.t("sidePanel.chat.errors.cutOff")
  if (error instanceof ChatTooManyStepsError) return i18n.t("sidePanel.chat.errors.tooManySteps")
  if (isConnectionLostMidway(error)) return i18n.t("sidePanel.chat.errors.networkLost")
  return extractAISDKErrorMessage(error)
}

/** `imagesSent`: the step that failed sent its model images. */
function toErrorPayload(error: unknown, imagesSent = false): ChatErrorPayload {
  const builtInAiRequestId = getBuiltInAiRequestId(error)
  const action = failureAction(error)
  return {
    message: failureMessage(error),
    ...(action && { action }),
    reason: classifyFailureReason(error),
    ...(builtInAiRequestId && { builtInAiRequestId }),
    ...(imagesSent && isImageRefusal(error) && { imagesRefused: true }),
  }
}

function isCount(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value > 0
}

/** Whether a step's messages send its model an image. */
function sendsImages(messages: readonly ModelMessage[]): boolean {
  return messages.some(
    (message) =>
      message.role === "user" &&
      typeof message.content !== "string" &&
      message.content.some((part) => part.type === "file"),
  )
}

/**
 * A provider's warning that it left an image out of what it sent its model.
 * The AI SDK's own providers refuse such a step instead (`isImageRefusal`).
 */
function droppedImage(warning: Warning): boolean {
  return warning.type === "unsupported" && /image|vision|file(?!name)/i.test(warning.feature)
}

/**
 * A user's message as it is kept: only the parts Chat knows, whatever the panel
 * sent, and the user's date as it is sent. The date is kept with the message,
 * so that the message reads the same to the model in every later turn.
 */
function toStoredUserMessage(message: ChatUIMessage, tabId: number | null): ChatUIMessage {
  return {
    id: typeof message.id === "string" && message.id ? message.id : getRandomUUID(),
    role: "user",
    metadata: { tabId, date: getLocalDayKey(new Date()) },
    parts: message.parts.flatMap((part): Part[] => {
      switch (part.type) {
        case "text":
          return [{ type: "text", text: part.text }]
        case "data-page":
          return [
            {
              type: "data-page",
              data: { title: part.data.title, url: part.data.url },
            },
          ]
        case "data-selection": {
          const { text, paragraph } = part.data
          return [
            {
              type: "data-selection",
              data: { text: clipSelection(text), ...(paragraph && { paragraph }) },
            },
          ]
        }
        case "data-action": {
          const { data } = part
          return data.kind === "new"
            ? [{ type: "data-action", data: { kind: "new" } }]
            : [
                {
                  type: "data-action",
                  data: {
                    kind: "change",
                    actionId: data.actionId,
                    name: data.name,
                    icon: data.icon,
                  },
                },
              ]
        }
        case "data-image": {
          const { id, mediaType, width, height, bytes } = part.data
          // Only what names a kept image: the image itself is read by its id.
          return typeof id === "string" &&
            id !== "" &&
            typeof mediaType === "string" &&
            mediaType.startsWith("image/") &&
            isCount(width) &&
            isCount(height) &&
            isCount(bytes)
            ? [{ type: "data-image", data: { id, mediaType, width, height, bytes } }]
            : []
        }
        case "data-highlights": {
          const highlights = toChatHighlights(part.data)
          return highlights ? [{ type: "data-highlights", data: highlights }] : []
        }
        default:
          return []
      }
    }),
  }
}

function titleOf(message: ChatUIMessage): string {
  const text = getMessageText(message).replace(/\s+/g, " ")
  if (text === "" && message.parts.some((part) => part.type === "data-image")) {
    return i18n.t("sidePanel.chat.imageTitle")
  }
  return truncateText(text, TITLE_MAX_CHARS)
}

/**
 * The conversation as the browser left it when it stopped the background in
 * the middle of a turn: nothing is running the turn any more, so its answer
 * says it failed, and each call that was not seen to finish says that.
 */
function settleInterrupted(record: ChatConversationRecord): ChatConversationRecord | null {
  const answer = record.messages.at(-1)
  if (answer?.role !== "assistant" || answer.metadata?.turn?.status !== "running") return null
  const turn: ChatTurnState = {
    status: "failed",
    kind: "interrupted",
    error: { message: i18n.t("sidePanel.chat.errors.disconnected"), reason: "network" },
  }
  return {
    ...record,
    messages: [
      ...record.messages.slice(0, -1),
      {
        ...answer,
        metadata: { ...answer.metadata, turn },
        parts: answerOpenCalls(answer.parts, INTERRUPTED_CALL_NOTE),
      },
    ],
  }
}

/**
 * The conversation as it is kept, for when no turn of it is running: a turn
 * the browser cut short is ended first (`settleInterrupted`).
 */
export async function readSettledConversation(
  id: string,
): Promise<ChatConversationRecord | undefined> {
  const record = await readConversation(id)
  const settled = record && settleInterrupted(record)
  if (!settled) return record
  await writeConversation(settled)
  return settled
}

/** Whether the answer is one whose calls wait for the user. */
function isWaitingAnswer(message: ChatUIMessage | undefined): message is ChatUIMessage {
  return message?.role === "assistant" && message.metadata?.turn?.status === "waiting"
}

/**
 * The conversation with its last answer no longer waiting: a new message
 * written in place of answering its calls is the user's no to each of them,
 * and the answer ends there.
 */
function declineWaiting(messages: readonly ChatUIMessage[]): ChatUIMessage[] {
  const last = messages.at(-1)
  if (!isWaitingAnswer(last)) return [...messages]
  return [
    ...messages.slice(0, -1),
    {
      ...last,
      metadata: { ...last.metadata, turn: { status: "stopped" } },
      parts: last.parts.map((part) => decideCall(part, false)),
    },
  ]
}

/**
 * The conversation as the request leaves it, with the answer the turn is to
 * write at its end. Null for a request that has nothing to do.
 *
 * Every request writes a new answer but `decide`, which goes on with the
 * answer that waits: its calls are answered as the user decided. Decisions
 * that leave out a call that waits are of a card out of date, such as one in
 * a panel of another window after the turn went on and waited again: they
 * are not for these calls, and do nothing.
 */
function openTurn(
  record: ChatConversationRecord,
  request: ChatSendRequest,
): { record: ChatConversationRecord; answer: ChatUIMessage } | null {
  const answer: ChatUIMessage = {
    id: getRandomUUID(),
    role: "assistant",
    metadata: { turn: { status: "running" } },
    parts: [],
  }
  const opened = (messages: ChatUIMessage[], title = record.title) => ({
    record: { ...record, title, updatedAt: Date.now(), messages: [...messages, answer] },
    answer,
  })
  switch (request.trigger) {
    case "submit-message": {
      const message = toStoredUserMessage(request.message, request.tabId)
      return opened([...declineWaiting(record.messages), message], record.title || titleOf(message))
    }
    case "decide": {
      const waiting = record.messages.at(-1)
      if (!isWaitingAnswer(waiting)) return null
      const approved = new Map(
        request.decisions.map((decision) => [decision.approvalId, decision.approved]),
      )
      const decided = waiting.parts.every(
        (part) => !isToolUIPart(part) || !isWaitingCall(part) || approved.has(part.approval!.id),
      )
      if (!decided) return null
      const reopened: ChatUIMessage = {
        ...waiting,
        metadata: { ...waiting.metadata, turn: { status: "running" } },
        parts: waiting.parts.map((part) =>
          isToolUIPart(part) && isWaitingCall(part)
            ? decideCall(part, approved.get(part.approval!.id) === true)
            : part,
        ),
      }
      return {
        record: {
          ...record,
          updatedAt: Date.now(),
          messages: [...record.messages.slice(0, -1), reopened],
        },
        answer: reopened,
      }
    }
    case "regenerate-message": {
      const lastUser = record.messages.findLastIndex((message) => message.role === "user")
      // The records of a summary or a cut go with the answers they are in: the
      // new answer is given the conversation whole, and makes room again if it has to.
      return lastUser === -1 ? null : opened(record.messages.slice(0, lastUser + 1))
    }
    default: {
      const failed = record.messages.at(-1)
      const turn = failed?.role === "assistant" ? failed.metadata?.turn : undefined
      if (!failed || turn?.status !== "failed") return null
      // What a cut-off step wrote would stand before the new answer as if the
      // model had already begun it. The step is written anew instead.
      const written = turn.kind === "cut_off" ? withoutCutOffText(failed.parts) : failed.parts
      // Going on without the images: a record leaves out every image before it.
      const parts: Part[] =
        request.dropImages === true
          ? [
              ...written,
              { type: "data-compaction", id: "images", data: { state: "done", kind: "images" } },
            ]
          : written
      const earlier = record.messages.slice(0, -1)
      return opened(parts.length > 0 ? [...earlier, { ...failed, parts }] : earlier)
    }
  }
}

function pageOf(message: ChatUIMessage | undefined): ChatPageContext | null {
  const part = message?.parts.find((candidate) => candidate.type === "data-page")
  return part?.type === "data-page" ? part.data : null
}

/**
 * The tools as a provider is told of them, for measuring a step and for the
 * conversation's fingerprint. Sorted by name, so the fingerprint does not
 * change with the order the tools are listed in.
 */
async function describeTools(tools: ToolSet): Promise<unknown[]> {
  return await Promise.all(
    Object.entries(tools)
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
      .map(async ([name, tool]) => ({
        name,
        description: tool.description,
        inputSchema: await asSchema(tool.inputSchema).jsonSchema,
      })),
  )
}

/**
 * The tools for the model to read but not to run: the summary is asked for
 * with the same tools as every other step, so that a provider's prompt cache
 * serves the request, and a model that calls one anyway changes nothing.
 */
function withoutExecute(tools: ToolSet): ToolSet {
  return Object.fromEntries(
    Object.entries(tools).map(([name, tool]) => [name, { ...tool, execute: undefined }]),
  )
}

/**
 * The tokens a provider counted for a step: all of its input, what it read
 * from or wrote to a cache included, and its output. Null when it reported no
 * input, as some of the user's own providers do.
 *
 * The output holds the model's thinking in full, of which the conversation
 * shows a summary or nothing. It counts all the same: the thinking goes back
 * with the conversation as the provider's own state, and Claude Haiku 5.5,
 * GPT-6 Luna and Gemini 3.8 Flash each counted it again, token for token, in
 * the input of every later step, the next turn's too.
 */
function countedTokens(usage: LanguageModelUsage | undefined): number | null {
  if (!usage?.inputTokens) return null
  return usage.inputTokens + (usage.outputTokens ?? 0)
}

/** The `tokenScale` the conversation last learned of this model, 1 before it has one. */
function lastTokenScale(messages: readonly ChatUIMessage[], model: string): number {
  const counted = messages.findLast((message) => message.metadata?.tokenScale?.model === model)
  return counted?.metadata?.tokenScale?.scale ?? 1
}

type WrittenPart = Exclude<AssistantModelMessage["content"], string>[number]

/** What a model call wrote, as the message a later step is sent it in: for measuring it. */
function toWrittenMessage(content: ReadonlyArray<ContentPart<ToolSet>>): ModelMessage {
  return {
    role: "assistant",
    content: content.flatMap((part): WrittenPart[] => {
      switch (part.type) {
        case "text":
          return [{ type: "text", text: part.text }]
        case "reasoning":
          return [{ type: "reasoning", text: part.text }]
        case "tool-call":
          return [
            {
              type: "tool-call",
              toolCallId: part.toolCallId,
              toolName: part.toolName,
              input: part.input,
            },
          ]
        default:
          return []
      }
    }),
  }
}

/** What a step did, with how its model counted it. */
interface StepResult extends StepRun {
  /** The step's `tokenScale`, or null when its model reported no count. */
  scale: number | null
}

/**
 * Answers a request: one turn of a conversation, from the user's message to
 * the model's last word, through as many model calls and tool calls as it
 * takes. It runs here in the background so that it goes on while the side
 * panel is closed, or its page is loaded anew.
 *
 * The turn is a loop of steps. Each step is sent what `projectContext` makes
 * of the conversation as it is kept, runs one model call and its tools, and
 * is kept or not by how it ended (`settleStep`). The conversation is saved
 * when the turn begins, as each tool call of a step is answered, after every
 * step that is kept, and when the turn ends.
 */
export async function startChatTurn(
  request: ChatSendRequest,
  signal: AbortSignal,
): Promise<ChatTurn> {
  const opened = openTurn(
    (await readSettledConversation(request.chatId)) ?? createConversationRecord(request.chatId),
    request,
  )
  if (opened === null) {
    return { stream: new ReadableStream({ start: (controller) => controller.close() }) }
  }
  let { record, answer } = opened
  await writeConversation(record)
  // A message in place of an answer to the calls that waited declines them.
  void refreshChatBadge()

  /** The conversation before the answer this turn writes. */
  const earlier = record.messages.slice(0, -1)
  const conversation = () => [...earlier, answer]
  const save = async () => {
    record = { ...record, messages: conversation(), updatedAt: Date.now() }
    await writeConversation(record)
  }
  const update = (metadata: ChatMessageMetadata) => {
    answer = { ...answer, metadata: { ...answer.metadata, ...metadata } }
  }

  /** The message this turn answers, with the tab it was sent from. */
  const question = earlier.findLast((message) => message.role === "user")
  const tabId = question?.metadata?.tabId ?? null

  const startedAt = Date.now()
  let provider: FeatureProviderAnalytics = UNKNOWN_FEATURE_PROVIDER
  /**
   * Whether the model was called at all, and the steps that finished with the
   * tool calls in them: one that was stopped or cut off is kept, not counted.
   */
  let modelCalled = false
  let stepCount = 0
  let toolCallCount = 0

  /** One `feature_used` event a turn, as every other feature sends one a run. */
  const reportTurn = async (turn: ChatTurnState) => {
    const failure = turn.status === "failed" ? turn.error : null
    try {
      const tab = tabId === null ? undefined : await browser.tabs.get(tabId).catch(() => undefined)
      if (!failure) void recordFeatureActiveDay()
      await captureFeatureUsedEventInBackground(
        buildFeatureUsedEventProperties({
          feature: "chat",
          surface: "side_panel",
          startedAt,
          ...provider,
          outcome: failure ? "failure" : "success",
          ...(failure?.reason && { failure_reason: failure.reason }),
          step_count: stepCount,
          tool_call_count: toolCallCount,
        }),
        tab,
      )
    } catch (error) {
      log.warn("Could not report the turn", { error })
    }
  }

  async function answerTurn(emit: (chunk: ChatUIMessageChunk) => void): Promise<void> {
    /** Ends the turn: the one place its answer is given how it ended. */
    const end = async (turn: ChatTurnState) => {
      // A call the user allowed that the turn ends before it gets to never ran.
      if (turn.status === "failed" || turn.status === "stopped") {
        const note = turn.status === "failed" ? NOT_RUN_CALL_NOTE : STOPPED_NOT_RUN_CALL_NOTE
        answer = { ...answer, parts: answerAllowedCalls(answer.parts, note) }
      }
      update({ turn })
      await save()
      await pruneConversations()
      void refreshChatBadge()
      if (turn.status === "stopped") {
        emit({ type: "message-metadata", messageMetadata: { turn } })
        emit({ type: "abort" })
      } else {
        emit({ type: "finish", messageMetadata: { turn } })
      }
      if (modelCalled || turn.status === "failed") void reportTurn(turn)
    }
    /** Whether the step that runs, or ran last, sent its model images. */
    let imagesSent = false
    const fail = async (kind: ChatFailureKind, error: unknown) => {
      log.error("A Chat turn failed", { kind, error })
      await end({ status: "failed", kind, error: toErrorPayload(error, imagesSent) })
    }

    emit({ type: "start", messageId: answer.id, messageMetadata: answer.metadata })
    // The panel writes the answer anew from `start`: one the turn goes on in
    // is given to it as it stands.
    for (const chunk of chunksOfAnswer(answer.parts)) emit(chunk)

    let chatModel: ChatModel
    try {
      chatModel = await resolveChatModel({ conversationId: record.id })
    } catch (error) {
      await fail("error", error)
      return
    }
    provider = chatModel.provider
    update({ model: chatModel.name })
    emit({ type: "message-metadata", messageMetadata: { model: chatModel.name } })

    /**
     * The images the conversation's messages name, for a model that reads
     * them. All are in messages before this turn's answer, so they are read
     * once a turn. One that cannot be read is left out as no longer kept.
     */
    let images = new Map<string, ChatStepImage>()
    if (chatModel.imageInput) {
      try {
        images = await readStepImages(imageIdsOf(earlier))
      } catch (error) {
        log.warn("The conversation's images could not be read", { error })
      }
    }

    const page = pageOf(question)
    const [notebookTools, choices] = await Promise.all([
      listNotebookTools(signal),
      readToolPermissionChoices(),
    ])
    // Stopped before the turn had its tools.
    if (signal.aborted) {
      await end({ status: "stopped" })
      return
    }

    // The model is not told of a tool the user keeps from it, and a call of
    // one the user is asked about waits for them (`toolPermission`).
    const given = (entry: ChatToolEntry) =>
      toolPermission(entry.name, entry.effect, choices) !== "off"
    const notebookEntries = createNotebookTools(notebookTools ?? [], { page })
    const pageContext = {
      tabId,
      // A new message's tab is on its page. An answer started again reads the
      // tab only while it still is: see `expected`.
      expected: request.trigger === "submit-message" ? null : page,
    }
    const pageReader = createPageReader(pageContext)
    const entries = [
      ...createPageTools(pageContext, pageReader),
      ...createWebTools({ conversation }),
      ...createActionTools({
        conversation,
        readPageText: pageReader.readText,
        mayReadPage: toolPermission("read_page", "read", choices) === "allow",
      }),
      ...notebookEntries,
    ].filter(given)
    const asked = new Set(
      entries
        .filter((entry) => toolPermission(entry.name, entry.effect, choices) === "ask")
        .map((entry) => entry.name),
    )

    /** Takes the tool results of the step that is running: set anew for each. */
    let admit: (output: ChatToolOutput, readOnly: boolean) => ChatToolOutput = (output) => output
    const tools = toToolSet(entries, (output, readOnly) => admit(output, readOnly))
    const toolSpecs = await describeTools(tools)
    const system = chatSystemPrompt(Object.keys(tools), {
      notebooksUnreachable: notebookTools === null,
      notebookTools: notebookEntries.map((entry) => entry.name),
      readsImages: chatModel.imageInput,
    })
    const instructions = chatModel.instructions(system)
    const fingerprint = contextFingerprint({ model: chatModel.key, system, tools: toolSpecs })
    /**
     * Whether the answer was written for another context than this turn's: one
     * the user's decision reopened, after the model, the prompt or the tools
     * changed while its calls waited. What a provider tied to that context is
     * not sent back (`writeRecord` below, before the first step).
     */
    const writtenElsewhere =
      answer.metadata?.fingerprint !== undefined && answer.metadata.fingerprint !== fingerprint
    update({ fingerprint })

    /**
     * What a step may carry. Built-in AI's are the plan's the turn read, until
     * the server refuses a step and names its caller's (`ChatStepTooLargeError`).
     */
    let { limits } = chatModel
    /**
     * How the model's count of the last step it finished compares with the
     * estimate of that step. The conversation is measured as that model counts
     * it. Nothing is taken from another model's count: each counts the same
     * text differently.
     */
    let scale = lastTokenScale(conversation(), chatModel.key)
    const project = async (messages = conversation(), options?: Partial<ProjectionOptions>) =>
      await projectContext(messages, {
        fingerprint,
        imageInput: chatModel.imageInput,
        images,
        ...options,
      })
    const size = (messages: readonly ModelMessage[]) =>
      measureContext(system, messages, toolSpecs, chatModel.imageFamily)
    const used = (messages: readonly ModelMessage[]) =>
      usedFraction(withTokenScale(size(messages), scale), limits)

    /** The records the answer has: one the user's decision reopened has those of its turn. */
    let records = answer.parts.filter((part) => part.type === "data-compaction").length
    /** Writes a record into the answer, or over the one of that id, and tells the panel. */
    const writeRecord = (data: ChatCompactionData, id = `compaction-${records++}`): string => {
      const part = { type: "data-compaction" as const, id, data }
      const written = answer.parts.some(
        (candidate) => candidate.type === "data-compaction" && candidate.id === id,
      )
      answer = {
        ...answer,
        parts: written
          ? answer.parts.map((candidate) =>
              candidate.type === "data-compaction" && candidate.id === id ? part : candidate,
            )
          : [...answer.parts, part],
      }
      emit(part)
      return id
    }
    /** How full the conversation would be with the record at its end. */
    const usedWith = async (data: ChatCompactionData) =>
      used(await project(withRecord(conversation(), data)))
    /**
     * What the results of a step may take: what is left once every large
     * result before them is left out (`settled`), as the next step does if it
     * has to, and what the step wrote.
     */
    const roomAfter = (settled: ModelMessage[], stepScale: number, written: ModelMessage[] = []) =>
      roomLeft(size([...settled, ...written]), limits, {
        fraction: STEP_FITS_AT,
        scale: stepScale,
      })

    /** The summary of the conversation as it stands, or null when none could be written. */
    const writeSummary = async (context: ModelMessage[]): Promise<string | null> => {
      let summaryRequest = buildSummaryRequest(context)
      if (used(summaryRequest) > 1) {
        summaryRequest = buildSummaryRequest(await project(conversation(), { cutAll: true }))
        if (used(summaryRequest) > 1) return null
      }
      try {
        modelCalled = true
        const result = streamText({
          model: chatModel.model,
          instructions,
          messages: summaryRequest,
          tools: withoutExecute(tools),
          ...chatModel.settings,
          abortSignal: signal,
          // Without a handler the AI SDK logs the error; how the answer ended tells of it below.
          onError: () => {},
        })
        // A stream that throws rejects here.
        const [text, finishReason, toolCalls] = await Promise.all([
          result.text,
          result.finishReason,
          result.toolCalls,
        ])
        // An answer that broke off does not reject: its text is the beginning
        // of a summary. Nor is what a filter cut short, or what came before a
        // tool call, the summary. One that ran into the output limit is kept:
        // it holds more of the conversation than going on without one does.
        const whole =
          MODEL_ENDED[finishReason] !== "broken" &&
          finishReason !== "content-filter" &&
          toolCalls.length === 0
        return (whole && text.trim()) || null
      } catch (error) {
        if (!signal.aborted) log.warn("The summary could not be written", { error })
        return null
      }
    }

    /**
     * Makes room before the turn's first step, in a conversation that has
     * grown past `COMPACT_AT`: by the least that brings it to `COMPACT_TO`.
     * A summary costs a model call and stands for what was said, so what
     * loses nothing the user saw is tried first. With no summary to be had,
     * or none that would give room back, the turn goes on as it is, and the
     * steps cut what they must.
     */
    const makeRoom = async () => {
      const context = await project()
      // How full the conversation is without a summary: as it stands, then with
      // all left out that costs no model call.
      let withoutSummary = used(context)
      if (withoutSummary <= COMPACT_AT) return
      for (const kind of ["state", "trimmed"] as const) {
        withoutSummary = await usedWith({ state: "done", kind })
        if (withoutSummary <= COMPACT_TO) {
          writeRecord({ state: "done", kind })
          return
        }
      }
      const candidates = keptFromCandidates(conversation())
      const summarized = (summary: string, keptFrom = candidates.at(-1)) =>
        ({ state: "done", kind: "summary", summary, keptFrom }) as const
      // A summary's record leaves the same out, so what a summary gives is
      // counted from there, not from the conversation as it stands.
      if (withoutSummary - (await usedWith(summarized(""))) < SUMMARY_FREES_AT_LEAST) return

      const id = writeRecord({ state: "running" })
      const summary = await writeSummary(context)
      if (summary === null || signal.aborted) {
        writeRecord({ state: "done" }, id)
        return
      }
      let data: ChatCompactionData = summarized(summary)
      for (const keptFrom of candidates) {
        const kept = summarized(summary, keptFrom)
        if ((await usedWith(kept)) <= COMPACT_TO) {
          data = kept
          break
        }
      }
      // One that took more room than what it stands for gave back is not kept.
      writeRecord((await usedWith(data)) < withoutSummary ? data : { state: "done" }, id)
    }

    /**
     * Runs one step on `context`: one model call, and the tools it calls.
     * `onCounted` is told how the model counted the step as its call ends,
     * which is before any of its tools runs, with what the call wrote.
     */
    const runStep = async (
      context: ModelMessage[],
      onCounted: (stepScale: number, written: ModelMessage) => void,
    ): Promise<StepResult> => {
      /** The answer's parts before the step: what the step writes follows them. */
      const kept = answer.parts
      let error: unknown
      const noteError = (stepError: unknown) => {
        error ??= stepError
      }
      let modelFinish: FinishReason | undefined
      let stepScale: number | null = null

      modelCalled = true
      const result = streamText({
        model: chatModel.model,
        instructions,
        messages: context,
        tools,
        ...chatModel.settings,
        // One model call a step: the loop is this turn's, so that every step
        // is sent the conversation as it is kept.
        stopWhen: isStepCount(1),
        toolApproval: ({ toolCall }) =>
          asked.has(toolCall.toolName) ? "user-approval" : undefined,
        abortSignal: signal,
        repairToolCall: async ({ toolCall, error: inputError }) => {
          if (!InvalidToolInputError.isInstance(inputError)) return null
          const input = dropSurplusClosers(toolCall.input)
          if (input === null) return null
          log.warn("A tool call's input had closing brackets after its end; running it without", {
            tool: toolCall.toolName,
          })
          return { ...toolCall, input }
        },
        onWarning: ({ warnings }) => {
          log.warn("The provider warned of a Chat step", { warnings })
          // The model answered as if it had no images: the turn fails on that,
          // and the user can go on without them. The step is kept only if it
          // ran tools.
          if (imagesSent && warnings.some(droppedImage)) noteError(new ChatImagesRefusedError())
        },
        onLanguageModelCallEnd: (event) => {
          modelFinish = event.finishReason
          const counted = countedTokens(event.usage)
          if (counted === null) return
          // The model counted what it was sent and what it wrote. What its
          // tools return comes after, and is estimated.
          const written = toWrittenMessage(event.content)
          stepScale = tokenScale(counted, size([...context, written]).tokens)
          onCounted(stepScale, written)
        },
        onError: ({ error: streamError }) => noteError(streamError),
      })

      /** Each call's tool and input, for the card of one that waits for the user. */
      const calls = new Map<string, { name: string; input: unknown }>()
      const chunks = toUIMessageStream<ToolSet, ChatUIMessage>({
        stream: result.stream,
        tools,
        // One message for the whole turn: its start and its end are the turn's to send.
        sendStart: false,
        sendFinish: false,
        // The panel shows a failed tool call the text the model read of it.
        redactToolErrors: false,
        onError: (streamError) => {
          noteError(streamError)
          return ""
        },
      }).pipeThrough(
        new TransformStream<ChatUIMessageChunk, ChatUIMessageChunk>({
          async transform(chunk, controller) {
            // How the turn ended reaches the panel once, when it is over.
            if (chunk.type === "error" || chunk.type === "abort") return
            if (chunk.type === "tool-input-available") {
              calls.set(chunk.toolCallId, { name: chunk.toolName, input: chunk.input })
            }
            if (chunk.type === "tool-approval-request") {
              const call = calls.get(chunk.toolCallId)
              if (call) {
                chunk = {
                  ...chunk,
                  approvalDescriptor: await previewCall(call.name, call.input, signal),
                }
              }
            }
            emit(chunk)
            controller.enqueue(chunk)
          },
        }),
      )

      // The step's parts are put together from the very chunks the panel is
      // sent, by the AI SDK's own reader, so what is kept is what was shown.
      let parts: Part[] = []
      let answeredCalls = 0
      try {
        for await (const message of readUIMessageStream<ChatUIMessage>({
          stream: chunks,
          onError: noteError,
        })) {
          parts = message.parts
          // A call that was answered is kept at once: should the browser stop
          // the background before the step ends, trying again finds what the
          // call did, and does not make it a second time.
          const answeredNow = parts.filter(isAnsweredCall).length
          if (answeredNow > answeredCalls) {
            answeredCalls = answeredNow
            answer = { ...answer, parts: [...kept, ...parts] }
            await save()
          }
        }
      } catch (streamError) {
        noteError(streamError)
      }
      answer = { ...answer, parts: kept }
      return { parts, modelFinish, error, aborted: signal.aborted, scale: stepScale }
    }

    /** Writes the call's part in place of the one it had, and tells the panel. */
    const answerCall = (part: ToolPart, chunk: ChatUIMessageChunk) => {
      answer = {
        ...answer,
        parts: answer.parts.map((candidate) =>
          isToolUIPart(candidate) && candidate.toolCallId === part.toolCallId ? part : candidate,
        ),
      }
      emit(chunk)
    }

    /**
     * Runs the calls the user allowed in an answer that waited for them, one
     * at a time, and keeps each result as it comes, as a step keeps its own.
     */
    const runAllowedCalls = async () => {
      const allowed = answer.parts.filter(isAllowedCall)
      if (allowed.length === 0) return
      // The model is sent a call only once it has its result, and these have
      // none yet: their inputs take room all the same, as a step's calls do.
      const inputs: ModelMessage = {
        role: "assistant",
        content: allowed.map((call) => ({
          type: "tool-call",
          toolCallId: call.toolCallId,
          toolName: getToolName(call),
          input: call.input,
        })),
      }
      admit = admitToolOutputs(
        roomAfter(await project(conversation(), { cutAll: true }), scale, [inputs]),
      )
      for (const call of allowed) {
        if (signal.aborted) break
        const { toolCallId } = call
        const tool = tools[getToolName(call)]
        try {
          const output = tool?.execute
            ? ((await tool.execute(call.input, {
                toolCallId,
                messages: [],
                context: undefined,
                abortSignal: signal,
              })) as ChatToolOutput)
            : { text: GONE_TOOL_NOTE, isError: true }
          answerCall({ ...call, state: "output-available", output } as ToolPart, {
            type: "tool-output-available",
            toolCallId,
            output,
          })
        } catch (error) {
          const errorText = error instanceof Error ? error.message : String(error)
          answerCall({ ...call, state: "output-error", errorText } as ToolPart, {
            type: "tool-output-error",
            toolCallId,
            errorText,
          })
        }
        await save()
      }
    }

    if (writtenElsewhere) writeRecord({ state: "done", kind: "state" })
    await runAllowedCalls()
    await makeRoom()

    /** Whether the step being sent was already sent again after a provider refused it. */
    let recovered = false
    for (;;) {
      if (signal.aborted) {
        await end({ status: "stopped" })
        return
      }
      if (stepCount >= MAX_STEPS) {
        await fail("steps", new ChatTooManyStepsError("The turn took every step it may"))
        return
      }

      let context = await project()
      if (used(context) > STEP_FITS_AT) {
        const without = async (kind: "state" | "trimmed") =>
          await project(withRecord(conversation(), { state: "done", kind }))
        const bare = await without("state")
        const trimmed = await without("trimmed")
        // As at the turn's start: what the panel never showed goes first, and
        // the results earlier turns read only when that leaves the step too full.
        const kind = used(bare) <= STEP_FITS_AT || used(trimmed) >= used(bare) ? "state" : "trimmed"
        const less = kind === "state" ? bare : trimmed
        if (used(less) < used(context)) {
          writeRecord({ state: "done", kind })
          context = less
        }
      }
      if (used(context) > 1) {
        await fail("full", new ChatContextOverflowError("The conversation no longer fits a step"))
        return
      }
      const settled = await project(conversation(), { cutAll: true })
      admit = admitToolOutputs(roomAfter(settled, scale))

      imagesSent = sendsImages(context)
      const step = await runStep(context, (stepScale, written) => {
        // By the step's own count, not the one before it. A conversation's
        // first step has none before it, and Claude Haiku 5.5 counts Built-in
        // AI's tool definitions at 1.5 times the estimate: ten parts of a page
        // read in that step were all taken in, and the turn ended as full.
        admit = admitToolOutputs(roomAfter(settled, stepScale, [written]))
      })
      const ending = settleStep(step)

      if (ending.end === "broke_off") {
        const stepError = step.error ?? new ChatAnswerCutOffError(step.modelFinish ?? "no finish")
        const recovery = getContextRecovery(stepError)
        if (recovery !== null && !recovered) {
          recovered = true
          log.warn("A Chat step was refused for the conversation it was sent; sending it again", {
            recovery,
            error: stepError,
          })
          // Every later step of the turn is held to the limits the server named.
          // The record below leaves out only what earlier turns read; when the
          // conversation is still past those limits, the top of the loop ends
          // the turn as full. Nothing is summarized after the first step.
          if (stepError instanceof ChatStepTooLargeError)
            limits = { ...limits, ...stepError.limits }
          writeRecord({ state: "done", kind: recovery === "strip" ? "state" : "trimmed" })
          await save()
          continue
        }
        // Refused as too long a second time: the model takes less than the conversation holds.
        await fail(recovery === "shrink" ? "full" : "error", stepError)
        return
      }

      answer = { ...answer, parts: [...answer.parts, ...ending.parts] }
      if (ending.end === "stopped") {
        await end({ status: "stopped" })
        return
      }
      if (ending.end === "cut_off") {
        log.warn("A Chat step was cut off", { finishReason: step.modelFinish })
        await fail("cut_off", new ChatAnswerCutOffError(step.modelFinish ?? "tool calls not run"))
        return
      }

      recovered = false
      stepCount += 1
      toolCallCount += ending.parts.filter(isToolUIPart).length
      if (step.scale !== null) {
        scale = step.scale
        update({ tokenScale: { model: chatModel.key, scale } })
      }
      await save()

      if (ending.end === "failed") {
        await fail("error", step.error ?? new ChatAnswerCutOffError("its tools did not finish"))
        return
      }
      if (ending.end === "done") {
        await end({ status: "done" })
        return
      }
      if (ending.end === "waiting") {
        await end({ status: "waiting" })
        return
      }
    }
  }

  const stream = new ReadableStream<ChatUIMessageChunk>({
    start(controller) {
      void answerTurn((chunk) => controller.enqueue(chunk))
        .catch(async (error: unknown) => {
          // Nothing in a turn is meant to throw past its own end: this keeps a
          // fault in it from leaving the answer as one still being written.
          log.error("A Chat turn threw", { error })
          answer = { ...answer, parts: answerAllowedCalls(answer.parts, NOT_RUN_CALL_NOTE) }
          update({ turn: { status: "failed", kind: "error", error: toErrorPayload(error) } })
          await save().catch(() => {})
        })
        .finally(() => controller.close())
    },
  })

  return { stream }
}
