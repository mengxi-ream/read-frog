import { describe, expect, it, vi } from "vitest"
import { createMergeQueue } from "../merge-queue"

function deferredRun() {
  const batches: Array<{ key: string; items: string[]; finish: (fail?: boolean) => void }> = []
  const run = vi.fn<(key: string, items: string[]) => Promise<string[]>>(
    (key, items) =>
      new Promise((resolve, reject) => {
        batches.push({
          key,
          items,
          finish: (fail) =>
            fail ? reject(new Error("offline")) : resolve(items.map((item) => item.toUpperCase())),
        })
      }),
  )
  return { run, batches }
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 0))

describe("createMergeQueue", () => {
  it("runs what is pushed while a batch runs together in the next", async () => {
    const { run, batches } = deferredRun()
    const queue = createMergeQueue({ run })

    const first = queue.push("n1", "a")
    await settle()
    const later = [queue.push("n1", "b"), queue.push("n1", "c")]
    await settle()
    expect(batches.map((batch) => batch.items)).toEqual([["a"]])

    batches[0]!.finish()
    await expect(first).resolves.toBe("A")
    await settle()
    expect(batches.map((batch) => batch.items)).toEqual([["a"], ["b", "c"]])
    batches[1]!.finish()
    await expect(Promise.all(later)).resolves.toEqual(["B", "C"])
  })

  it("takes everything pushed in one turn as one batch", async () => {
    const { run, batches } = deferredRun()
    const queue = createMergeQueue({ run })
    const all = Promise.all(["a", "b", "c"].map((item) => queue.push("n1", item)))
    await settle()
    expect(batches.map((batch) => batch.items)).toEqual([["a", "b", "c"]])
    batches[0]!.finish()
    await expect(all).resolves.toEqual(["A", "B", "C"])
  })

  it("keeps each key's batches apart, and runs them side by side", async () => {
    const { run, batches } = deferredRun()
    const queue = createMergeQueue({ run })
    void queue.push("n1", "a")
    void queue.push("n2", "b")
    await settle()
    expect(batches.map((batch) => [batch.key, batch.items])).toEqual([
      ["n1", ["a"]],
      ["n2", ["b"]],
    ])
  })

  it("splits a batch at its most items", async () => {
    const { run, batches } = deferredRun()
    const queue = createMergeQueue({ run, max: 2 })
    const all = Promise.all(["a", "b", "c"].map((item) => queue.push("n1", item)))
    await settle()
    batches[0]!.finish()
    await settle()
    expect(batches.map((batch) => batch.items)).toEqual([["a", "b"], ["c"]])
    batches[1]!.finish()
    await expect(all).resolves.toEqual(["A", "B", "C"])
  })

  it("rejects a failed batch's items only, and carries on with the next", async () => {
    const { run, batches } = deferredRun()
    const queue = createMergeQueue({ run })
    const first = queue.push("n1", "a")
    await settle()
    const second = queue.push("n1", "b")
    batches[0]!.finish(true)
    await expect(first).rejects.toThrow("offline")
    await settle()
    batches[1]!.finish()
    await expect(second).resolves.toBe("B")

    // The key starts afresh once it has nothing left.
    const third = queue.push("n1", "c")
    await settle()
    batches[2]!.finish()
    await expect(third).resolves.toBe("C")
  })

  it("rejects an item its batch gave no result for", async () => {
    const queue = createMergeQueue({ run: async (_key, items: string[]) => items.slice(1) })
    const results = await Promise.allSettled([queue.push("n1", "a"), queue.push("n1", "b")])
    expect(results.map((result) => result.status)).toEqual(["fulfilled", "rejected"])
  })
})
