// @vitest-environment jsdom
import { QueryClient } from "@tanstack/react-query"
import { afterEach, describe, expect, it, vi } from "vitest"
import { toastManager } from "@/components/ui/base-ui/toast"
import { queryClient } from "@/utils/tanstack-query"
import { createLayoutQueries, notebaseFindQuery, vocabProfilesQuery } from "../queries"

const find = (notebaseId: string, values: string[] = ["cite"]) => ({ notebaseId, values })

describe("what a page's cards ask of the account, and which notes it knows are saved", () => {
  afterEach(() => {
    vi.useRealTimers()
    vi.restoreAllMocks()
    queryClient.clear()
  })

  it("keeps an answer for the account it was asked for, and asks again for another's", async () => {
    const { client } = createLayoutQueries(new QueryClient())
    const load = vi.fn<() => Promise<string>>(async () => "found")
    const ask = (userId: string) =>
      client.query({ ...notebaseFindQuery(userId, find("n1")), queryFn: load })

    await ask("reader")
    await ask("reader")
    expect(load).toHaveBeenCalledTimes(1)

    await ask("another")
    expect(load).toHaveBeenCalledTimes(2)
  })

  it("keeps what a Notebase was asked for five minutes, and the levels for one", async () => {
    vi.useFakeTimers()
    const { client } = createLayoutQueries(new QueryClient())
    const load = vi.fn<() => Promise<string>>(async () => "found")
    const found = () => client.query({ ...notebaseFindQuery("reader", find("n1")), queryFn: load })
    const levels = () => client.query({ ...vocabProfilesQuery("reader"), queryFn: load })

    await found()
    await levels()
    await vi.advanceTimersByTimeAsync(59_000)
    await found()
    await levels()
    expect(load).toHaveBeenCalledTimes(2)

    await vi.advanceTimersByTimeAsync(2000)
    await found()
    expect(load).toHaveBeenCalledTimes(2)
    await levels()
    expect(load).toHaveBeenCalledTimes(3)

    await vi.advanceTimersByTimeAsync(4 * 60_000)
    await found()
    expect(load).toHaveBeenCalledTimes(4)
  })

  it("lets an answer go once it is kept no longer, so the page's cache does not grow", async () => {
    vi.useFakeTimers()
    const { client } = createLayoutQueries(new QueryClient())
    for (const word of ["cite", "postpone", "hastily"]) {
      await client.query({
        ...notebaseFindQuery("reader", find("n1", [word])),
        queryFn: async () => [],
      })
    }
    expect(client.getQueryCache().getAll()).toHaveLength(3)

    await vi.advanceTimersByTimeAsync(5 * 60_000 + 1)
    expect(client.getQueryCache().getAll()).toHaveLength(0)
  })

  it("does not keep an answer that failed, and tells the page's toasts nothing of it", async () => {
    const toast = vi.spyOn(toastManager, "add")
    const load = vi
      .fn<() => Promise<string>>()
      .mockRejectedValueOnce(new Error("offline"))
      .mockResolvedValueOnce("found")
    const ask = () =>
      queryClient.query({ ...notebaseFindQuery("reader", find("n1")), queryFn: load })

    await expect(ask()).rejects.toThrow("offline")
    await expect(ask()).resolves.toBe("found")
    expect(load).toHaveBeenCalledTimes(2)
    expect(toast).not.toHaveBeenCalled()
  })

  it("asks again for what was asked of a Notebase a note went into, and for nothing else", async () => {
    const queries = createLayoutQueries(new QueryClient())
    const load = vi.fn<() => Promise<string>>(async () => "found")
    const ask = (userId: string, notebaseId: string) =>
      queries.client.query({ ...notebaseFindQuery(userId, find(notebaseId)), queryFn: load })

    await ask("reader", "n1")
    await ask("another", "n1")
    await ask("reader", "n2")
    queries.noteSaved("n1")
    await ask("reader", "n1")
    await ask("another", "n1")
    await ask("reader", "n2")

    expect(load).toHaveBeenCalledTimes(5)
  })

  // Marked stale only, an answer asked for before the save and still on its
  // way would be kept as new when it comes, and be what the card gets next.
  it("does not give the next ask an answer that was asked for before the save", async () => {
    const queries = createLayoutQueries(new QueryClient())
    let answerEarly!: (value: string) => void
    const load = vi
      .fn<() => Promise<string>>()
      .mockReturnValueOnce(new Promise((resolve) => (answerEarly = resolve)))
      .mockResolvedValue("after the save")
    const ask = () =>
      queries.client.query({ ...notebaseFindQuery("reader", find("n1")), queryFn: load })

    const early = ask()
    early.catch(() => {})
    await Promise.resolve()
    queries.noteSaved("n1")
    const late = ask()
    answerEarly("before the save")

    await expect(late).resolves.toBe("after the save")
    await expect(ask()).resolves.toBe("after the save")
    expect(load).toHaveBeenCalledTimes(2)
  })

  it("asks for the levels again once told they changed", async () => {
    const queries = createLayoutQueries(new QueryClient())
    const load = vi.fn<() => Promise<string>>(async () => "levels")
    const ask = () => queries.client.query({ ...vocabProfilesQuery("reader"), queryFn: load })

    await ask()
    queries.levelsChanged()
    await ask()
    expect(load).toHaveBeenCalledTimes(2)
  })

  it("knows the notes a save gave ids to, the latest thousand of them", () => {
    const queries = createLayoutQueries(new QueryClient())
    expect(queries.isSaved("note-0")).toBe(false)

    queries.noteSaved("n1", ["note-0", "note-1"])
    expect(queries.isSaved("note-0")).toBe(true)
    expect(queries.isSaved("note-1")).toBe(true)

    queries.noteSaved(
      "n1",
      Array.from({ length: 999 }, (_, index) => `later-${index}`),
    )
    expect(queries.isSaved("note-0")).toBe(false)
    expect(queries.isSaved("note-1")).toBe(true)
    expect(queries.isSaved("later-998")).toBe(true)
  })
})
