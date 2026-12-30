import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { MangaQueueBusyError, MangaUploadQueue } from "../upload-queue"

const RATE = { burst: 4, refillMs: 5_000 }
const FAR = Number.POSITIVE_INFINITY

/**
 * The order requests were let go in, and when, from the queue's start. The server takes each one's
 * tokens at once, as if it had it that moment; `hold` keeps them held, as they are on the way.
 */
function track(queue: MangaUploadQueue, start: number, { hold = false } = {}) {
  const went: { id: string; at: number }[] = []
  const failed: { id: string; error: unknown }[] = []
  const add = (id: string, cost: number, priority: number, deadline = FAR) =>
    queue.acquire(id, cost, priority, deadline).then(
      () => {
        went.push({ id, at: Date.now() - start })
        if (!hold) queue.take(cost)
      },
      (error: unknown) => failed.push({ id, error }),
    )
  return { went, failed, add }
}

beforeEach(() => {
  vi.useFakeTimers()
  vi.setSystemTime(Date.UTC(2026, 11, 21))
})

afterEach(() => {
  vi.useRealTimers()
})

describe("mangaUploadQueue", () => {
  it("lets a burst go at once, then one request each refill", async () => {
    const start = Date.now()
    const queue = new MangaUploadQueue(RATE)
    const { went, add } = track(queue, start)

    for (const id of ["a", "b", "c", "d", "e", "f"]) void add(id, 1, 2)
    await vi.advanceTimersByTimeAsync(0)
    expect(went.map((entry) => entry.id)).toEqual(["a", "b", "c", "d"])

    await vi.advanceTimersByTimeAsync(4_999)
    expect(went).toHaveLength(4)
    await vi.advanceTimersByTimeAsync(1)
    expect(went.at(-1)).toEqual({ id: "e", at: 5_000 })
    await vi.advanceTimersByTimeAsync(5_000)
    expect(went.at(-1)).toEqual({ id: "f", at: 10_000 })
  })

  // The page on screen is 0; pages ahead of the reader are 2 and up.
  it("lets the page nearest the reader go first, even when it asked last", async () => {
    const start = Date.now()
    const queue = new MangaUploadQueue(RATE)
    const { went, add } = track(queue, start)
    for (const id of ["w", "x", "y", "z"]) void add(id, 1, 0)
    await vi.advanceTimersByTimeAsync(0)

    void add("ahead-3", 1, 4)
    void add("ahead-1", 1, 2)
    void add("on-screen", 1, 0)
    await vi.advanceTimersByTimeAsync(15_000)

    expect(went.slice(4).map((entry) => entry.id)).toEqual(["on-screen", "ahead-1", "ahead-3"])
  })

  it("keeps the head of the line first when a cheaper request behind it could go now", async () => {
    const start = Date.now()
    const queue = new MangaUploadQueue(RATE)
    const { went, add } = track(queue, start)
    void add("first", 3, 0)
    await vi.advanceTimersByTimeAsync(0)

    // One token is left: the long strip needs all four, the page behind it only one.
    void add("strip", 4, 1)
    void add("page", 1, 2)
    await vi.advanceTimersByTimeAsync(0)
    expect(went.map((entry) => entry.id)).toEqual(["first"])

    await vi.advanceTimersByTimeAsync(15_000)
    expect(went.map((entry) => entry.id)).toEqual(["first", "strip"])
    await vi.advanceTimersByTimeAsync(5_000)
    expect(went.map((entry) => entry.id)).toEqual(["first", "strip", "page"])
  })

  // Its picture is being fetched, and those of the pages ahead came first.
  it("keeps the tokens of a page that is still to come from those behind it", async () => {
    const start = Date.now()
    const queue = new MangaUploadQueue(RATE)
    const { went, add } = track(queue, start)
    queue.expect("on-screen", 1, 0)
    for (const [index, id] of ["a", "b", "c", "d"].entries()) void add(id, 1, 2 + index)
    await vi.advanceTimersByTimeAsync(300)
    expect(went.map((entry) => entry.id)).toEqual(["a", "b", "c"])
    expect(queue.isWaiting("on-screen")).toBe(false)
    expect(queue.startsAt("d")).toBe(start + 5_000)

    void add("on-screen", 1, 0)
    await vi.advanceTimersByTimeAsync(0)
    expect(went.at(-1)).toEqual({ id: "on-screen", at: 300 })
    await vi.advanceTimersByTimeAsync(4_700)
    expect(went.at(-1)).toEqual({ id: "d", at: 5_000 })
  })

  it("lets those behind have the tokens of a page that comes to nothing, or falls behind", async () => {
    const queue = new MangaUploadQueue(RATE)
    const { went, add } = track(queue, Date.now())
    queue.expect("strip", 4, 0)
    void add("a", 4, 2)
    await vi.advanceTimersByTimeAsync(9_000)
    expect(went).toEqual([])
    // Its picture can't be had.
    expect(queue.cancel("strip", new Error("404"))).toBe(true)
    await vi.advanceTimersByTimeAsync(0)
    expect(went.map((entry) => entry.id)).toEqual(["a"])

    await vi.advanceTimersByTimeAsync(20_000)
    queue.expect("passed", 4, 0)
    void add("b", 4, 2)
    await vi.advanceTimersByTimeAsync(0)
    expect(went).toHaveLength(1)
    queue.setPriority("passed", 3)
    await vi.advanceTimersByTimeAsync(0)
    expect(went.map((entry) => entry.id)).toEqual(["a", "b"])
  })

  // The server of its picture may have fallen silent.
  it("keeps them for ten seconds at most", async () => {
    const queue = new MangaUploadQueue(RATE)
    const { went, add } = track(queue, Date.now())
    queue.expect("strip", 4, 0)
    void add("ahead", 1, 2)
    await vi.advanceTimersByTimeAsync(10_000)
    expect(went).toEqual([{ id: "ahead", at: 10_000 }])
  })

  // In another tab, say, or beside a long strip, which takes them all.
  it.each([0, 1])(
    "keeps none from a page on screen that can go, of priority %i",
    async (priority) => {
      const queue = new MangaUploadQueue(RATE)
      const { went, add } = track(queue, Date.now())
      queue.expect("strip", 4, 0)
      void add("ahead", 1, 2)
      void add("on-screen", 1, priority)
      await vi.advanceTimersByTimeAsync(0)
      expect(went).toEqual([{ id: "on-screen", at: 0 }])
    },
  )

  it("moves a waiting request up when its page comes on screen", async () => {
    const start = Date.now()
    const queue = new MangaUploadQueue(RATE)
    const { went, add } = track(queue, start)
    for (const id of ["w", "x", "y", "z"]) void add(id, 1, 0)
    void add("later", 1, 3)
    void add("scrolled-to", 1, 4)
    await vi.advanceTimersByTimeAsync(0)

    queue.setPriority("scrolled-to", 0)
    await vi.advanceTimersByTimeAsync(5_000)
    expect(went.at(-1)?.id).toBe("scrolled-to")
  })

  // A probe holds its tokens: the server may answer from its cache, or not know the page.
  it("holds a probe's tokens until its answer says what the server did with them", async () => {
    const start = Date.now()
    const queue = new MangaUploadQueue(RATE)
    const { went, add } = track(queue, start, { hold: true })
    for (const id of ["a", "b", "c", "d", "e"]) void add(id, 1, 2)
    await vi.advanceTimersByTimeAsync(60_000)
    // The bucket is full, and every token in it held.
    expect(went).toHaveLength(4)

    // "a" came whole from the cache.
    queue.release(1)
    await vi.advanceTimersByTimeAsync(0)
    expect(went.at(-1)).toEqual({ id: "e", at: 60_000 })
  })

  // The probes didn't know their pages: the server takes their tokens when the uploads come.
  it("counts an upload's tokens from when it goes, not from the probe before it", async () => {
    const start = Date.now()
    const queue = new MangaUploadQueue(RATE)
    const { went, add } = track(queue, start, { hold: true })
    for (const id of ["a", "b", "c", "d", "e"]) void add(id, 1, 2)
    await vi.advanceTimersByTimeAsync(800)
    for (let upload = 0; upload < 4; upload++) queue.take(1)

    expect(queue.startsAt("e")).toBe(start + 5_800)
    await vi.advanceTimersByTimeAsync(4_999)
    expect(went).toHaveLength(4)
    await vi.advanceTimersByTimeAsync(1)
    expect(went.at(-1)).toEqual({ id: "e", at: 5_800 })
  })

  it("lets the next request go at once when the server took no tokens", async () => {
    const start = Date.now()
    const queue = new MangaUploadQueue(RATE)
    const { went, add } = track(queue, start)
    for (const id of ["a", "b", "c", "d", "e"]) void add(id, 1, 2)
    await vi.advanceTimersByTimeAsync(0)
    expect(went).toHaveLength(4)

    // "a" was uploaded, and came whole from the cache.
    queue.giveBack(1)
    await vi.advanceTimersByTimeAsync(0)
    expect(went.at(-1)).toEqual({ id: "e", at: 0 })
  })

  it("never holds more tokens than the burst, however many come back", async () => {
    const start = Date.now()
    const queue = new MangaUploadQueue(RATE)
    const { went, add } = track(queue, start)
    queue.giveBack(4)
    for (const id of ["a", "b", "c", "d", "e"]) void add(id, 1, 2)
    await vi.advanceTimersByTimeAsync(0)
    expect(went).toHaveLength(4)
  })

  // The server keeps its own count: another device spent tokens, or the GPU is busy.
  it("waits as long as the server says after it refused a request", async () => {
    const start = Date.now()
    const queue = new MangaUploadQueue(RATE)
    const { went, add } = track(queue, start)
    void add("a", 1, 0)
    await vi.advanceTimersByTimeAsync(0)

    queue.rateLimited(1, 12_000, true)
    void add("a-again", 1, 0)
    await vi.advanceTimersByTimeAsync(11_999)
    expect(went.map((entry) => entry.id)).toEqual(["a"])
    await vi.advanceTimersByTimeAsync(1)
    expect(went.at(-1)).toEqual({ id: "a-again", at: 12_000 })
  })

  // Its own tokens, which the server didn't take, are enough for the one behind it.
  it.each([
    ["an upload", false],
    ["a probe", true],
  ])(
    "keeps the others waiting until %s the server refused is back in the line",
    async (_, hold) => {
      const queue = new MangaUploadQueue(RATE)
      const { went, add } = track(queue, Date.now(), { hold })
      void add("strip", 4, 0)
      void add("behind", 1, 2)
      await vi.advanceTimersByTimeAsync(0)

      // The server is busy: 2 s, whatever the page counts.
      queue.rateLimited(4, 2_000, !hold)
      void add("strip-again", 4, 0)
      await vi.advanceTimersByTimeAsync(1_999)
      expect(went.map((entry) => entry.id)).toEqual(["strip"])
      await vi.advanceTimersByTimeAsync(1)
      expect(went.map((entry) => entry.id)).toEqual(["strip", "strip-again"])
    },
  )

  it("tells a waiting page when it will go, and keeps to it", async () => {
    const start = Date.now()
    const queue = new MangaUploadQueue(RATE)
    const { went, add } = track(queue, start)
    for (const id of ["a", "b", "c", "d", "e", "f"]) void add(id, 1, 2)
    await vi.advanceTimersByTimeAsync(0)

    expect(queue.startsAt("e")).toBe(start + 5_000)
    expect(queue.startsAt("f")).toBe(start + 10_000)
    expect(queue.startsAt("a")).toBeNull()
    await vi.advanceTimersByTimeAsync(10_000)
    expect(went.slice(4)).toEqual([
      { id: "e", at: 5_000 },
      { id: "f", at: 10_000 },
    ])
  })

  it("gives up on a request that waited past its deadline", async () => {
    const start = Date.now()
    const queue = new MangaUploadQueue(RATE)
    const { went, failed, add } = track(queue, start)
    for (const id of ["a", "b", "c", "d"]) void add(id, 1, 0)
    void add("late", 1, 0, start + 3_000)
    await vi.advanceTimersByTimeAsync(3_000)

    expect(went).toHaveLength(4)
    expect(failed).toHaveLength(1)
    expect(failed[0]!.id).toBe("late")
    expect(failed[0]!.error).toBeInstanceOf(MangaQueueBusyError)
  })

  it("takes a cancelled request out of the line, so the one behind it goes in its place", async () => {
    const start = Date.now()
    const queue = new MangaUploadQueue(RATE)
    const { went, failed, add } = track(queue, start)
    for (const id of ["a", "b", "c", "d", "gone", "next"]) void add(id, 1, 2)
    await vi.advanceTimersByTimeAsync(0)

    const reason = new DOMException("Cancelled", "AbortError")
    expect(queue.cancel("gone", reason)).toBe(true)
    expect(queue.cancel("gone", reason)).toBe(false)
    await vi.advanceTimersByTimeAsync(5_000)

    expect(failed).toEqual([{ id: "gone", error: reason }])
    expect(went.at(-1)).toEqual({ id: "next", at: 5_000 })
  })

  it("follows a smaller burst the server sends", async () => {
    const start = Date.now()
    const queue = new MangaUploadQueue(RATE)
    const { went, add } = track(queue, start)
    queue.setRate({ burst: 2, refillMs: 5_000 })
    for (const id of ["a", "b", "c"]) void add(id, 1, 2)
    await vi.advanceTimersByTimeAsync(0)
    expect(went.map((entry) => entry.id)).toEqual(["a", "b"])

    // A long strip costs at most the whole bucket.
    expect(queue.costOf(9)).toBe(2)
    expect(queue.costOf(1)).toBe(1)
  })
})
