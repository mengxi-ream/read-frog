import type { ChatUIMessage } from "@/utils/chat/types"
import { Entity } from "dexie"

/**
 * One side panel Chat conversation, written only by the background
 * (entrypoints/background/chat). It is kept once, as the messages the panel
 * shows: what a model is sent is worked out from them for every step
 * (utils/chat/projection.ts), and how a turn stands is kept on its answer.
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
  /**
   * When its last answer began to wait for the user to allow its calls, and
   * none while it does not: what counts the conversations that wait. Worked
   * out from the answer as the conversation is written.
   */
  waitingSince?: number
}
