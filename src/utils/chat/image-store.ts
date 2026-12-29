import type { ChatStepImage } from "./images"
import type { ChatUIMessage } from "./types"
import { bytesToBase64 } from "@/utils/base64"
import { db } from "@/utils/db/dexie/db"

/** An image as it is kept: the bytes the panel prepared. */
export interface ChatImageBytes {
  mediaType: string
  data: Uint8Array<ArrayBuffer>
}

/**
 * How long an image no message names is kept. The panel writes a message's
 * images just before it sends the message, and the conversation keeps the
 * message only once its turn starts: until then, no message names them.
 */
export const UNSENT_IMAGE_KEPT_MS = 24 * 60 * 60 * 1000

/** Keeps images attached in a conversation, over any kept before under the same ids. */
export async function saveChatImages(
  conversationId: string,
  images: readonly ({ id: string } & ChatImageBytes)[],
  now = Date.now(),
): Promise<void> {
  if (images.length === 0) return
  await db.chatImage.bulkPut(
    images.map((image) => ({
      id: image.id,
      conversationId,
      mediaType: image.mediaType,
      data: image.data,
      createdAt: now,
    })),
  )
}

/** The images kept under these ids. One that is not kept is not in the map. */
export async function readChatImages(ids: readonly string[]): Promise<Map<string, ChatImageBytes>> {
  const unique = [...new Set(ids)]
  const images = new Map<string, ChatImageBytes>()
  if (unique.length === 0) return images
  const records = await db.chatImage.bulkGet(unique)
  records.forEach((record, index) => {
    if (record) images.set(unique[index]!, { mediaType: record.mediaType, data: record.data })
  })
  return images
}

/** The images kept under these ids, as a step sends them. One that is not kept is not in the map. */
export async function readStepImages(ids: readonly string[]): Promise<Map<string, ChatStepImage>> {
  const images = new Map<string, ChatStepImage>()
  for (const [id, image] of await readChatImages(ids)) {
    images.set(id, { mediaType: image.mediaType, data: bytesToBase64(image.data) })
  }
  return images
}

/** The image of each `data-image` part in the messages, by id. */
export function imageIdsOf(messages: readonly ChatUIMessage[]): string[] {
  return messages.flatMap((message) =>
    message.parts.flatMap((part) => (part.type === "data-image" ? [part.data.id] : [])),
  )
}

/** Lets go of the images attached in these conversations. */
export async function deleteChatImages(conversationIds: readonly string[]): Promise<void> {
  if (conversationIds.length === 0) return
  await db.chatImage
    .where("conversationId")
    .anyOf([...conversationIds])
    .delete()
}

/**
 * Lets go of the images no message names, once they have been kept
 * `UNSENT_IMAGE_KEPT_MS`: those of a message that was never kept, or of a
 * conversation that is gone. Reads only the conversations such images were
 * attached in.
 */
export async function pruneChatImages(now = Date.now()): Promise<number> {
  const old = await db.chatImage
    .where("createdAt")
    .below(now - UNSENT_IMAGE_KEPT_MS)
    .primaryKeys()
  if (old.length === 0) return 0
  const oldIds = new Set(old)
  const conversationOf = new Map<string, string>()
  await db.chatImage.orderBy("conversationId").eachKey((conversationId, cursor) => {
    const id = cursor.primaryKey
    if (oldIds.has(id)) conversationOf.set(id, conversationId as string)
  })

  const named = new Map<string, Set<string>>()
  const namedIn = async (conversationId: string) => {
    let ids = named.get(conversationId)
    if (!ids) {
      const record = await db.chatConversation.get(conversationId)
      ids = new Set(record ? imageIdsOf(record.messages) : [])
      named.set(conversationId, ids)
    }
    return ids
  }

  const unnamed: string[] = []
  for (const [id, conversationId] of conversationOf) {
    if (!(await namedIn(conversationId)).has(id)) unnamed.push(id)
  }
  if (unnamed.length > 0) await db.chatImage.bulkDelete(unnamed)
  return unnamed.length
}
