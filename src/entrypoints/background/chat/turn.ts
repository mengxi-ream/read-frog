import type { ModelMessage, ToolSet } from "ai"
import type { FeatureProviderAnalytics } from "@/types/analytics"
import type { ContextLimits, ContextSize } from "@/utils/chat/budget"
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
  isStepCount,
  streamText,
  toUIMessageStream,
} from "ai"
import { browser } from "#imports"
import { buildFeatureUsedEventProperties } from "@/utils/analytics"
import { classifyFailureReason } from "@/utils/analytics-failure-reason"
import { UNKNOWN_FEATURE_PROVIDER } from "@/utils/analytics-provider"
import { measureContext, usedFraction } from "@/utils/chat/budget"
import {
  COMPACT_AT,
  compactContext,
  fitStep,
  hasTurns,
  splitOpenTurn,
} from "@/utils/chat/compaction"
import {
  appendPartialAnswer,
  contextFingerprint,
  stripProviderState,
  truncateAfterLastUser,
} from "@/utils/chat/context"
import { clipSelection, getMessageText, toUserModelMessage } from "@/utils/chat/page-context"
import { ChatContextOverflowError, getContextRecovery } from "@/utils/chat/recovery"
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

const log = createLogger("background/chat/turn")

/**
 * The most model calls one turn makes. Reading a long page part by part takes
 * a call a part; a turn that is still calling tools after this many is stopped
 * rather than left to spend the user's quota.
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

/** What the user can do about a failure: what the error names, or the way past a plan's wall. */
function failureAction(error: unknown): ErrorAction | undefined {
  if (!(error instanceof BackgroundStreamError)) return undefined
  if (error.action) return error.action
  // Chat's model menu cannot gray out a model the plan does not include while
  // `hostedAi.status` says nothing of Chat, so the wall is first met here.
  return error.code === "HOSTED_AI_TIER_RESTRICTED" ? upgradeAction() : undefined
}

function toErrorPayload(error: unknown): ChatErrorPayload {
  const builtInAiRequestId = getBuiltInAiRequestId(error)
  const action = failureAction(error)
  return {
    message:
      error instanceof ChatContextOverflowError
        ? i18n.t("sidePanel.chat.errors.tooLong")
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
        context: [...record.context, toUserModelMessage(message)],
      }
    }
    case "regenerate-message": {
      const lastUser = record.messages.findLastIndex((message) => message.role === "user")
      return {
        ...base,
        messages: record.messages.slice(0, lastUser + 1),
        // Only the end goes, so what a provider tied to the earlier messages still holds.
        context: truncateAfterLastUser(record.context),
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

/** The tools as a provider is told of them, in the order the AI SDK sends them: by name. */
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

/** Half of what a refused step held, or of the limit if that is less, in every unit that has a limit. */
function halveLimits(limits: ContextLimits, refused: ContextSize): ContextLimits {
  const halved: ContextLimits = {}
  for (const key of Object.keys(limits) as (keyof ContextSize)[]) {
    const limit = limits[key]
    if (limit !== undefined) {
      halved[key] = Math.max(1, Math.floor(Math.min(limit, refused[key]) / 2))
    }
  }
  return halved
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
 * takes. It runs here in the background so that it goes on when the side panel
 * is reloaded, as Edge does on every tab switch.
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

  const transcript = record.messages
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
      const tab =
        request.tabId === null
          ? undefined
          : await browser.tabs.get(request.tabId).catch(() => undefined)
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
      // What a failed step had written goes: trying again continues from the
      // last step that finished, and would write it a second time.
      const kept = failure
        ? (settledAnswer ?? {
            ...responseMessage,
            parts: responseMessage.parts.filter((part) => part.type.startsWith("data-")),
          })
        : responseMessage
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
    const chatModel = await resolveChatModel({
      conversationId: record.id,
      tokenLimit: record.tokenLimit,
    })
    provider = chatModel.provider
    write({ type: "start", messageMetadata: { model: chatModel.name } })

    const tools: ToolSet = {
      ...createPageTools({ tabId: request.tabId }),
      ...createNotebookTools(await listNotebookTools(), { page: lastPageOf(transcript) }),
    }
    const toolSpecs = await describeTools(tools)
    const system = chatSystemPrompt(Object.keys(tools))
    const instructions = chatModel.instructions(system)

    let limits = chatModel.limits
    const measure = (messages: readonly ModelMessage[]) =>
      measureContext(system, messages, toolSpecs)
    const used = (messages: readonly ModelMessage[]) => usedFraction(measure(messages), limits)

    let context = record.context
    // Nothing is left to answer: the turn asked to go on had already ended.
    if (context.at(-1)?.role === "assistant") {
      write({ type: "finish" })
      return
    }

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
        // `text` rejects with the error; without a handler the AI SDK logs it too.
        onError: () => {},
      })
      return await result.text
    }

    let markers = 0
    const compact = async () => {
      const { settled, open } = splitOpenTurn(context)
      if (!hasTurns(settled)) return
      const id = `compaction-${markers++}`
      write({ type: "data-compaction", id, data: { state: "running" } })
      const result = await compactContext(settled, {
        summarize,
        used: (messages) => used([...messages, ...open]),
      })
      if (signal.aborted) {
        write({ type: "data-compaction", id, data: { state: "done" } })
        return
      }
      // The turns before the open one changed, so what a provider tied to its
      // answers in the open one no longer holds either.
      context = [...result.context, ...stripProviderState(open)]
      await save({ context })
      write({
        type: "data-compaction",
        id,
        data: {
          state: "done",
          kind: result.kind,
          ...(result.summary !== undefined && { summary: result.summary }),
        },
      })
    }

    /** Whether a step has started and not finished, and the text it has written. */
    let stepOpen = false
    let partialText = ""
    let abortWritten = false
    /** What the step that last started was sent. */
    let stepInput: ModelMessage[] = context

    const runSteps = async (): Promise<unknown> => {
      let stepFailure: unknown
      const noteFailure = (error: unknown) => {
        stepFailure ??= error
      }

      const result = streamText({
        model: chatModel.model,
        instructions,
        messages: context,
        tools,
        ...chatModel.settings,
        stopWhen: isStepCount(MAX_STEPS),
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
          if (fitted === messages) return undefined
          write({
            type: "data-compaction",
            id: `compaction-${markers++}`,
            data: { state: "done", kind: "trimmed" },
          })
          return { messages: fitted }
        },
        onStepEnd: async (step) => {
          // Exactly what the step was sent and what it answered: the next step,
          // and the next turn, send the same again with more at the end.
          context = [...stepInput, ...step.response.messages]
          stepCount += 1
          toolCallCount += step.toolCalls.length
          await save({ context })
        },
        onError: ({ error }) => noteFailure(error),
      })

      const reader = toUIMessageStream<ToolSet, ChatUIMessage>({
        stream: result.stream,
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
            stepOpen = true
            partialText = ""
            break
          case "text-delta":
            partialText += value.delta
            break
          case "finish-step":
            stepOpen = false
            break
          case "abort":
            abortWritten = true
            break
          default:
            break
        }
        write(withoutProviderMetadata(value))
      }
      return stepFailure
    }

    if (used(context) > COMPACT_AT) await compact()

    for (let recoveries = 0; !signal.aborted; recoveries++) {
      const stepFailure = await runSteps()
      if (stepFailure === undefined || signal.aborted) break

      const recovery = recoveries < MAX_RECOVERIES ? getContextRecovery(stepFailure) : null
      if (recovery === null) throw stepFailure
      log.warn("A Chat step was refused for the conversation it was sent; sending it again", {
        recovery,
        error: stepFailure,
      })
      stepOpen = false
      if (recovery === "strip") {
        context = stripProviderState(context)
        await save({ context })
      } else {
        limits = halveLimits(limits, measure(stepInput))
        if (!chatModel.builtIn && limits.tokens !== undefined) {
          limits = { tokens: Math.max(MIN_LEARNED_TOKEN_LIMIT, limits.tokens) }
          await save({ tokenLimit: limits.tokens })
        }
        // With no earlier turn to summarize, `fitStep` cuts the open one to the new limits.
        await compact()
      }
    }

    if (signal.aborted) {
      if (stepOpen) {
        context = appendPartialAnswer(context, partialText)
        await save({ context })
      }
      if (!abortWritten) write({ type: "abort" })
      return
    }
    write({ type: "finish" })
  }

  return { stream, failure: () => failure }
}
