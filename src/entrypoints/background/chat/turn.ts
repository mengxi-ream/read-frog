import type { LanguageModelUsage, ModelMessage, TextStreamPart, ToolSet } from "ai"
import type { FeatureProviderAnalytics } from "@/types/analytics"
import type { ContextLimits } from "@/utils/chat/budget"
import type { OpenStep } from "@/utils/chat/context"
import type { ChatConversationRecord } from "@/utils/chat/store"
import type {
  ChatErrorPayload,
  ChatPageContext,
  ChatSendRequest,
  ChatUIMessage,
  ChatUIMessageChunk,
} from "@/utils/chat/types"
import type { ErrorAction } from "@/utils/error-action"
import {
  asSchema,
  createUIMessageStream,
  InvalidToolInputError,
  streamText,
  toUIMessageStream,
} from "ai"
import { browser } from "#imports"
import { ANALYTICS_FEATURE } from "@/types/analytics"
import { buildFeatureUsedEventProperties } from "@/utils/analytics"
import { classifyFailureReason } from "@/utils/analytics-failure-reason"
import { UNKNOWN_FEATURE_PROVIDER } from "@/utils/analytics-provider"
import {
  halveLimits,
  measureContext,
  tokenScale,
  usedFraction,
  withTokenScale,
} from "@/utils/chat/budget"
import {
  COMPACT_AT,
  compactContext,
  fitStep,
  hasTurns,
  holdsEveryTurn,
  splitOpenTurn,
} from "@/utils/chat/compaction"
import {
  contextFingerprint,
  endStoppedTurn,
  endUnfinishedTurn,
  hasUnansweredToolCall,
  stripProviderState,
  truncateAfterLastUser,
} from "@/utils/chat/context"
import { clipSelection, getMessageText, toUserModelMessage } from "@/utils/chat/page-context"
import {
  ChatAnswerCutOffError,
  ChatContextOverflowError,
  getContextRecovery,
} from "@/utils/chat/recovery"
import {
  createConversationRecord,
  pruneConversations,
  readConversation,
  writeConversation,
} from "@/utils/chat/store"
import { chatSystemPrompt } from "@/utils/chat/system-prompt"
import { dropSurplusClosers } from "@/utils/chat/tool-input"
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
import { toToolModelOutput } from "./tool-output"

const log = createLogger("background/chat/turn")

/**
 * The most steps one turn finishes, however often they are started again after
 * a refusal. Reading a long page part by part takes a step a part; a turn that
 * is still calling tools after this many is stopped rather than left to spend
 * the user's quota.
 */
const MAX_STEPS = 30
/** How often a turn starts a step again after a provider refused it for the conversation it was sent. */
const MAX_RECOVERIES = 2
const TITLE_MAX_CHARS = 60
/** The least a limit learned from a provider's refusal is set to. */
const MIN_LEARNED_TOKEN_LIMIT = 2_000

export interface ChatTurn {
  /** The answer as the side panel's chat reads it. It ends without an error part when the turn fails. */
  stream: ReadableStream<ChatUIMessageChunk>
  /** Why the turn failed, once `stream` has ended; null when it did not. */
  failure: () => ChatErrorPayload | null
}

/**
 * Whether a step's finish reason says its answer broke off: the provider's
 * error, or a stream that ended before the provider had said it was done,
 * which the providers' packages and Built-in AI's server report as
 * "interrupted". Not "other": some gateways end a whole answer on it.
 */
function brokeOff(finishReason: string | undefined): boolean {
  return finishReason === "error" || finishReason === "interrupted"
}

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

function toErrorPayload(error: unknown): ChatErrorPayload {
  const builtInAiRequestId = getBuiltInAiRequestId(error)
  const action = failureAction(error)
  return {
    message:
      error instanceof ChatContextOverflowError
        ? i18n.t("sidePanel.chat.errors.tooLong")
        : error instanceof ChatAnswerCutOffError
          ? i18n.t("sidePanel.chat.errors.cutOff")
          : extractAISDKErrorMessage(error),
    ...(action && { action }),
    reason: classifyFailureReason(error),
    ...(builtInAiRequestId && { builtInAiRequestId }),
  }
}

/** A user's message as it is kept: only the parts Chat knows, whatever the panel sent. */
function toStoredUserMessage(message: ChatUIMessage): ChatUIMessage {
  return {
    id: typeof message.id === "string" && message.id ? message.id : getRandomUUID(),
    role: "user",
    parts: message.parts.flatMap((part): ChatUIMessage["parts"] => {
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
        default:
          return []
      }
    }),
  }
}

function titleOf(message: ChatUIMessage): string {
  return truncateText(getMessageText(message).replace(/\s+/g, " "), TITLE_MAX_CHARS)
}

type CompactionPart = Extract<ChatUIMessage["parts"][number], { type: "data-compaction" }>

/**
 * What stays of a question's answers when it is answered again: the lines
 * that tell of a summary or a cut the model's side still has. The summary and
 * whatever was cut of the turns before stay with it, and the conversation then
 * fits, so nothing would write the lines again.
 *
 * Of the summaries the last is the one the model is given. A cut gets one
 * line, as in any answer, and none when every turn is whole again: only what
 * the answer itself had read was cut, and that went with the answer.
 */
function markersToKeep(
  answers: readonly ChatUIMessage[],
  /** `cut`: whether a turn up to the question is not whole on the model's side. */
  options: { cut: boolean },
): CompactionPart[] {
  const said = answers
    .flatMap((answer) => answer.parts)
    .filter(
      (part): part is CompactionPart =>
        part.type === "data-compaction" && part.data.kind !== undefined,
    )
  const summary = said.findLast((part) => part.data.kind === "summary")
  const cut = options.cut ? said.find((part) => part.data.kind === "trimmed") : undefined
  return (
    said
      .filter((part) => part === summary || part === cut)
      // Numbered as the turn numbers its own, which go on from these.
      .map((part, index) => ({ ...part, id: `compaction-${index}` }))
  )
}

/** The conversation as the request leaves it, before it is answered. */
function applyRequest(
  record: ChatConversationRecord,
  request: ChatSendRequest,
): ChatConversationRecord {
  const base = { ...record, lastError: null, updatedAt: Date.now() }
  switch (request.trigger) {
    case "submit-message": {
      const message = toStoredUserMessage(request.message)
      return {
        ...base,
        title: record.title || titleOf(message),
        messages: [...record.messages, message],
        context: [...endUnfinishedTurn(record.context), toUserModelMessage(message)],
        tabId: request.tabId,
      }
    }
    case "regenerate-message": {
      const lastUser = record.messages.findLastIndex((message) => message.role === "user")
      const messages = record.messages.slice(0, lastUser + 1)
      // Only the end goes, so what a provider tied to the earlier messages still holds.
      const context = truncateAfterLastUser(record.context)
      const turns = messages.filter((message) => message.role === "user").length
      const markers = markersToKeep(record.messages.slice(lastUser + 1), {
        cut: !holdsEveryTurn(context, turns),
      })
      return {
        ...base,
        // The new answer begins as these lines: see `begun`.
        messages:
          markers.length > 0
            ? [...messages, { id: getRandomUUID(), role: "assistant", parts: markers }]
            : messages,
        context,
      }
    }
    default:
      // `continue`: the conversation as it stands.
      return base
  }
}

/** The page the latest user message came from, which the notes a tool saves are filed under. */
function lastPageOf(messages: readonly ChatUIMessage[]): ChatPageContext | null {
  const message = messages.findLast((candidate) => candidate.role === "user")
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
function countedTokens(usage: LanguageModelUsage): number | null {
  if (!usage.inputTokens) return null
  return usage.inputTokens + (usage.outputTokens ?? 0)
}

/**
 * What a failed turn leaves of its answer: the answer as of the last step that
 * finished. What the failed step had written goes: trying again continues from
 * the last step that finished, and would write it a second time. Every marker
 * that says something stays, those written after that step too: a marker is
 * given what it says once the summary or the cut it tells of is saved.
 */
function answerOfFailedTurn(
  settled: ChatUIMessage | undefined,
  written: ChatUIMessage,
): ChatUIMessage {
  const said = new Map<string, ChatUIMessage["parts"][number]>()
  for (const part of written.parts) {
    if (part.type === "data-compaction" && part.id !== undefined && part.data.kind !== undefined) {
      said.set(part.id, part)
    }
  }
  const parts = (settled?.parts ?? []).flatMap((part) => {
    if (part.type !== "data-compaction") return [part]
    const latest = part.id === undefined ? undefined : said.get(part.id)
    if (part.id !== undefined) said.delete(part.id)
    return latest ? [latest] : []
  })
  return { ...(settled ?? written), parts: [...parts, ...said.values()] }
}

function withoutProviderMetadata(chunk: ChatUIMessageChunk): ChatUIMessageChunk {
  if (!("providerMetadata" in chunk)) return chunk
  // Thinking signatures and the like: the model's side of the conversation
  // keeps them (`context`); the panel has no use for them.
  const { providerMetadata: _providerMetadata, ...rest } = chunk
  return rest
}

/**
 * Answers a request: one turn of a conversation, from the user's message to
 * the model's last word, through as many model calls and tool calls as it
 * takes. It runs here in the background so that it goes on while the side
 * panel is closed, or its page is loaded anew.
 *
 * The conversation is saved as the turn goes: the user's message before the
 * model is called, the model's side after every step, and the answer the
 * panel shows after every step and at the end.
 */
export async function startChatTurn(
  request: ChatSendRequest,
  signal: AbortSignal,
): Promise<ChatTurn> {
  let record = applyRequest(
    (await readConversation(request.chatId)) ?? createConversationRecord(request.chatId),
    request,
  )
  await writeConversation(record)

  const save = async (patch: Partial<ChatConversationRecord>) => {
    record = { ...record, ...patch, updatedAt: Date.now() }
    await writeConversation(record)
  }

  /**
   * The answer as the request left it begun: the lines kept of an answer that
   * is written again. The turn goes on writing this message, so the lines are
   * saved from the first and stay if the turn fails before it has written a
   * thing.
   */
  const lastMessage = record.messages.at(-1)
  const begun =
    request.trigger === "regenerate-message" && lastMessage?.role === "assistant"
      ? lastMessage
      : undefined
  const transcript = begun ? record.messages.slice(0, -1) : record.messages
  /** The tab the last user message was sent from, which this turn answers. */
  const { tabId } = record
  let failure: ChatErrorPayload | null = null
  /** The answer as of the last step that finished. */
  let settledAnswer: ChatUIMessage | undefined

  const startedAt = Date.now()
  let provider: FeatureProviderAnalytics = UNKNOWN_FEATURE_PROVIDER
  /** Whether the model was called at all, the steps that finished, and the tool calls in them. */
  let modelCalled = false
  let stepCount = 0
  let toolCallCount = 0

  /** One `feature_used` event a turn, as every other feature sends one a run. */
  const reportTurn = async () => {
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

  const stream = createUIMessageStream<ChatUIMessage>({
    generateId: getRandomUUID,
    originalMessages: begun && [begun],
    execute: async ({ writer }) => {
      try {
        await answer((chunk) => writer.write(chunk))
      } catch (error) {
        if (signal.aborted) return
        log.error("A Chat turn failed", { error })
        failure = toErrorPayload(error)
      }
    },
    onStepEnd: async ({ responseMessage }) => {
      settledAnswer = responseMessage
      await save({ messages: [...transcript, responseMessage] })
    },
    onEnd: async ({ responseMessage }) => {
      const kept = failure ? answerOfFailedTurn(settledAnswer, responseMessage) : responseMessage
      await save({
        messages: kept.parts.length > 0 ? [...transcript, kept] : transcript,
        lastError: failure,
      })
      await pruneConversations()
      // A turn asked to go on that had nothing left to answer ran nothing.
      if (modelCalled || failure) void reportTurn()
    },
  })

  async function answer(write: (chunk: ChatUIMessageChunk) => void): Promise<void> {
    // Nothing is left to answer: the turn asked to go on had already ended.
    // Checked before the start is written, which opens an answer in the panel.
    if (record.context.at(-1)?.role === "assistant") {
      write({ type: "finish" })
      return
    }

    const chatModel = await resolveChatModel({ conversationId: record.id })
    provider = chatModel.provider
    write({ type: "start", messageMetadata: { model: chatModel.name } })
    // The panel took the lines down with the answer that is being written again.
    const keptMarkers = (begun?.parts ?? []).filter((part) => part.type === "data-compaction")
    for (const { id, data } of keptMarkers) write({ type: "data-compaction", id, data })

    const page = lastPageOf(transcript)
    const notebookTools = await listNotebookTools(signal)
    // Stopped before the turn had its tools. Going on would rewrite the
    // conversation for a tool list that is not the account's.
    if (signal.aborted) {
      await save({ context: endStoppedTurn(record.context, null) })
      write({ type: "abort" })
      return
    }
    const tools: ToolSet = {
      ...createPageTools({
        tabId,
        // A new message's tab is on its page. An answer started again reads the
        // tab only while it still is: see `expected`.
        expected: request.trigger === "submit-message" ? null : page,
      }),
      ...createNotebookTools(notebookTools ?? [], { page }),
    }
    const toolSpecs = await describeTools(tools)
    const system = chatSystemPrompt(Object.keys(tools), {
      notebooksUnreachable: notebookTools === null,
    })
    const instructions = chatModel.instructions(system)

    // What the conversation learned of one model's window says nothing of another's.
    const learned = record.tokenLimit
    let limits: ContextLimits =
      !chatModel.builtIn && learned?.model === chatModel.key
        ? { tokens: learned.tokens }
        : chatModel.limits
    /** A limit just learned, kept with the conversation once a step has gone through within it. */
    let unkeptTokenLimit: number | null = null
    /**
     * How the model's count of the last step it finished compares with the
     * estimate of that step. The conversation is measured as that model counts
     * it: what the step held at the model's count, what was added since at its
     * estimate, scaled alike. Nothing is taken from another model's count:
     * each counts the same text differently.
     */
    let scale = record.tokenScale?.model === chatModel.key ? record.tokenScale.scale : 1
    const measure = (messages: readonly ModelMessage[]) =>
      withTokenScale(measureContext(system, messages, toolSpecs), scale)
    const used = (messages: readonly ModelMessage[]) => usedFraction(measure(messages), limits)

    let context = record.context

    const fingerprint = contextFingerprint({
      model: chatModel.key,
      system,
      tools: toolSpecs,
    })
    if (record.fingerprint !== fingerprint) {
      if (record.fingerprint !== null) context = stripProviderState(context)
      await save({ context, fingerprint })
    }

    const summarize = async (messages: ModelMessage[]): Promise<string> => {
      const result = streamText({
        model: chatModel.model,
        instructions,
        messages,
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
      // An answer that broke off does not reject: its text is the beginning of
      // a summary. What a filter cut short, or what came before a tool call,
      // is not the summary either, and the turns it would stand for are gone
      // for good once it is saved. One that ran into the output limit is kept:
      // it holds more of those turns than dropping them leaves.
      if (brokeOff(finishReason) || finishReason === "content-filter" || toolCalls.length > 0) {
        throw new Error(`The summary was not written to its end (${finishReason})`)
      }
      return text
    }

    let markers = keptMarkers.length
    /**
     * The marker of a cut that is in `context` and not saved yet. It is given
     * what it says when `keepContext` saves the cut. A step cut to fit is saved
     * as it ends. Turns cut or dropped for want of a summary wait for a step to
     * go through without them: what kept the summary from being written may
     * fail that step too (no network, no session, a quota used up), and the
     * conversation then stays saved whole. They are saved sooner when the user
     * stops the turn, when a refused step is sent again without its provider's
     * state, or with a summary written later in the turn.
     */
    let unkeptTrim: string | null = null
    /** Every cut is told of in the same words, so an answer gets one such marker at most. */
    let cutMarked = keptMarkers.some((part) => part.data.kind === "trimmed")
    /** Saves the model's side of the conversation as it now is, and tells the panel of a cut in it. */
    const keepContext = async (patch: Partial<ChatConversationRecord> = {}) => {
      await save({ ...patch, context })
      if (unkeptTrim === null) return
      write({ type: "data-compaction", id: unkeptTrim, data: { state: "done", kind: "trimmed" } })
      unkeptTrim = null
    }

    const compact = async () => {
      const { settled, open } = splitOpenTurn(context)
      if (!hasTurns(settled)) return
      const id = `compaction-${markers++}`
      write({ type: "data-compaction", id, data: { state: "running" } })
      const result = await compactContext(settled, { summarize, used, open })
      if (signal.aborted) {
        write({ type: "data-compaction", id, data: { state: "done" } })
        return
      }
      // The turns before the open one changed, so what a provider tied to its
      // answers in the open one no longer holds either.
      context = [...result.context, ...stripProviderState(open)]
      if (result.summary === undefined) {
        if (!cutMarked) {
          cutMarked = true
          unkeptTrim = id
        }
        write({ type: "data-compaction", id, data: { state: "done" } })
        return
      }
      // Turns dropped earlier in this turn are not in the summary, which was
      // written of what was left: their marker is written with it.
      await keepContext()
      let summaryId = id
      // Nor are turns the request for the summary could not carry. The marker
      // that said a summary was being written tells of them, and the summary
      // gets one after it.
      if (result.droppedTurns && !cutMarked) {
        cutMarked = true
        write({ type: "data-compaction", id, data: { state: "done", kind: "trimmed" } })
        summaryId = `compaction-${markers++}`
      }
      write({
        type: "data-compaction",
        id: summaryId,
        data: { state: "done", kind: result.kind, summary: result.summary },
      })
    }

    let abortWritten = false
    /** What the step that last started was sent. */
    let stepInput: ModelMessage[] = context
    /**
     * The marker of that step, when the conversation was cut to fit for it and
     * the answer does not say so yet. It is written before the step, where the
     * cut was made, and says nothing until the step is kept: a step that fails
     * takes its cut with it.
     */
    let stepTrim: string | null = null

    /**
     * Runs the turn's steps from where the conversation stands, until the
     * answer ends, the user stops it or a step fails. Resolves with the
     * failure, and with the step that had started and not finished, if any.
     */
    const runSteps = async (): Promise<{ failure: unknown; openStep: OpenStep | null }> => {
      let stepFailure: unknown
      const noteFailure = (error: unknown) => {
        stepFailure ??= error
      }
      let openStep: OpenStep | null = null

      const stepsBefore = stepCount
      const result = streamText({
        model: chatModel.model,
        instructions,
        messages: context,
        tools,
        ...chatModel.settings,
        // The SDK goes on after a step whose tools ran, also when its provider
        // sent an error on the way. The turn fails on that error, so it ends there.
        stopWhen: ({ steps }) =>
          stepFailure !== undefined || stepsBefore + steps.length >= MAX_STEPS,
        abortSignal: signal,
        repairToolCall: async ({ toolCall, error }) => {
          if (!InvalidToolInputError.isInstance(error)) return null
          const input = dropSurplusClosers(toolCall.input)
          if (input === null) return null
          log.warn("A tool call's input had closing brackets after its end; running it without", {
            tool: toolCall.toolName,
          })
          return { ...toolCall, input }
        },
        prepareStep: ({ messages }) => {
          const fitted = fitStep(messages, used)
          stepInput = fitted
          stepTrim = null
          if (fitted === messages) return undefined
          // A long page is cut to fit again every few steps.
          if (!cutMarked) {
            stepTrim = `compaction-${markers++}`
            write({ type: "data-compaction", id: stepTrim, data: { state: "done" } })
          }
          return { messages: fitted }
        },
        onStepEnd: async (step) => {
          // The AI SDK ends a step that was cut off like any other. One of the
          // user's own providers can end a stream with an error part in place
          // of throwing, a connection that drops can end one with no word at
          // all, and a step that stops on the output limit or a filter may
          // have written tool calls, which the SDK then does not run. Kept, a
          // broken-off step would stand as the answer, and a call without a
          // result has every provider refuse the conversation from then on. So
          // nothing of such a step is kept, the turn fails, and trying again
          // sends it anew.
          if (brokeOff(step.finishReason) || hasUnansweredToolCall(step.response.messages)) {
            log.warn("A Chat step was cut off", {
              finishReason: step.finishReason,
              rawFinishReason: step.rawFinishReason,
            })
            noteFailure(new ChatAnswerCutOffError(step.rawFinishReason ?? step.finishReason))
            return
          }
          // Exactly what the step was sent and what it answered: the next step,
          // and the next turn, send the same again with more at the end.
          context = [...stepInput, ...step.response.messages]
          if (stepTrim !== null) {
            cutMarked = true
            unkeptTrim = stepTrim
            stepTrim = null
          }
          stepCount += 1
          toolCallCount += step.toolCalls.length
          const tokens = unkeptTokenLimit
          unkeptTokenLimit = null
          const counted = countedTokens(step.usage)
          if (counted !== null) {
            // The model counted what it was sent and what it wrote. What its
            // tools returned came after, and is estimated.
            const answered = step.response.messages.filter(({ role }) => role === "assistant")
            scale = tokenScale(
              counted,
              measureContext(system, [...stepInput, ...answered], toolSpecs).tokens,
            )
          }
          await keepContext({
            ...(counted !== null && { tokenScale: { model: chatModel.key, scale } }),
            ...(tokens !== null && { tokenLimit: { model: chatModel.key, tokens } }),
          })
        },
        onError: ({ error }) => noteFailure(error),
      })

      /** How each step ended, until the reader below gets to its end: the panel's stream does not say. */
      const stepEnds: string[] = []
      const parts = result.stream.pipeThrough(
        new TransformStream<TextStreamPart<ToolSet>, TextStreamPart<ToolSet>>({
          transform(part, controller) {
            if (part.type === "finish-step") stepEnds.push(part.finishReason)
            controller.enqueue(part)
          },
        }),
      )

      const reader = toUIMessageStream<ToolSet, ChatUIMessage>({
        stream: parts,
        tools,
        // One message for the whole turn, however often its steps are started again.
        sendStart: false,
        sendFinish: false,
        // The panel shows a failed tool call the text the model read of it.
        redactToolErrors: false,
        onError: (error) => {
          noteFailure(error)
          return ""
        },
      }).getReader()

      for (;;) {
        const { done, value } = await reader.read()
        if (done) break
        switch (value.type) {
          // The turn's failure reaches the panel once, when the turn is over.
          case "error":
            continue
          case "start-step":
            modelCalled = true
            openStep = { text: "", calls: [] }
            break
          case "text-delta":
            if (openStep) openStep.text += value.delta
            break
          // What the step's tools have done, for the model to be told if the user stops here.
          case "tool-input-available":
          case "tool-input-error":
            openStep?.calls.push({
              toolCallId: value.toolCallId,
              toolName: value.toolName,
              input: value.input,
              ...(value.type === "tool-input-error" && {
                output: { type: "error-text", value: value.errorText },
              }),
            })
            break
          case "tool-output-available":
          case "tool-output-error": {
            const call = openStep?.calls.find(({ toolCallId }) => toolCallId === value.toolCallId)
            if (call) {
              call.output =
                value.type === "tool-output-error"
                  ? { type: "error-text", value: value.errorText }
                  : toToolModelOutput({ output: value.output })
            }
            break
          }
          case "finish-step": {
            // A step that was cut off, as `onStepEnd` tells one: the answer is not settled on it.
            const cutOff =
              brokeOff(stepEnds.shift()) ||
              openStep?.calls.some((call) => call.output === undefined)
            openStep = null
            if (cutOff) continue
            break
          }
          case "abort":
            abortWritten = true
            break
          default:
            break
        }
        write(withoutProviderMetadata(value))
      }
      return { failure: stepFailure, openStep }
    }

    if (used(context) > COMPACT_AT) await compact()

    let stoppedStep: OpenStep | null = null
    for (let recoveries = 0; !signal.aborted; recoveries++) {
      const { failure: stepFailure, openStep } = await runSteps()
      if (signal.aborted) {
        stoppedStep = openStep
        break
      }
      if (stepFailure === undefined) break

      const recovery = recoveries < MAX_RECOVERIES ? getContextRecovery(stepFailure) : null
      if (recovery === null) throw stepFailure
      log.warn("A Chat step was refused for the conversation it was sent; sending it again", {
        recovery,
        error: stepFailure,
      })
      if (recovery === "strip") {
        context = stripProviderState(context)
        await keepContext()
      } else {
        limits = halveLimits(limits, measure(stepInput))
        if (!chatModel.builtIn && limits.tokens !== undefined) {
          unkeptTokenLimit = Math.max(MIN_LEARNED_TOKEN_LIMIT, limits.tokens)
          limits = { tokens: unkeptTokenLimit }
        }
        // With no earlier turn to summarize, `fitStep` cuts the open one to the new limits.
        await compact()
      }
    }

    if (signal.aborted) {
      context = endStoppedTurn(context, stoppedStep)
      await keepContext()
      if (!abortWritten) write({ type: "abort" })
      return
    }
    write({ type: "finish" })
  }

  return { stream, failure: () => failure }
}
