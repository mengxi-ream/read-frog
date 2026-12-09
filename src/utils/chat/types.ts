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
 * What happened to the earlier messages before this answer: while the model
 * writes the summary (`running`), and how it ended. `summary` is what the model
 * is given in their place; `trimmed` means there is none, and the model's copy
 * had tool results cut short or its oldest turns dropped to fit.
 */
export interface ChatCompactionData {
  state: "running" | "done"
  kind?: "summary" | "trimmed"
  summary?: string
}

// A type, not an interface: the AI SDK takes the data parts as a record, which
// an interface is not, and an index signature would leave each part's data unknown.
// eslint-disable-next-line typescript/consistent-type-definitions
export type ChatDataParts = {
  page: ChatPageContext
  selection: ChatSelectionContext
  compaction: ChatCompactionData
}

export interface ChatMessageMetadata {
  /** The display name of the model that answered. */
  model?: string
}

export type ChatUIMessage = UIMessage<ChatMessageMetadata, ChatDataParts>
export type ChatUIMessageChunk = UIMessageChunk<ChatMessageMetadata, ChatDataParts>

/** What every Chat tool returns: the text the model reads, and whether the call failed. */
export interface ChatToolOutput {
  text: string
  isError?: boolean
}

/** A failed turn, as it crosses the port and is kept with the conversation. */
export interface ChatErrorPayload {
  message: string
  /** What the user can do about it, when the background knows. */
  action?: ErrorAction
  reason?: AnalyticsFailureReason
  /** A failed Built-in AI call's id on the server, for the user to quote in a report. */
  builtInAiRequestId?: string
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
  /**
   * Answer the last user message again, dropping any answer it already has.
   * The lines that tell of a summary or a cut stay, at the head of the new one.
   */
  | (ChatSendBase & { trigger: "regenerate-message" })
  /**
   * Go on with a turn that failed or was cut off, from the last step it
   * finished: the tools that step ran are not run again.
   */
  | (ChatSendBase & { trigger: "continue" })

export type ChatPortRequest =
  | ChatSendRequest
  /** Attach to a turn that is running, or just ended, for this conversation. */
  | { type: "reconnect"; chatId: string }
  | { type: "ping" }

export type ChatPortResponse =
  | { type: "chunk"; chunk: ChatUIMessageChunk }
  | { type: "end" }
  | { type: "error"; error: ChatErrorPayload }
  /** Answer to `reconnect` when no turn is there to attach to. */
  | { type: "idle" }

/** A conversation as the side panel loads it. */
export interface ChatConversationSnapshot {
  id: string
  messages: ChatUIMessage[]
  /** The last turn's failure, until another message is sent. */
  lastError: ChatErrorPayload | null
}

export interface ChatConversationSummary {
  id: string
  title: string
  updatedAt: number
}
