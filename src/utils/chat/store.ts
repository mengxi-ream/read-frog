import type { ChatConversationSummary } from "./types"
import type ChatConversation from "@/utils/db/dexie/tables/chat-conversation"
import { db } from "@/utils/db/dexie/db"
import { deleteChatImages } from "./image-store"
import { lastTurnOf } from "./types"

/** The most conversations kept; the oldest go when a new one is saved past it. */
const KEPT_CONVERSATIONS = 100

export type ChatConversationRecord = Pick<
  ChatConversation,
  "id" | "title" | "createdAt" | "updatedAt" | "messages"
>

export function createConversationRecord(id: string, now = Date.now()): ChatConversationRecord {
  return { id, title: "", createdAt: now, updatedAt: now, messages: [] }
}

export async function readConversation(id: string): Promise<ChatConversationRecord | undefined> {
  return await db.chatConversation.get(id)
}

export async function writeConversation(record: ChatConversationRecord): Promise<void> {
  const { id, title, createdAt, updatedAt, messages } = record
  const waiting = lastTurnOf(messages)?.status === "waiting"
  await db.chatConversation.put({
    id,
    title,
    createdAt,
    updatedAt,
    messages,
    ...(waiting && { waitingSince: updatedAt }),
  })
}

/** Lets go of a conversation, and of the images attached in it. */
export async function deleteConversation(id: string): Promise<void> {
  await db.chatConversation.delete(id)
  await deleteChatImages([id])
}

/** The conversations that have a message, newest first: every one that is kept. */
export async function listConversations(): Promise<ChatConversationSummary[]> {
  const records = await db.chatConversation.orderBy("updatedAt").reverse().toArray()
  return records
    .filter((record) => record.messages.length > 0)
    .map(({ id, title, updatedAt, waitingSince }) => ({
      id,
      title,
      updatedAt,
      waiting: waitingSince !== undefined,
    }))
}

/** How many conversations have calls that wait for the user. */
export async function countWaitingConversations(): Promise<number> {
  return await db.chatConversation.where("waitingSince").above(0).count()
}

export async function pruneConversations(): Promise<void> {
  const stale = await db.chatConversation
    .orderBy("updatedAt")
    .reverse()
    .offset(KEPT_CONVERSATIONS)
    .primaryKeys()
  if (stale.length === 0) return
  await db.chatConversation.bulkDelete(stale)
  await deleteChatImages(stale)
}
