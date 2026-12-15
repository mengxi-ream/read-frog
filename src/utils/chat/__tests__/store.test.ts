import type { ChatConversationRecord } from "../store"
import type { ChatTurnState } from "../types"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { countWaitingConversations, listConversations, writeConversation } from "../store"

const rows = vi.hoisted(() => new Map<string, Record<string, any>>())

// The table as IndexedDB keeps it: a row is in an index only while it has the field.
vi.mock("@/utils/db/dexie/db", () => ({
  db: {
    chatConversation: {
      put: async (row: { id: string }) => rows.set(row.id, structuredClone(row)),
      where: (index: string) => ({
        above: (value: number) => ({
          count: async () => [...rows.values()].filter((row) => row[index] > value).length,
        }),
      }),
      orderBy: () => ({
        reverse: () => ({
          limit: () => ({
            toArray: async () => [...rows.values()].sort((a, b) => b.updatedAt - a.updatedAt),
          }),
        }),
      }),
    },
  },
}))

function conversation(id: string, turn: ChatTurnState, updatedAt = 1): ChatConversationRecord {
  return {
    id,
    title: id,
    createdAt: 1,
    updatedAt,
    messages: [
      { id: `${id}-q`, role: "user", parts: [{ type: "text", text: "Delete it" }] },
      { id: `${id}-a`, role: "assistant", metadata: { turn }, parts: [] },
    ],
  }
}

beforeEach(() => rows.clear())

describe("the conversations that wait for the user", () => {
  it("are the ones whose last answer waits, as each was last written", async () => {
    await writeConversation(conversation("c1", { status: "waiting" }, 5))
    await writeConversation(conversation("c2", { status: "done" }, 6))
    await writeConversation(conversation("c3", { status: "waiting" }, 7))
    expect(await countWaitingConversations()).toBe(2)
    expect(rows.get("c1")!.waitingSince).toBe(5)
    expect(rows.get("c2")).not.toHaveProperty("waitingSince")

    // Answered: it waits no more.
    await writeConversation({
      ...conversation("c1", { status: "running" }, 8),
      waitingSince: 5,
    } as never)
    expect(await countWaitingConversations()).toBe(1)
    expect(rows.get("c1")).not.toHaveProperty("waitingSince")
  })

  it("are marked in the list of conversations", async () => {
    await writeConversation(conversation("c1", { status: "waiting" }, 5))
    await writeConversation(conversation("c2", { status: "done" }, 6))
    expect(await listConversations()).toEqual([
      { id: "c2", title: "c2", updatedAt: 6, waiting: false },
      { id: "c1", title: "c1", updatedAt: 5, waiting: true },
    ])
  })
})
