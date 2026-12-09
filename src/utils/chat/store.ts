import type { ChatConversationSummary } from "./types"
import type ChatConversation from "@/utils/db/dexie/tables/chat-conversation"
import { db } from "@/utils/db/dexie/db"

/** The most conversations kept; the oldest go when a new one is saved past it. */
const KEPT_CONVERSATIONS = 100

export type ChatConversationRecord = Pick<
  ChatConversation,
  | "id"
  | "title"
  | "createdAt"
  | "updatedAt"
  | "messages"
  | "context"
  | "tabId"
  | "tokenLimit"
  | "tokenScale"
  | "fingerprint"
  | "lastError"
>

export function createConversationRecord(id: string, now = Date.now()): ChatConversationRecord {
  return {
    id,
    title: "",
    createdAt: now,
    updatedAt: now,
    messages: [],
    context: [],
    tabId: null,
    tokenLimit: null,
    tokenScale: null,
    fingerprint: null,
    lastError: null,
  }
}

export async function readConversation(id: string): Promise<ChatConversationRecord | undefined> {
  return await db.chatConversation.get(id)
}

export async function writeConversation(record: ChatConversationRecord): Promise<void> {
  await db.chatConversation.put(record)
}

export async function deleteConversation(id: string): Promise<void> {
  await db.chatConversation.delete(id)
}

/** The conversations that have a message, newest first. */
export async function listConversations(limit = 50): Promise<ChatConversationSummary[]> {
  const records = await db.chatConversation.orderBy("updatedAt").reverse().limit(limit).toArray()
  return records
    .filter((record) => record.messages.length > 0)
    .map(({ id, title, updatedAt }) => ({ id, title, updatedAt }))
}

export async function pruneConversations(): Promise<void> {
  const stale = await db.chatConversation
    .orderBy("updatedAt")
    .reverse()
    .offset(KEPT_CONVERSATIONS)
    .primaryKeys()
  if (stale.length > 0) await db.chatConversation.bulkDelete(stale)
}
