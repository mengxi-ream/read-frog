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
  answerOpenCalls,
  INTERRUPTED_CALL_NOTE,
  isAnsweredCall,
  MODEL_ENDED,
  settleStep,
  withoutCutOffText,
} from "@/utils/chat/endings"
import { imageIdsOf, readStepImages } from "@/utils/chat/image-store"
import { clipSelection, getMessageText } from "@/utils/chat/page-context"
import { projectContext } from "@/utils/chat/projection"
import {
  ChatAnswerCutOffError,
  ChatContextOverflowError,
  ChatImagesRefusedError,
  ChatStepTooLargeError,
  getContextRecovery,
  isImageRefusal,
} from "@/utils/chat/recovery"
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
import { recordFeatureActiveDay } from "@/utils/feature-active-days"
import { getBuiltInAiRequestId } from "@/utils/hosted-ai/request-id"
import { i18n } from "@/utils/i18n"
import { createLogger } from "@/utils/logging/logger"
import { truncateText } from "@/utils/truncate-text"
import { captureFeatureUsedEventInBackground } from "../analytics"
import { BackgroundStreamError } from "../background-stream"
import { resolveChatModel } from "./model"
import { createNotebookTools, listNotebookTools } from "./notebook-tools"
import { createPageTools } from "./page-tools"
import { toToolSet } from "./tools"

const log = createLogger("background/chat/turn")

/**
 * The most steps one run of a turn finishes. Reading a long page part by part
 * takes a step a part; a turn that is still calling tools after this many is
 * ended rather than left to spend the user's quota.
 */
const MAX_STEPS = 30
const TITLE_MAX_CHARS = 60

type Part = ChatUIMessage["parts"][number]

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

/** A user's message as it is kept: only the parts Chat knows, whatever the panel sent. */
function toStoredUserMessage(message: ChatUIMessage, tabId: number | null): ChatUIMessage {
  return {
    id: typeof message.id === "string" && message.id ? message.id : getRandomUUID(),
    role: "user",
    metadata: { tabId },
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
        case "data-selection":
          return [{ type: "data-selection", data: { text: clipSelection(part.data.text) } }]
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

/**
 * The conversation as the request leaves it, with the answer the turn is to
 * write at its end. Null for a request that has nothing to do.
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
      return opened([...record.messages, message], record.title || titleOf(message))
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
      update({ turn })
      await save()
      await pruneConversations()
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

    emit({
      type: "start",
      messageId: answer.id,
      messageMetadata: { turn: { status: "running" } },
    })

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
    const notebookTools = await listNotebookTools(signal)
    // Stopped before the turn had its tools.
    if (signal.aborted) {
      await end({ status: "stopped" })
      return
    }

    /** Takes the tool results of the step that is running: set anew for each. */
    let admit: (output: ChatToolOutput, readOnly: boolean) => ChatToolOutput = (output) => output
    const tools = toToolSet(
      [
        ...createPageTools({
          tabId,
          // A new message's tab is on its page. An answer started again reads the
          // tab only while it still is: see `expected`.
          expected: request.trigger === "submit-message" ? null : page,
        }),
        ...createNotebookTools(notebookTools ?? [], { page }),
      ],
      (output, readOnly) => admit(output, readOnly),
    )
    const toolSpecs = await describeTools(tools)
    const system = chatSystemPrompt(Object.keys(tools), {
      notebooksUnreachable: notebookTools === null,
      readsImages: chatModel.imageInput,
    })
    const instructions = chatModel.instructions(system)
    const fingerprint = contextFingerprint({ model: chatModel.key, system, tools: toolSpecs })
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
    let scale = lastTokenScale(earlier, chatModel.key)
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

    let records = 0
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
          // The model answers without the images, as if it had none: the step
          // is not kept, and the user can go on without them.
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
          transform(chunk, controller) {
            // How the turn ended reaches the panel once, when it is over.
            if (chunk.type === "error" || chunk.type === "abort") return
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
      // What the step's results may take is what is left once every large
      // result before them is left out, as the next step does if it has to.
      const settled = await project(conversation(), { cutAll: true })
      const roomBy = (stepScale: number, written: ModelMessage[] = []) =>
        roomLeft(size([...settled, ...written]), limits, {
          fraction: STEP_FITS_AT,
          scale: stepScale,
        })
      admit = admitToolOutputs(roomBy(scale))

      imagesSent = sendsImages(context)
      const step = await runStep(context, (stepScale, written) => {
        // By the step's own count, not the one before it. A conversation's
        // first step has none before it, and Claude Haiku 5.5 counts Built-in
        // AI's tool definitions at 1.5 times the estimate: ten parts of a page
        // read in that step were all taken in, and the turn ended as full.
        admit = admitToolOutputs(roomBy(stepScale, [written]))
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
    }
  }

  const stream = new ReadableStream<ChatUIMessageChunk>({
    start(controller) {
      void answerTurn((chunk) => controller.enqueue(chunk))
        .catch(async (error: unknown) => {
          // Nothing in a turn is meant to throw past its own end: this keeps a
          // fault in it from leaving the answer as one still being written.
          log.error("A Chat turn threw", { error })
          update({ turn: { status: "failed", kind: "error", error: toErrorPayload(error) } })
          await save().catch(() => {})
        })
        .finally(() => controller.close())
    },
  })

  return { stream }
}
