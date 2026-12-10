import type { VocabEvent, VocabJudgeInput, VocabLang, VocabSeen } from "@read-frog/api-contract"
import type { Browser } from "#imports"
import type { DifficultWordSeen } from "@/utils/difficult-words/types"
import { ORPCError } from "@orpc/client"
import {
  VOCAB_JUDGE_MAX_EVENTS,
  VOCAB_JUDGE_MAX_LANGS,
  VOCAB_SEEN_MAX_WORDS,
} from "@read-frog/api-contract"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { fakeBrowser } from "wxt/testing/fake-browser"
import { browser, storage } from "#imports"
import { env } from "@/env"

const statusMock = vi.fn<(...args: any[]) => any>()
const judgeMock = vi.fn<(...args: any[]) => any>()
const sendMessageMock = vi.fn<(...args: any[]) => Promise<unknown>>(() => Promise.resolve())
type Handler = (message: { data?: unknown; sender?: unknown }) => Promise<unknown>
const handlers = new Map<string, Handler>()

vi.mock("@/utils/orpc/background-client", () => ({
  backgroundOrpcClient: {
    featureAccess: { status: (...args: any[]) => statusMock(...args) },
    vocab: { judge: (...args: any[]) => judgeMock(...args) },
  },
}))

vi.mock("@/utils/message", () => ({
  onMessage: (key: string, handler: Handler) => {
    handlers.set(key, handler)
  },
  sendMessage: (...args: any[]) => sendMessageMock(...args),
}))

const {
  DifficultWordsOutbox,
  ThresholdVersions,
  clearDifficultWordsAccessCache,
  noteDifficultWordsAccount,
  resetDifficultWordsAccount,
  setupDifficultWordsHandlers,
  toDifficultWordsFailure,
} = await import("../difficult-words")

const OUTBOX_KEY = "local:difficultWordsOutbox"
const ACCOUNT_KEY = "local:difficultWordsAccount"
const SEEN_TODAY_KEY = "session:difficultWordsSeenToday"
const ACCESS_TTL_MS = 60 * 60_000

/** Stands in for extension storage, cloning as it does. */
const store = new Map<string, unknown>()

let nextEvent = 0
function event(word = "ubiquitous", lang: VocabLang = "en"): VocabEvent {
  nextEvent += 1
  return {
    id: `0190f5c6-2d0c-7000-8000-${String(nextEvent).padStart(12, "0")}`,
    lang,
    kind: "known",
    word,
    at: "2026-11-03T00:00:00.000Z",
  }
}

/** Marked words seen in `lang`, marked under version 1, as the server is sent them. */
function seenIn(lang: VocabLang, ...words: string[]): VocabSeen {
  return { lang, v: 1, words }
}

/** Marked words a page saw in `lang`, each its own lemma, marked under version `v`. */
function saw(lang: VocabLang, words: string[], v = 1): DifficultWordSeen[] {
  return words.map((word) => ({ lang, v, word, lemma: word.toLowerCase() }))
}

/** A record of a marked word, marked under version `hl`. */
function markedEvent(kind: "known" | "open", word: string, hl: number): VocabEvent {
  const { id, lang, at } = event(word)
  return { id, lang, kind, word, hl, lemma: word.toLowerCase(), at }
}

function undoOf(record: VocabEvent): VocabEvent {
  nextEvent += 1
  return {
    id: `0190f5c6-2d0c-7000-8000-${String(nextEvent).padStart(12, "0")}`,
    lang: record.lang,
    kind: "undo",
    target: record.id,
    at: "2026-11-03T00:00:01.000Z",
  }
}

type Send = (input: VocabJudgeInput) => Promise<{ acked: string[] }>

function ackAll(input: VocabJudgeInput) {
  return Promise.resolve({ acked: (input.events ?? []).map((entry) => entry.id) })
}

function ask(type: string, data?: unknown, sender?: unknown) {
  const handler = handlers.get(type)
  if (!handler) throw new Error(`${type} handler was never registered`)
  return handler({ data, sender })
}

beforeEach(() => {
  vi.clearAllMocks()
  store.clear()
  storage.getItem = async (key: string) => (store.has(key) ? structuredClone(store.get(key)) : null)
  storage.setItem = async (key: string, value: unknown) => {
    store.set(key, structuredClone(value))
  }
  storage.removeItem = async (key: string) => {
    store.delete(key)
  }
})

afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
})

describe("toDifficultWordsFailure", () => {
  it("reads what the page acts on from the error", () => {
    const resetAt = "2026-11-04T00:00:00.000Z"

    expect(toDifficultWordsFailure(new TypeError("Failed to fetch"))).toEqual({ kind: "offline" })
    expect(toDifficultWordsFailure(new ORPCError("UNAUTHORIZED"))).toEqual({ kind: "signedOut" })
    expect(
      toDifficultWordsFailure(new ORPCError("VOCAB_BETA_RESTRICTED", { status: 403 })),
    ).toEqual({
      kind: "restricted",
    })
    expect(
      toDifficultWordsFailure(
        new ORPCError("VOCAB_DAILY_LIMIT_REACHED", { status: 429, data: { limit: 50, resetAt } }),
      ),
    ).toEqual({ kind: "dailyLimit", resetAt })
    expect(toDifficultWordsFailure(new ORPCError("VOCAB_RATE_LIMITED", { status: 429 }))).toEqual({
      kind: "rateLimited",
      resetAt: null,
    })
    expect(toDifficultWordsFailure(new ORPCError("SOMETHING", { status: 401 }))).toEqual({
      kind: "signedOut",
    })
    expect(toDifficultWordsFailure(new ORPCError("INTERNAL_SERVER_ERROR"))).toEqual({
      kind: "offline",
    })
    expect(toDifficultWordsFailure(new ORPCError("BAD_REQUEST"))).toEqual({ kind: "error" })
  })
})

describe("DifficultWordsOutbox", () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })

  it("sends a record a moment after it is made, once, and forgets it when stored", async () => {
    const send = vi.fn<Send>(ackAll)
    const outbox = new DifficultWordsOutbox(send)
    const record = event()

    await outbox.add([record, record])
    await outbox.add([record])
    expect(store.get(OUTBOX_KEY)).toEqual([record])
    await vi.advanceTimersByTimeAsync(299)
    expect(send).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(1)

    expect(send).toHaveBeenCalledWith({ events: [record] })
    expect(store.get(OUTBOX_KEY)).toEqual([])
  })

  it("sends the records left from before it started", async () => {
    const saved = [event()]
    store.set(OUTBOX_KEY, saved)
    const send = vi.fn<Send>(ackAll)

    new DifficultWordsOutbox(send).start()
    await vi.advanceTimersByTimeAsync(300)

    expect(send).toHaveBeenCalledWith({ events: saved })
    expect(store.get(OUTBOX_KEY)).toEqual([])
  })

  it("drops an undo and its record together while no request has carried the record", async () => {
    const send = vi.fn<Send>(ackAll)
    const outbox = new DifficultWordsOutbox(send)
    const record = event()
    await outbox.add([record])

    await outbox.add([undoOf(record)])
    await vi.advanceTimersByTimeAsync(300)

    expect(send).not.toHaveBeenCalled()
    expect(store.get(OUTBOX_KEY)).toEqual([])
  })

  it("holds an undo while its record is on its way, and sends it once the record is stored", async () => {
    const send = vi.fn<Send>(ackAll)
    const outbox = new DifficultWordsOutbox(send)
    const record = event()
    await outbox.add([record])
    // A page's request carries it.
    const carried = await outbox.take()
    const undo = undoOf(record)

    await outbox.add([undo])
    await vi.advanceTimersByTimeAsync(300)
    expect(send).not.toHaveBeenCalled()

    outbox.settle(carried, { acked: [record.id] })
    await vi.advanceTimersByTimeAsync(0)

    expect(send).toHaveBeenCalledTimes(1)
    expect(send).toHaveBeenCalledWith({ events: [undo] })
    expect(store.get(OUTBOX_KEY)).toEqual([])
  })

  it("sends an undo after its record when the request that carried the record failed", async () => {
    const send = vi.fn<Send>(ackAll)
    const outbox = new DifficultWordsOutbox(send)
    const record = event()
    await outbox.add([record])
    // It may have been stored all the same.
    outbox.settle(await outbox.take(), { failure: { kind: "offline" } })
    const undo = undoOf(record)

    await outbox.add([undo])
    await vi.advanceTimersByTimeAsync(300)

    expect(send).toHaveBeenCalledWith({ events: [record, undo] })
  })

  it("takes back with an undo a record left from before, which may have gone out", async () => {
    const record = event()
    store.set(OUTBOX_KEY, [record])
    const send = vi.fn<Send>(ackAll)
    const outbox = new DifficultWordsOutbox(send)
    const undo = undoOf(record)

    await outbox.add([undo])
    await vi.advanceTimersByTimeAsync(300)

    expect(send).toHaveBeenCalledWith({ events: [record, undo] })
  })

  it("hands out at most a request's worth of records, none twice", async () => {
    const outbox = new DifficultWordsOutbox(vi.fn<Send>(ackAll))
    const records = Array.from({ length: VOCAB_JUDGE_MAX_EVENTS + 5 }, () => event())
    await outbox.add(records)

    expect(await outbox.take()).toEqual(records.slice(0, VOCAB_JUDGE_MAX_EVENTS))
    expect(await outbox.take()).toEqual(records.slice(VOCAB_JUDGE_MAX_EVENTS))
    expect(await outbox.take()).toEqual([])
  })

  it("sends the rest straight after a full request", async () => {
    const send = vi.fn<Send>(ackAll)
    const outbox = new DifficultWordsOutbox(send)
    const records = Array.from({ length: VOCAB_JUDGE_MAX_EVENTS + 5 }, () => event())
    await outbox.add(records)

    await vi.advanceTimersByTimeAsync(301)

    expect(send).toHaveBeenCalledTimes(2)
    expect(send.mock.calls[1]![0].events).toEqual(records.slice(VOCAB_JUDGE_MAX_EVENTS))
    expect(store.get(OUTBOX_KEY)).toEqual([])
  })

  it("tries again a few times after a failure, waiting longer each time, then waits for a page's request", async () => {
    const send = vi.fn<Send>(async () => {
      throw new TypeError("Failed to fetch")
    })
    const outbox = new DifficultWordsOutbox(send)
    await outbox.add([event()])

    await vi.advanceTimersByTimeAsync(300)
    expect(send).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(2_000)
    expect(send).toHaveBeenCalledTimes(2)
    await vi.advanceTimersByTimeAsync(10_000)
    expect(send).toHaveBeenCalledTimes(3)
    await vi.advanceTimersByTimeAsync(60_000)
    expect(send).toHaveBeenCalledTimes(4)
    await vi.advanceTimersByTimeAsync(10 * 60_000)

    expect(send).toHaveBeenCalledTimes(4)
    expect(store.get(OUTBOX_KEY)).toHaveLength(1)
  })

  it("does not send again straight away a record the server did not take", async () => {
    const send = vi.fn<Send>(async () => ({ acked: [] }))
    const outbox = new DifficultWordsOutbox(send)
    await outbox.add([event()])

    await vi.advanceTimersByTimeAsync(300)
    await vi.advanceTimersByTimeAsync(1_000)
    expect(send).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(1_000)
    expect(send).toHaveBeenCalledTimes(2)
  })

  it("drops what the server will never take", async () => {
    const send = vi.fn<Send>(async () => {
      throw new ORPCError("UNAUTHORIZED")
    })
    const outbox = new DifficultWordsOutbox(send)
    await outbox.add([event()])

    await vi.advanceTimersByTimeAsync(300)
    await vi.advanceTimersByTimeAsync(60_000)

    expect(send).toHaveBeenCalledTimes(1)
    expect(store.get(OUTBOX_KEY)).toEqual([])
  })

  describe("the words seen", () => {
    it("go with the next records, once", async () => {
      const send = vi.fn<Send>(ackAll)
      const outbox = new DifficultWordsOutbox(send)
      const record = event()

      await outbox.addSeen([...saw("en", ["ubiquitous"]), ...saw("en", ["mat", "ubiquitous"])])
      await outbox.add([record])
      await vi.advanceTimersByTimeAsync(300)

      expect(send).toHaveBeenCalledTimes(1)
      expect(send).toHaveBeenCalledWith({
        events: [record],
        seen: [seenIn("en", "ubiquitous", "mat")],
      })
      await vi.advanceTimersByTimeAsync(60_000)
      expect(send).toHaveBeenCalledTimes(1)
    })

    it("go on their own a few seconds after, by language and version", async () => {
      const send = vi.fn<Send>(ackAll)
      const outbox = new DifficultWordsOutbox(send)

      await outbox.addSeen([...saw("en", ["ubiquitous"]), ...saw("en", ["mat"], 2)])
      await vi.advanceTimersByTimeAsync(4_999)
      expect(send).not.toHaveBeenCalled()
      await vi.advanceTimersByTimeAsync(1)

      expect(send).toHaveBeenCalledWith({
        seen: [seenIn("en", "ubiquitous"), { lang: "en", v: 2, words: ["mat"] }],
      })
    })

    it("are not sent again when the request carrying them failed", async () => {
      const send = vi.fn<Send>(async () => {
        throw new TypeError("Failed to fetch")
      })
      const outbox = new DifficultWordsOutbox(send)
      const record = event()

      await outbox.addSeen(saw("en", ["ubiquitous"]))
      await outbox.add([record])
      await vi.advanceTimersByTimeAsync(300)
      expect(send).toHaveBeenLastCalledWith({
        events: [record],
        seen: [seenIn("en", "ubiquitous")],
      })

      // The record is tried again; the words seen are not.
      await vi.advanceTimersByTimeAsync(2_000)
      expect(send).toHaveBeenCalledTimes(2)
      expect(send).toHaveBeenLastCalledWith({ events: [record] })
    })

    it(`go ${VOCAB_SEEN_MAX_WORDS} a request at most, the rest straight after`, async () => {
      const send = vi.fn<Send>(ackAll)
      const outbox = new DifficultWordsOutbox(send)
      const words = Array.from({ length: VOCAB_SEEN_MAX_WORDS + 5 }, (_, index) => `word${index}`)

      await outbox.addSeen(saw("en", words))
      await vi.advanceTimersByTimeAsync(5_001)

      expect(send).toHaveBeenCalledTimes(2)
      expect(send.mock.calls[0]![0].seen).toEqual([
        seenIn("en", ...words.slice(0, VOCAB_SEEN_MAX_WORDS)),
      ])
      expect(send.mock.calls[1]![0].seen).toEqual([
        seenIn("en", ...words.slice(VOCAB_SEEN_MAX_WORDS)),
      ])
    })

    it(`share a request's ${VOCAB_JUDGE_MAX_LANGS} languages with the records, the others going next`, async () => {
      const send = vi.fn<Send>(ackAll)
      const outbox = new DifficultWordsOutbox(send)
      const records = [event("cat", "en"), event("chat", "fr"), event("Katze", "de")]

      await outbox.addSeen([
        ...saw("fr", ["omniprésent"]),
        ...saw("es", ["gato"]),
        ...saw("it", ["gatto"]),
      ])
      await outbox.add(records)
      await vi.advanceTimersByTimeAsync(301)

      expect(send).toHaveBeenCalledTimes(2)
      expect(send.mock.calls[0]![0]).toEqual({
        events: records,
        seen: [seenIn("fr", "omniprésent"), seenIn("es", "gato")],
      })
      expect(send.mock.calls[1]![0]).toEqual({ seen: [seenIn("it", "gatto")] })
    })

    it("count each lemma once a UTC day, whatever form, page or tab it was seen in", async () => {
      vi.setSystemTime(new Date("2026-11-29T23:59:00.000Z"))
      const send = vi.fn<Send>(ackAll)
      const outbox = new DifficultWordsOutbox(send)

      await outbox.addSeen([{ lang: "en", v: 1, word: "Mats", lemma: "mat" }])
      // Another page, or another tab: the same lemma in another form.
      await outbox.addSeen([
        { lang: "en", v: 2, word: "mat", lemma: "mat" },
        { lang: "fr", v: 1, word: "mat", lemma: "mat" },
      ])
      await vi.advanceTimersByTimeAsync(5_000)
      expect(send).toHaveBeenCalledTimes(1)
      expect(send).toHaveBeenLastCalledWith({
        seen: [seenIn("en", "Mats"), seenIn("fr", "mat")],
      })

      // A new UTC day counts it again.
      vi.setSystemTime(new Date("2026-11-30T00:00:01.000Z"))
      await outbox.addSeen([{ lang: "en", v: 2, word: "mat", lemma: "mat" }])
      await vi.advanceTimersByTimeAsync(5_000)
      expect(send).toHaveBeenCalledTimes(2)
      expect(send).toHaveBeenLastCalledWith({ seen: [{ lang: "en", v: 2, words: ["mat"] }] })
    })

    it("keep the lemmas seen today for a worker started again", async () => {
      vi.setSystemTime(new Date("2026-11-29T12:00:00.000Z"))
      const send = vi.fn<Send>(ackAll)
      await new DifficultWordsOutbox(send).addSeen(saw("en", ["mat"]))
      expect(store.get(SEEN_TODAY_KEY)).toEqual({
        day: "2026-11-29",
        versions: [["en\u0000mat", 1]],
      })
      await vi.advanceTimersByTimeAsync(5_000)

      const restarted = new DifficultWordsOutbox(send)
      await restarted.addSeen(saw("en", ["mat", "cat"]))
      await vi.advanceTimersByTimeAsync(5_000)
      expect(send).toHaveBeenLastCalledWith({ seen: [seenIn("en", "cat")] })
    })

    it("give a record of a word seen today the version it was seen under", async () => {
      vi.setSystemTime(new Date("2026-11-29T12:00:00.000Z"))
      const send = vi.fn<Send>(ackAll)
      const outbox = new DifficultWordsOutbox(send)
      await outbox.addSeen(saw("en", ["ubiquitous"], 3))

      // Marked again under a newer threshold, on this page or another.
      const known = markedEvent("known", "ubiquitous", 5)
      const unseen = markedEvent("open", "mat", 5)
      const lookup = event("cat")
      await outbox.add([known, unseen, lookup])
      await vi.advanceTimersByTimeAsync(300)

      expect(send.mock.calls[0]![0].events).toEqual([{ ...known, hl: 3 }, unseen, lookup])
    })

    it(`hands out records in ${VOCAB_JUDGE_MAX_LANGS} languages at most, the others still in order`, async () => {
      const outbox = new DifficultWordsOutbox(vi.fn<Send>(ackAll))
      const langs: VocabLang[] = ["en", "fr", "de", "es", "it"]
      const records = langs.map((lang) => event("word", lang))
      const later = event("other", "en")
      await outbox.add([...records, later])

      expect(await outbox.take()).toEqual([...records.slice(0, 4), later])
      expect(await outbox.take()).toEqual([records[4]])
    })
  })
})

describe("difficult words handlers", () => {
  const sessionCookie = {
    name: "__Secure-better-auth.session_token",
    value: "token-1",
  } as Browser.cookies.Cookie
  const getCookiesMock =
    vi.fn<(details: Browser.cookies.GetAllDetails) => Promise<Browser.cookies.Cookie[]>>()

  beforeEach(async () => {
    getCookiesMock.mockResolvedValue([sessionCookie])
    browser.cookies.getAll = getCookiesMock
    setupDifficultWordsHandlers()
    // It takes the session at startup as the one kept for.
    await vi.waitFor(() => {
      if (!store.has(ACCOUNT_KEY)) throw new Error("No session kept yet")
    })
    getCookiesMock.mockClear()
  })

  afterEach(() => {
    vi.unstubAllEnvs()
  })

  describe("getDifficultWordsAccess", () => {
    it("asks the server once, then answers from the cache until it ages out", async () => {
      const start = Date.now()
      const now = vi.spyOn(Date, "now").mockReturnValue(start)
      statusMock.mockResolvedValue({ allowed: true })

      await expect(ask("getDifficultWordsAccess")).resolves.toBe("allowed")
      statusMock.mockResolvedValue({ allowed: false })
      now.mockReturnValue(start + ACCESS_TTL_MS)
      await expect(ask("getDifficultWordsAccess")).resolves.toBe("allowed")
      expect(statusMock).toHaveBeenCalledTimes(1)

      now.mockReturnValue(start + ACCESS_TTL_MS + 1)
      await expect(ask("getDifficultWordsAccess")).resolves.toBe("denied")
      expect(statusMock).toHaveBeenCalledTimes(2)
      expect(statusMock).toHaveBeenCalledWith({ featureKey: "difficult_words" })
    })

    it("asks afresh when told to, and after the account may have changed", async () => {
      statusMock.mockResolvedValue({ allowed: true })
      await ask("getDifficultWordsAccess")

      await ask("getDifficultWordsAccess", { fresh: true })
      expect(statusMock).toHaveBeenCalledTimes(2)

      await clearDifficultWordsAccessCache()
      await ask("getDifficultWordsAccess")
      expect(statusMock).toHaveBeenCalledTimes(3)
    })

    it("tells a signed-out reader from a failed check, and keeps only the verdicts", async () => {
      statusMock.mockRejectedValueOnce(new ORPCError("UNAUTHORIZED"))
      await expect(ask("getDifficultWordsAccess")).resolves.toBe("signedOut")
      await expect(ask("getDifficultWordsAccess")).resolves.toBe("signedOut")
      expect(statusMock).toHaveBeenCalledTimes(1)

      await clearDifficultWordsAccessCache()
      statusMock.mockRejectedValueOnce(new TypeError("Failed to fetch"))
      await expect(ask("getDifficultWordsAccess")).resolves.toBe("unknown")
      statusMock.mockResolvedValueOnce({ allowed: true })
      await expect(ask("getDifficultWordsAccess")).resolves.toBe("allowed")
      expect(statusMock).toHaveBeenCalledTimes(3)
    })

    it("answers signed out without asking the server while the browser has no session cookie", async () => {
      getCookiesMock.mockResolvedValue([
        { name: "better-auth.session_data" } as Browser.cookies.Cookie,
      ])

      await expect(ask("getDifficultWordsAccess")).resolves.toBe("signedOut")
      await expect(ask("getDifficultWordsAccess", { fresh: true })).resolves.toBe("signedOut")
      expect(getCookiesMock).toHaveBeenCalledWith({ url: env.WXT_API_URL })
      expect(statusMock).not.toHaveBeenCalled()

      // Signing in sets the cookie, and the cookie listener clears the cache.
      getCookiesMock.mockResolvedValue([sessionCookie])
      await clearDifficultWordsAccessCache()
      statusMock.mockResolvedValue({ allowed: true })
      await expect(ask("getDifficultWordsAccess")).resolves.toBe("allowed")
      expect(statusMock).toHaveBeenCalledTimes(1)
    })

    // Staging and preview APIs name the cookie with their own prefix.
    it("asks the server for a session cookie of any prefix", async () => {
      getCookiesMock.mockResolvedValue([
        { name: "__Secure-readfrog-staging.session_token" } as Browser.cookies.Cookie,
      ])
      statusMock.mockResolvedValue({ allowed: true })

      await expect(ask("getDifficultWordsAccess")).resolves.toBe("allowed")
      expect(statusMock).toHaveBeenCalledTimes(1)
    })

    it("asks the server when the cookies can't be read", async () => {
      getCookiesMock.mockRejectedValue(new Error("First-Party Isolation is enabled"))
      statusMock.mockResolvedValue({ allowed: true })

      await expect(ask("getDifficultWordsAccess")).resolves.toBe("allowed")
      expect(statusMock).toHaveBeenCalledTimes(1)
    })

    // Reading the cookies of a site Safari hasn't been allowed on asks the user,
    // and without them the request goes out signed out anyway.
    it("in Safari, answers signed out without reading the cookies while the API's site isn't allowed", async () => {
      vi.stubEnv("BROWSER", "safari")
      browser.permissions.contains = vi.fn<() => Promise<boolean>>(async () => false)

      await expect(ask("getDifficultWordsAccess")).resolves.toBe("signedOut")
      expect(getCookiesMock).not.toHaveBeenCalled()
      expect(statusMock).not.toHaveBeenCalled()
    })

    it("in Safari, asks the server while the API's site is allowed and has a session cookie", async () => {
      vi.stubEnv("BROWSER", "safari")
      browser.permissions.contains = vi.fn<() => Promise<boolean>>(async () => true)
      // As Safari has them: the extension's own store first, which no tab uses,
      // and the session cookie in the store of the tabs.
      browser.cookies.getAllCookieStores = vi.fn<() => Promise<Browser.cookies.CookieStore[]>>(
        async () => [
          { id: "ephemeral-2", tabIds: [] },
          { id: "persistent-2", tabIds: [1] },
        ],
      )
      getCookiesMock.mockImplementation(async (details) =>
        details.storeId === "persistent-2" ? [sessionCookie] : [],
      )
      statusMock.mockResolvedValue({ allowed: true })

      await expect(ask("getDifficultWordsAccess")).resolves.toBe("allowed")
      expect(getCookiesMock).toHaveBeenCalledWith({ url: env.WXT_API_URL, storeId: "persistent-2" })
      expect(statusMock).toHaveBeenCalledTimes(1)
    })

    it("counts the feature as open once the server no longer gates it", async () => {
      statusMock.mockRejectedValueOnce(new ORPCError("BAD_REQUEST"))

      await expect(ask("getDifficultWordsAccess")).resolves.toBe("allowed")
    })

    it("asks the server once for pages asking together", async () => {
      let answer!: (status: { allowed: boolean }) => void
      statusMock.mockReturnValue(
        new Promise((resolve) => {
          answer = resolve
        }),
      )

      const asks = Promise.all([
        ask("getDifficultWordsAccess"),
        ask("getDifficultWordsAccess", { fresh: true }),
      ])
      // Both are waiting on the one request.
      await new Promise((resolve) => setTimeout(resolve, 0))
      answer({ allowed: true })

      await expect(asks).resolves.toEqual(["allowed", "allowed"])
      expect(statusMock).toHaveBeenCalledTimes(1)
    })
  })

  describe("judgeDifficultWords", () => {
    const blocks = [{ id: "b1", text: "The ubiquitous cat." }]
    const output = {
      acked: [] as string[],
      blocks: [{ id: "b1", lang: "en", v: 1, hard: [] }],
      needsLevel: [],
    }

    it("carries the queued records with the paragraphs, and drops them once stored", async () => {
      const record = event()
      judgeMock.mockImplementation(async (input: VocabJudgeInput) => ({
        ...output,
        acked: input.events?.map((entry) => entry.id) ?? [],
      }))

      const response = await ask("judgeDifficultWords", {
        own: "zh-Hans",
        blocks,
        events: [record],
      })

      expect(judgeMock).toHaveBeenCalledWith({ own: "zh-Hans", events: [record], blocks })
      expect(response).toEqual({ ok: true, output: { ...output, acked: [record.id] } })
      expect(store.get(OUTBOX_KEY)).toEqual([])
    })

    it("judges with an undo only once the request carrying its record has settled", async () => {
      const record = event()
      const undo = undoOf(record)
      let release!: () => void
      const held = new Promise<void>((resolve) => {
        release = resolve
      })
      judgeMock.mockImplementation(async (input: VocabJudgeInput) => {
        if (judgeMock.mock.calls.length === 1) await held
        return { ...output, acked: input.events?.map((entry) => entry.id) ?? [] }
      })

      const first = ask("judgeDifficultWords", { blocks, events: [record] })
      await vi.waitFor(() => expect(judgeMock).toHaveBeenCalledTimes(1))
      const second = ask("judgeDifficultWords", { blocks, events: [undo] })
      await new Promise((resolve) => setTimeout(resolve, 0))
      expect(judgeMock).toHaveBeenCalledTimes(1)

      release()
      await Promise.all([first, second])

      expect(judgeMock).toHaveBeenCalledTimes(2)
      expect(judgeMock.mock.calls[1]![0]).toEqual({ events: [undo], blocks })
      expect(store.get(OUTBOX_KEY)).toEqual([])
    })

    it("carries the words seen a page sent, once", async () => {
      judgeMock.mockResolvedValue(output)

      await ask("recordDifficultWordsSeen", { seen: saw("en", ["ubiquitous"]) })
      await ask("judgeDifficultWords", { own: "zh-Hans", blocks })
      await ask("judgeDifficultWords", { own: "zh-Hans", blocks })

      expect(judgeMock).toHaveBeenCalledTimes(2)
      expect(judgeMock.mock.calls[0]![0]).toEqual({
        own: "zh-Hans",
        seen: [seenIn("en", "ubiquitous")],
        blocks,
      })
      expect(judgeMock.mock.calls[1]![0]).toEqual({ own: "zh-Hans", blocks })
    })

    it("gives the records it carries the version their word was seen under today", async () => {
      judgeMock.mockImplementation(async (input: VocabJudgeInput) => ({
        ...output,
        acked: input.events?.map((entry) => entry.id) ?? [],
      }))
      const known = markedEvent("known", "ubiquitous", 4)

      await ask("recordDifficultWordsSeen", { seen: saw("en", ["ubiquitous"], 2) })
      await ask("judgeDifficultWords", { blocks, events: [known] })

      expect(judgeMock.mock.calls[0]![0]).toEqual({
        events: [{ ...known, hl: 2 }],
        seen: [{ lang: "en", v: 2, words: ["ubiquitous"] }],
        blocks,
      })
    })

    it("has the server pick words to ask about only when the page may still ask", async () => {
      judgeMock.mockResolvedValue(output)

      await ask("judgeDifficultWords", { own: "zh-Hans", blocks, ask: true })
      await ask("judgeDifficultWords", { own: "zh-Hans", blocks, ask: false })

      expect(judgeMock.mock.calls[0]![0]).toEqual({ own: "zh-Hans", blocks, ask: true })
      expect(judgeMock.mock.calls[1]![0]).toEqual({ own: "zh-Hans", blocks })
    })

    it("carries an answer to a spot-check as it is, whatever its word was seen under today", async () => {
      judgeMock.mockImplementation(async (input: VocabJudgeInput) => ({
        ...output,
        acked: input.events?.map((entry) => entry.id) ?? [],
      }))
      const { id, lang, at } = event()
      const answer: VocabEvent = {
        id,
        lang,
        kind: "answer",
        word: "ubiquitous",
        lemma: "ubiquitous",
        known: false,
        p: 0.25,
        at,
      }

      await ask("recordDifficultWordsSeen", { seen: saw("en", ["ubiquitous"], 2) })
      await ask("judgeDifficultWords", { blocks, events: [answer] })

      expect(judgeMock.mock.calls[0]![0]).toEqual({
        events: [answer],
        seen: [{ lang: "en", v: 2, words: ["ubiquitous"] }],
        blocks,
      })
      expect(store.get(OUTBOX_KEY)).toEqual([])
    })

    it("does not carry records made before the account changed, nor count again only the words seen since", async () => {
      vi.spyOn(browser.tabs, "query").mockResolvedValue([] as any)
      const before = event("ubiquitous")
      judgeMock.mockRejectedValueOnce(new TypeError("Failed to fetch"))
      await ask("judgeDifficultWords", { blocks, events: [before] })
      await ask("recordDifficultWordsSeen", { seen: saw("en", ["ubiquitous"]) })
      expect(store.get(OUTBOX_KEY)).toEqual([before])

      await resetDifficultWordsAccount()
      expect(store.get(OUTBOX_KEY)).toEqual([])
      // The new account has seen none of them yet.
      await ask("recordDifficultWordsSeen", { seen: saw("en", ["ubiquitous"]) })

      const after = event("cat")
      judgeMock.mockImplementation(async (input: VocabJudgeInput) => ({
        ...output,
        acked: input.events?.map((entry) => entry.id) ?? [],
      }))
      await ask("judgeDifficultWords", { blocks, events: [after] })
      expect(judgeMock).toHaveBeenLastCalledWith({
        events: [after],
        seen: [seenIn("en", "ubiquitous")],
        blocks,
      })
    })

    it("answers a failure the page can act on, and keeps the verdict it gives", async () => {
      judgeMock.mockRejectedValue(new ORPCError("VOCAB_BETA_RESTRICTED", { status: 403 }))

      await expect(ask("judgeDifficultWords", { blocks })).resolves.toEqual({
        ok: false,
        failure: { kind: "restricted" },
      })
      await expect(ask("getDifficultWordsAccess")).resolves.toBe("denied")
      expect(statusMock).not.toHaveBeenCalled()

      judgeMock.mockRejectedValue(new ORPCError("UNAUTHORIZED"))
      await ask("judgeDifficultWords", { blocks })
      await expect(ask("getDifficultWordsAccess")).resolves.toBe("signedOut")
      expect(statusMock).not.toHaveBeenCalled()
    })
  })

  describe("the threshold versions the answers give", () => {
    const blocks = [{ id: "b1", text: "The ubiquitous cat." }]
    /** What the pages were told of the threshold, by tab. */
    function told() {
      return sendMessageMock.mock.calls
        .filter(([type]) => type === "difficultWordsThresholdChanged")
        .map(([, change, target]) => [(target as { tabId: number }).tabId, change])
    }

    beforeEach(() => {
      vi.spyOn(browser.tabs, "query").mockResolvedValue([{ id: 1 }, { id: 2 }] as any)
    })

    it("go to every page, the one that asked too, only when newer than any before", async () => {
      const answer = (versions: Array<{ lang: VocabLang; v: number }>) => ({
        acked: [],
        blocks: [],
        needsLevel: [],
        versions,
      })
      judgeMock.mockResolvedValueOnce(answer([{ lang: "en", v: 3 }]))
      await ask("judgeDifficultWords", { blocks }, { tab: { id: 1 } })
      await vi.waitFor(() => expect(told()).toHaveLength(2))
      expect(told()).toEqual([
        [1, { kind: "versions", versions: [{ lang: "en", v: 3 }] }],
        [2, { kind: "versions", versions: [{ lang: "en", v: 3 }] }],
      ])

      // The same, an older one from a slower request, and one newer in another language.
      judgeMock.mockResolvedValueOnce(answer([{ lang: "en", v: 3 }]))
      await ask("judgeDifficultWords", { blocks })
      judgeMock.mockResolvedValueOnce(
        answer([
          { lang: "en", v: 2 },
          { lang: "fr", v: 1 },
        ]),
      )
      await ask("judgeDifficultWords", { blocks })
      await vi.waitFor(() => expect(told()).toHaveLength(4))
      expect(told().slice(2)).toEqual([
        [1, { kind: "versions", versions: [{ lang: "fr", v: 1 }] }],
        [2, { kind: "versions", versions: [{ lang: "fr", v: 1 }] }],
      ])
    })

    it("go to every page from the records sent on their own too", async () => {
      vi.useFakeTimers()
      judgeMock.mockImplementation(async (input: VocabJudgeInput) => ({
        acked: input.events?.map((entry) => entry.id) ?? [],
        blocks: [],
        needsLevel: [],
        versions: [{ lang: "en", v: 4 }],
      }))

      await ask("recordDifficultWordEvents", { events: [event()] })
      await vi.advanceTimersByTimeAsync(300)

      expect(judgeMock).toHaveBeenCalledTimes(1)
      expect(told()).toEqual([
        [1, { kind: "versions", versions: [{ lang: "en", v: 4 }] }],
        [2, { kind: "versions", versions: [{ lang: "en", v: 4 }] }],
      ])
    })

    it("are another account's when the request went before the account changed", async () => {
      let release!: () => void
      const held = new Promise<void>((resolve) => {
        release = resolve
      })
      judgeMock.mockImplementation(async () => {
        await held
        return { acked: [], blocks: [], needsLevel: [], versions: [{ lang: "en", v: 50 }] }
      })

      const answered = ask("judgeDifficultWords", { blocks })
      await vi.waitFor(() => expect(judgeMock).toHaveBeenCalledTimes(1))
      await resetDifficultWordsAccount()
      release()
      await answered

      expect(told()).toEqual([
        [1, { kind: "account" }],
        [2, { kind: "account" }],
      ])

      // The new account's first answer is news, whatever its number.
      judgeMock.mockReset()
      judgeMock.mockResolvedValue({
        acked: [],
        blocks: [],
        needsLevel: [],
        versions: [{ lang: "en", v: 1 }],
      })
      await ask("judgeDifficultWords", { blocks })
      await vi.waitFor(() => expect(told()).toHaveLength(4))
    })

    it("are newer only when higher, and forgotten when the account changes", () => {
      const versions = new ThresholdVersions()
      const stamp = versions.stamp
      expect(versions.newer([{ lang: "en", v: 3 }], stamp)).toEqual([{ lang: "en", v: 3 }])
      expect(versions.newer([{ lang: "en", v: 3 }], stamp)).toEqual([])
      expect(versions.newer([{ lang: "en", v: 2 }], stamp)).toEqual([])
      expect(versions.newer(undefined, stamp)).toEqual([])

      versions.clear()
      expect(versions.newer([{ lang: "en", v: 4 }], stamp)).toEqual([])
      expect(versions.newer([{ lang: "en", v: 2 }], versions.stamp)).toEqual([{ lang: "en", v: 2 }])
    })
  })

  it("tells every open page of a level picked, the one it was picked in too", async () => {
    vi.spyOn(browser.tabs, "query").mockResolvedValue([{ id: 1 }, { id: 2 }] as any)

    await ask("broadcastDifficultWordsLevel", { lang: "en", v: 9 }, { tab: { id: 1 } })

    for (const tabId of [1, 2]) {
      expect(sendMessageMock).toHaveBeenCalledWith(
        "difficultWordsThresholdChanged",
        { kind: "level", lang: "en", v: 9 },
        { tabId, frameId: 0 },
      )
    }
  })

  it("tells the other open pages about a word the reader knows, local files included", async () => {
    const query = vi
      .spyOn(browser.tabs, "query")
      .mockResolvedValue([{ id: 1 }, { id: 2 }, {}] as any)
    const change = { lang: "en", lemma: "ubiquitous", known: true }

    await ask("broadcastDifficultWordLemma", change, { tab: { id: 1 } })

    expect(query).toHaveBeenCalledWith({ url: ["http://*/*", "https://*/*", "file:///*"] })

    expect(sendMessageMock).toHaveBeenCalledTimes(1)
    expect(sendMessageMock).toHaveBeenCalledWith("difficultWordLemmaChanged", change, {
      tabId: 2,
      frameId: 0,
    })
  })

  describe("when the session cookie changes", () => {
    const blocks = [{ id: "b1", text: "The ubiquitous cat." }]
    const sessionIs = (value: string) =>
      getCookiesMock.mockResolvedValue([{ ...sessionCookie, value }])
    /** How many times the pages were told the account changed. */
    const accountChanges = () =>
      sendMessageMock.mock.calls.filter(
        ([type, change]) =>
          type === "difficultWordsThresholdChanged" &&
          (change as { kind: string }).kind === "account",
      ).length

    beforeEach(async () => {
      vi.spyOn(browser.tabs, "query").mockResolvedValue([{ id: 1 }] as any)
      // A record the server hasn't taken yet.
      judgeMock.mockRejectedValueOnce(new TypeError("Failed to fetch"))
      await ask("judgeDifficultWords", { blocks, events: [event()] })
    })

    it("keeps everything while the session is the same: set again as it was, after a restart too", async () => {
      sessionIs("token-1")
      await noteDifficultWordsAccount()
      await noteDifficultWordsAccount()
      // The browser restarted: what it kept for its session is gone.
      for (const key of store.keys()) {
        if (key.startsWith("session:")) store.delete(key)
      }
      await noteDifficultWordsAccount()

      expect(getCookiesMock).toHaveBeenLastCalledWith({ url: env.WXT_API_URL })
      expect(store.get(OUTBOX_KEY)).toHaveLength(1)
      expect(accountChanges()).toBe(0)

      sessionIs("token-2")
      await noteDifficultWordsAccount()

      expect(store.get(OUTBOX_KEY)).toEqual([])
      expect(accountChanges()).toBe(1)
      // Signed out is another session too.
      getCookiesMock.mockResolvedValue([])
      await noteDifficultWordsAccount()
      expect(accountChanges()).toBe(2)
      // No value is kept, only a digest.
      expect(JSON.stringify([...store.values()])).not.toContain("token-")
    })

    it("drops everything on the first switch after an install or update, the session at startup kept", async () => {
      sessionIs("token-2")
      await noteDifficultWordsAccount()

      expect(store.get(OUTBOX_KEY)).toEqual([])
      expect(accountChanges()).toBe(1)
    })

    it("keeps the session it was kept for over a restart, to tell a switch made meanwhile", async () => {
      sessionIs("token-2")
      setupDifficultWordsHandlers()
      await noteDifficultWordsAccount()

      expect(accountChanges()).toBe(1)
    })

    it("drops everything when the cookies can't be read", async () => {
      getCookiesMock.mockRejectedValue(new Error("First-Party Isolation is enabled"))
      expect(store.get(OUTBOX_KEY)).toHaveLength(1)

      await noteDifficultWordsAccount()

      expect(store.get(OUTBOX_KEY)).toEqual([])
      expect(accountChanges()).toBe(1)
    })
  })

  describe("the tab's marking", () => {
    const KEY = "session:difficultWordsMarking.5"
    /** A message from the tab's frame `frameId` on `url`. */
    const from = (url: string, frameId = 0) => ({ tab: { id: 5, url }, url, frameId })
    const committed = (url: string, frameId = 0) =>
      ({ tabId: 5, frameId, url, parentFrameId: -1, timeStamp: 0 }) as any

    it("is remembered for the site the top frame switched it on on, and forgotten when switched off", async () => {
      expect(await ask("getDifficultWordsTabMarking", undefined, from("https://a.example/1"))).toBe(
        false,
      )

      await ask("setDifficultWordsTabMarking", { enabled: true }, from("https://a.example/1"))
      expect(store.get(KEY)).toEqual({ origin: "https://a.example" })
      expect(await ask("getDifficultWordsTabMarking", undefined, from("https://a.example/2"))).toBe(
        true,
      )
      // A frame of the page has no say.
      expect(
        await ask("getDifficultWordsTabMarking", undefined, from("https://a.example/2", 3)),
      ).toBe(false)
      await ask("setDifficultWordsTabMarking", { enabled: false }, from("https://a.example/2", 3))
      expect(store.has(KEY)).toBe(true)

      await ask("setDifficultWordsTabMarking", { enabled: false }, from("https://a.example/2"))
      expect(store.has(KEY)).toBe(false)
    })

    it("stays on while the tab stays on the site, and is forgotten once it leaves the site or closes", async () => {
      await ask("setDifficultWordsTabMarking", { enabled: true }, from("https://a.example/1"))
      await fakeBrowser.webNavigation.onCommitted.trigger(committed("https://a.example/2"))
      // A frame of the page going elsewhere is not the tab leaving.
      await fakeBrowser.webNavigation.onCommitted.trigger(committed("https://b.example/", 3))
      await new Promise((resolve) => setTimeout(resolve, 0))
      expect(store.has(KEY)).toBe(true)

      await fakeBrowser.webNavigation.onCommitted.trigger(committed("https://b.example/"))
      await vi.waitFor(() => expect(store.has(KEY)).toBe(false))

      await ask("setDifficultWordsTabMarking", { enabled: true }, from("https://a.example/1"))
      await fakeBrowser.tabs.onRemoved.trigger(5, { windowId: 1, isWindowClosing: false })
      await vi.waitFor(() => expect(store.has(KEY)).toBe(false))
    })

    // Back to a page the browser kept, from another site the tab marked too: the
    // page says it marks as the commit that brought it back is cleaned up.
    it("keeps what a page says as the tab comes back to it, whatever the cleanup read before", async () => {
      await ask("setDifficultWordsTabMarking", { enabled: true }, from("https://b.example/1"))

      const cleanup = fakeBrowser.webNavigation.onCommitted.trigger(
        committed("https://a.example/1"),
      )
      await ask("setDifficultWordsTabMarking", { enabled: true }, from("https://a.example/1"))
      await cleanup
      await new Promise((resolve) => setTimeout(resolve, 0))

      expect(store.get(KEY)).toEqual({ origin: "https://a.example" })
      expect(await ask("getDifficultWordsTabMarking", undefined, from("https://a.example/2"))).toBe(
        true,
      )
    })

    it("on a page with no site, a local file, lasts until the tab loads another page", async () => {
      await ask("setDifficultWordsTabMarking", { enabled: true }, from("file:///tmp/book.html"))
      expect(
        await ask("getDifficultWordsTabMarking", undefined, from("file:///tmp/book.html")),
      ).toBe(true)
      await fakeBrowser.webNavigation.onCommitted.trigger(committed("file:///tmp/book.html"))
      await vi.waitFor(() => expect(store.has(KEY)).toBe(false))
    })
  })

  describe("between a page and its book sections", () => {
    const top = { tab: { id: 5 }, frameId: 0 }

    it("passes what a section says to the page's top frame, naming the frame it came from", async () => {
      await ask(
        "sendDifficultWordsFrameEvent",
        { instance: "a", event: { kind: "hello" } },
        { tab: { id: 5 }, frameId: 12 },
      )
      expect(sendMessageMock).toHaveBeenCalledWith(
        "difficultWordsFrameEvent",
        { frameId: 12, instance: "a", event: { kind: "hello" } },
        { tabId: 5, frameId: 0 },
      )

      // The top frame is no section.
      sendMessageMock.mockClear()
      await ask("sendDifficultWordsFrameEvent", { instance: "b", event: { kind: "hello" } }, top)
      expect(sendMessageMock).not.toHaveBeenCalled()
    })

    it("passes what the page says to one section, or to every frame, from the top frame only", async () => {
      const ping = { target: { frameId: 12, instance: "a" }, command: { kind: "ping" } }
      await ask("sendDifficultWordsFrameCommand", ping, top)
      await ask(
        "sendDifficultWordsFrameCommand",
        { target: null, command: { kind: "announce" } },
        top,
      )
      await ask("sendDifficultWordsFrameCommand", ping, { tab: { id: 5 }, frameId: 12 })

      expect(sendMessageMock.mock.calls).toEqual([
        [
          "difficultWordsFrameCommand",
          { instance: "a", command: { kind: "ping" } },
          { tabId: 5, frameId: 12 },
        ],
        ["difficultWordsFrameCommand", { command: { kind: "announce" } }, 5],
      ])
    })

    it("tells the page of a section it can no longer reach", async () => {
      sendMessageMock.mockRejectedValueOnce(new Error("Could not establish connection."))
      await ask(
        "sendDifficultWordsFrameCommand",
        { target: { frameId: 12, instance: "a" }, command: { kind: "ping" } },
        top,
      )

      await vi.waitFor(() =>
        expect(sendMessageMock).toHaveBeenLastCalledWith(
          "difficultWordsFrameEvent",
          { frameId: 12, instance: "a", event: { kind: "gone" } },
          { tabId: 5, frameId: 0 },
        ),
      )
    })

    // The reader said "I know it" in a section, then left it before pressing Undo.
    it("records the undo it could not take to a section, which goes with the word marked again", async () => {
      vi.useFakeTimers()
      judgeMock.mockImplementation(async (input: VocabJudgeInput) => ({
        acked: input.events?.map((entry) => entry.id) ?? [],
        blocks: [],
        needsLevel: [],
      }))
      const target = { frameId: 12, instance: "a" }
      const [shown, refreshed] = [undoOf(event()), undoOf(event())]
      const commands = [
        { kind: "showLemma", lang: "en", lemma: "ubiquitous", events: [shown] },
        { kind: "refreshVisible", events: [refreshed] },
      ]

      for (const command of commands) {
        sendMessageMock.mockRejectedValueOnce(new Error("Could not establish connection."))
        await ask("sendDifficultWordsFrameCommand", { target, command }, top)
        await vi.advanceTimersByTimeAsync(300)
      }

      expect(judgeMock.mock.calls.map(([input]) => input)).toEqual([
        { events: [shown] },
        { events: [refreshed] },
      ])
      // The page hears it is gone all the same.
      const gone = sendMessageMock.mock.calls.filter(
        ([type, data]) =>
          type === "difficultWordsFrameEvent" &&
          (data as { event: { kind: string } }).event.kind === "gone",
      )
      expect(gone).toHaveLength(2)
    })
  })
})
