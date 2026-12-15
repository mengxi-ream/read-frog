import { Entity } from "dexie"

/**
 * An image the user attached to a Chat message (`ChatImageData`). The side
 * panel writes it as it sends the message, already scaled and encoded; the
 * background reads it back for each turn that sends it. Kept apart from the
 * conversation, which is written whole many times a turn.
 */
export default class ChatImage extends Entity {
  /** Random, from crypto.randomUUID(); the message's `data-image` part names it. */
  id!: string
  /** The conversation it was attached in: it goes when that conversation goes. */
  conversationId!: string
  mediaType!: string
  data!: Uint8Array<ArrayBuffer>
  /** Epoch milliseconds. One no message names is let go a while after (`pruneChatImages`). */
  createdAt!: number
}
