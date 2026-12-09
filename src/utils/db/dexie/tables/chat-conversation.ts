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
   * A token limit learned from the user's own provider refusing a step as too
   * long: what the conversation is kept within from then on.
   */
  tokenLimit!: number | null
  /** `contextFingerprint` of what the reasoning in `context` was written under. */
  fingerprint!: string | null
  /** The last turn's failure, until another message is sent. */
  lastError!: ChatErrorPayload | null
}
