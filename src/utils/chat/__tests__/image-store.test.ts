import type { ChatUIMessage } from "../types"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { base64ToBytes } from "@/utils/base64"
import {
  deleteChatImages,
  imageIdsOf,
  pruneChatImages,
  readChatImages,
  readStepImages,
  saveChatImages,
  UNSENT_IMAGE_KEPT_MS,
} from "../image-store"

interface Row {
  id: string
  conversationId: string
  mediaType: string
  data: Uint8Array<ArrayBuffer>
  createdAt: number
}

/** The two tables, as Dexie would keep them, with the few queries the store makes of them. */
const tables = vi.hoisted(() => ({
  images: new Map<string, Row>(),
  conversations: new Map<string, { id: string; messages: ChatUIMessage[] }>(),
}))

vi.mock("@/utils/db/dexie/db", () => {
  const rows = () => [...tables.images.values()]
  return {
    db: {
      chatImage: {
        bulkPut: async (put: Row[]) => {
          for (const row of put) tables.images.set(row.id, structuredClone(row))
        },
        bulkGet: async (ids: string[]) => ids.map((id) => tables.images.get(id)),
        bulkDelete: async (ids: string[]) => {
          for (const id of ids) tables.images.delete(id)
        },
        where: (_index: "conversationId" | "createdAt") => ({
          anyOf: (values: string[]) => ({
            delete: async () => {
              const gone = rows().filter((row) => values.includes(row.conversationId))
              for (const row of gone) tables.images.delete(row.id)
              return gone.length
            },
          }),
          below: (value: number) => ({
            primaryKeys: async () =>
              rows()
                .filter((row) => row.createdAt < value)
                .map((row) => row.id),
          }),
        }),
        orderBy: (_index: "conversationId") => ({
          eachKey: async (visit: (key: string, cursor: { primaryKey: string }) => void) => {
            const sorted = rows().sort((a, b) => a.conversationId.localeCompare(b.conversationId))
            for (const row of sorted) visit(row.conversationId, { primaryKey: row.id })
          },
        }),
      },
      chatConversation: {
        get: async (id: string) => tables.conversations.get(id),
      },
    },
  }
})

const bytes = (...values: number[]) => new Uint8Array(values)

function asking(id: string, imageIds: string[]): ChatUIMessage {
  return {
    id,
    role: "user",
    parts: [
      ...imageIds.map((imageId): ChatUIMessage["parts"][number] => ({
        type: "data-image",
        data: { id: imageId, mediaType: "image/webp", width: 10, height: 10, bytes: 3 },
      })),
      { type: "text", text: "What is this?" },
    ],
  }
}

beforeEach(() => {
  tables.images.clear()
  tables.conversations.clear()
})

describe("saveChatImages and readChatImages", () => {
  it("keeps each image under its id, and reads back only those that are kept", async () => {
    await saveChatImages(
      "c1",
      [
        { id: "a", mediaType: "image/webp", data: bytes(1, 2, 3) },
        { id: "b", mediaType: "image/jpeg", data: bytes(4) },
      ],
      1_000,
    )
    expect(tables.images.get("a")).toEqual({
      id: "a",
      conversationId: "c1",
      mediaType: "image/webp",
      data: bytes(1, 2, 3),
      createdAt: 1_000,
    })

    const read = await readChatImages(["a", "gone", "a", "b"])
    expect([...read.keys()]).toEqual(["a", "b"])
    expect(read.get("b")).toEqual({ mediaType: "image/jpeg", data: bytes(4) })
  })

  it("reads an image as a step sends it, in base64", async () => {
    await saveChatImages("c1", [{ id: "a", mediaType: "image/webp", data: bytes(1, 2, 3) }])
    const image = (await readStepImages(["a"])).get("a")!
    expect(image.mediaType).toBe("image/webp")
    expect(base64ToBytes(image.data)).toEqual(bytes(1, 2, 3))
  })
})

describe("imageIdsOf", () => {
  it("is the image each message names, in order", () => {
    const answer: ChatUIMessage = { id: "a1", role: "assistant", parts: [] }
    expect(imageIdsOf([asking("u1", ["a", "b"]), answer, asking("u2", ["c"])])).toEqual([
      "a",
      "b",
      "c",
    ])
  })
})

describe("deleteChatImages", () => {
  it("lets go of the images of those conversations only", async () => {
    await saveChatImages("c1", [{ id: "a", mediaType: "image/webp", data: bytes(1) }])
    await saveChatImages("c2", [{ id: "b", mediaType: "image/webp", data: bytes(2) }])
    await deleteChatImages(["c1"])
    expect([...tables.images.keys()]).toEqual(["b"])
  })
})

describe("pruneChatImages", () => {
  const now = 10 * UNSENT_IMAGE_KEPT_MS
  const old = now - UNSENT_IMAGE_KEPT_MS - 1

  it("lets go of an image no message names once it has been kept a day, and of no other", async () => {
    tables.conversations.set("c1", { id: "c1", messages: [asking("u1", ["named"])] })
    await saveChatImages(
      "c1",
      [
        { id: "named", mediaType: "image/webp", data: bytes(1) },
        // Attached to a draft that was never sent.
        { id: "unsent", mediaType: "image/webp", data: bytes(2) },
      ],
      old,
    )
    // In a conversation that is gone.
    await saveChatImages("gone", [{ id: "orphan", mediaType: "image/webp", data: bytes(3) }], old)
    // Attached a moment ago: its message may not be kept yet.
    await saveChatImages("c1", [{ id: "fresh", mediaType: "image/webp", data: bytes(4) }], now)

    expect(await pruneChatImages(now)).toBe(2)
    expect([...tables.images.keys()].sort()).toEqual(["fresh", "named"])
  })

  it("reads no conversation when no image is old enough", async () => {
    await saveChatImages("c1", [{ id: "fresh", mediaType: "image/webp", data: bytes(1) }], now)
    expect(await pruneChatImages(now)).toBe(0)
    expect(tables.images.size).toBe(1)
  })
})
