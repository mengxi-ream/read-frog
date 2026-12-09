import type { ModelMessage } from "ai"
import type { ChatErrorPayload, ChatUIMessage } from "@/utils/chat/types"
import { Entity } from "dexie"

/**
 * One side panel Chat conversation, written only by the background
 * (entrypoints/background/chat). It is kept twice over: `messages` is what the
 * panel shows, every message as it was; `context` is what the model is given,
 * which a compaction replaces with a summary and the last turns
 * (utils/chat/compaction.ts).
 */
export default class ChatConversation extends Entity {
  /** Random, from crypto.randomUUID(); also names the conversation to Built-in AI. */
  id!: string
  /** The start of the first message. */
  title!: string
  /** Epoch milliseconds. */
  createdAt!: number
  updatedAt!: number
  messages!: ChatUIMessage[]
  /** The model's side of the conversation, without the system prompt. */
  context!: ModelMessage[]
  /**
   * The tab the last user message was sent from, null when it came without its
   * page: the tab its answer reads, also when the answer is started again with
   * the panel beside another one. An id is another tab's once the browser was
   * closed, so it is good only together with the page that message names.
   */
  tabId!: number | null
  /**
   * A token limit learned from one of the user's own models refusing a step as
   * too long: what the conversation is kept within while it runs on that
   * model, named by `ChatModel.key`.
   */
  tokenLimit!: { model: string; tokens: number } | null
  /**
   * The `tokenScale` of the last step a model finished and counted, kept so
   * that the next turn measures the conversation as that model counts it.
   * Named by `ChatModel.key`: one model's count says nothing of another's.
   */
  tokenScale!: { model: string; scale: number } | null
  /** `contextFingerprint` of what the reasoning in `context` was written under. */
  fingerprint!: string | null
  /** The last turn's failure, until another message is sent. */
  lastError!: ChatErrorPayload | null
}
