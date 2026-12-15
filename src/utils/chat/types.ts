import type { UIMessage, UIMessageChunk } from "ai"
import type { AnalyticsFailureReason } from "@/types/analytics"
import type { ErrorAction } from "@/utils/error-action"

/** The page a message was sent from, as the side panel read it off the active tab. */
export interface ChatPageContext {
  title: string
  url: string
}

/** The text selected on that page when the message was sent. */
export interface ChatSelectionContext {
  text: string
}

/**
 * A place in an answer from which the model is given less than was said
 * before it (`projectContext`). Nothing is removed from the conversation: the
 * panel goes on showing every message, and an answer written again without
 * the record is given all of it once more.
 *
 * `running` while the model writes a summary. Done with no `kind`, the record
 * says nothing: no summary was written, or the one written was not kept.
 * - `summary`: the model is given `summary` in place of every message before
 *   the one `keptFrom` names.
 * - `trimmed`: the large tool results of the turns before the one it was
 *   written in are left out.
 * - `state`: only what the provider attached to its earlier answers is left
 *   out, which the panel never showed.
 */
export interface ChatCompactionData {
  state: "running" | "done"
  kind?: "summary" | "trimmed" | "state"
  summary?: string
  /** With a summary: the id of the first message still given as it was said. */
  keptFrom?: string
}

// A type, not an interface: the AI SDK takes the data parts as a record, which
// an interface is not, and an index signature would leave each part's data unknown.
// eslint-disable-next-line typescript/consistent-type-definitions
export type ChatDataParts = {
  page: ChatPageContext
  selection: ChatSelectionContext
  compaction: ChatCompactionData
}

/** A failed turn, as it is kept with its answer and shown under it. */
export interface ChatErrorPayload {
  message: string
  /** What the user can do about it, when the background knows. */
  action?: ErrorAction
  reason?: AnalyticsFailureReason
  /** A failed Built-in AI call's id on the server, for the user to quote in a report. */
  builtInAiRequestId?: string
}

/**
 * Why a turn failed, as far as it decides what the user can do next:
 * - `error`: a step broke off, or could not be sent;
 * - `cut_off`: the model stopped on its output limit or a filter;
 * - `full`: the conversation no longer fits what a step may carry;
 * - `steps`: the turn took every step one may;
 * - `interrupted`: the browser stopped the background while the turn ran.
 */
export type ChatFailureKind = "error" | "cut_off" | "full" | "steps" | "interrupted"

/** How the turn an answer belongs to stands. Only the background changes it. */
export type ChatTurnState =
  | { status: "running" }
  | { status: "done" }
  | { status: "stopped" }
  | { status: "failed"; kind: ChatFailureKind; error: ChatErrorPayload }

export interface ChatMessageMetadata {
  /** On a user's message: the tab it was sent from; null when it came without its page. */
  tabId?: number | null
  /** On an answer: the display name of the model that wrote it. */
  model?: string
  /** On an answer: how its turn stands. An answer kept without one is over. */
  turn?: ChatTurnState
  /** On an answer: the `contextFingerprint` it was written under. */
  fingerprint?: string
  /**
   * On an answer: the `tokenScale` of the last step its model finished and
   * counted, by `ChatModel.key`. One model's count says nothing of another's.
   */
  tokenScale?: { model: string; scale: number }
}

export type ChatUIMessage = UIMessage<ChatMessageMetadata, ChatDataParts>
export type ChatUIMessageChunk = UIMessageChunk<ChatMessageMetadata, ChatDataParts>

/** A page a web search found, as the panel lists it under the search. */
export interface ChatWebSource {
  title: string
  url: string
}

/**
 * What every Chat tool returns: the text the model reads, and whether the call
 * failed. The rest is for the panel, which shows it with the call; the model
 * reads only `text` (`toToolModelOutput`).
 */
export interface ChatToolOutput {
  text: string
  isError?: boolean
  /** The pages a web search found, listed under it. */
  sources?: ChatWebSource[]
  /** What the user can do about a failed call, such as upgrading, as a button under it. */
  action?: ErrorAction
  /**
   * The sites a call could not read because the extension may not, as the
   * origin pattern the browser asks the user to allow (`https://example.com/*`).
   */
  siteAccess?: string
}

export const CHAT_PORT_NAME = "chat"

interface ChatSendBase {
  type: "send"
  chatId: string
}

export type ChatSendRequest =
  | (ChatSendBase & {
      trigger: "submit-message"
      message: ChatUIMessage
      /** The tab whose page the message is about; null when the user left the page out. */
      tabId: number | null
    })
  /** Answer the last user message again, dropping every answer it already has. */
  | (ChatSendBase & { trigger: "regenerate-message" })
  /**
   * Go on with a turn that failed, in a new answer after the failed one: the
   * tools the turn has run are not run again.
   */
  | (ChatSendBase & { trigger: "continue" })

export type ChatPortRequest =
  | ChatSendRequest
  /** Attach to a turn that is running, or just ended, for this conversation. */
  | { type: "reconnect"; chatId: string }
  | { type: "ping" }

export type ChatPortResponse =
  | { type: "chunk"; chunk: ChatUIMessageChunk }
  /** The turn is over, however it ended: its answer says how (`ChatTurnState`). */
  | { type: "end" }
  /** The turn could not be run at all, so no answer says why. */
  | { type: "error"; error: ChatErrorPayload }
  /** Answer to `reconnect` when no turn is there to attach to. */
  | { type: "idle" }

/** A conversation as the side panel loads it. */
export interface ChatConversationSnapshot {
  id: string
  messages: ChatUIMessage[]
}

export interface ChatConversationSummary {
  id: string
  title: string
  updatedAt: number
}

/** How the turn of the conversation's last answer stands; none before the first answer. */
export function lastTurnOf(messages: readonly ChatUIMessage[]): ChatTurnState | undefined {
  const last = messages.at(-1)
  if (last?.role !== "assistant") return undefined
  return last.metadata?.turn ?? { status: "done" }
}
