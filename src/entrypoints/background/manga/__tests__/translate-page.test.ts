import type { MangaTranslatePageInput, MangaUsage } from "@read-frog/api-contract"
import type { Browser } from "#imports"
import type { MangaPortRequest, MangaPortResponse } from "@/utils/manga/protocol"
import { ORPCError } from "@orpc/client"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { MANGA_PORT_NAME } from "@/utils/manga/protocol"

const { prepareMock, translateMock } = vi.hoisted(() => ({
  prepareMock:
    vi.fn<(source: { url: string }, signal: AbortSignal, tab: unknown) => Promise<unknown>>(),
  translateMock:
    vi.fn<(input: MangaTranslatePageInput, options: { signal: AbortSignal }) => Promise<unknown>>(),
}))

vi.mock("../page-source", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../page-source")>()),
  prepareMangaPage: prepareMock,
}))

vi.mock("@/utils/orpc/background-client", () => ({
  backgroundOrpcClient: {
    manga: { translatePage: translateMock, usage: vi.fn<() => void>() },
    featureAccess: { status: vi.fn<() => void>() },
  },
}))

vi.mock("../../analytics", () => ({ captureMangaEventInBackground: vi.fn<() => void>() }))

vi.mock("@/utils/message", () => ({ onMessage: vi.fn<() => void>() }))

type Call = [input: MangaTranslatePageInput, options: { signal: AbortSignal }]

const USAGE: MangaUsage = {
  plan: "pro",
  limitPages: 500,
  usedPages: 12,
  remainingPages: 488,
  resetAt: "2027-01-01T00:00:00.000Z",
  rate: { burst: 4, refillMs: 5_000 },
}

const ERASED = { type: "erased", width: 800, height: 1200, patches: [] }
const TRANSLATED = {
  type: "translated",
  blocks: [
    {
      id: 0,
      box: [10, 10, 100, 60],
      angle: 0,
      vertical: false,
      lineCount: 2,
      bubble: null,
      textColor: "black",
      outline: false,
      text: "Hello",
    },
  ],
}

function done(cached: boolean, usage: MangaUsage = USAGE) {
  return { type: "done", pages: 1, charged: cached ? 0 : 1, cached, usage }
}

async function* streamOf(parts: unknown[]) {
  for (const part of parts) yield part
}

/** A stream the server is still working on, until the request is aborted. */
function pending(options: { signal: AbortSignal }): AsyncIterable<unknown> {
  return {
    [Symbol.asyncIterator]: () => ({
      next: () =>
        new Promise<IteratorResult<unknown>>((_, reject) => {
          options.signal.addEventListener("abort", () => reject(options.signal.reason))
        }),
    }),
  }
}

const imageRequired = () => new ORPCError("MANGA_IMAGE_REQUIRED", { status: 404 })

async function load() {
  return import("../index")
}

const TAB = { id: 7, incognito: true }

/** A page's port, as the content script opens it. */
function connect(dispatch: (port: Browser.runtime.Port) => boolean) {
  const onMessage: ((message: MangaPortRequest) => void)[] = []
  const onDisconnect: (() => void)[] = []
  const posted: MangaPortResponse[] = []
  const port = {
    name: MANGA_PORT_NAME,
    sender: { tab: TAB },
    onMessage: {
      addListener: (listener: (message: MangaPortRequest) => void) => onMessage.push(listener),
    },
    onDisconnect: { addListener: (listener: () => void) => onDisconnect.push(listener) },
    postMessage: (message: MangaPortResponse) => posted.push(message),
  }
  expect(dispatch(port as unknown as Browser.runtime.Port)).toBe(true)
  return {
    posted,
    send: (message: MangaPortRequest) => {
      for (const listener of onMessage) listener(message)
    },
    translate: (id: string, priority = 2, shown = { width: 800, height: 1200 }) => {
      for (const listener of onMessage) {
        listener({
          type: "translate",
          id,
          source: {
            kind: "url",
            url: `https://manga.example/${id}.jpg`,
            page: "https://manga.example",
            referrer: "",
            shown,
          },
          targetLanguage: "zh-Hans",
          priority,
        })
      }
    },
    disconnect: () => {
      for (const listener of onDisconnect) listener()
    },
    typesOf: (id: string) =>
      posted
        .filter((message) => "id" in message && message.id === id)
        .map((message) => message.type),
  }
}

function sentInputs() {
  return (translateMock.mock.calls as Call[]).map(([input]) => input)
}

beforeEach(() => {
  vi.useFakeTimers()
  vi.setSystemTime(Date.UTC(2026, 11, 21))
  vi.resetModules()
  prepareMock.mockReset()
  translateMock.mockReset()
  prepareMock.mockImplementation(async (source: { url: string }) => ({
    fingerprint: `sha-of-${source.url}`,
    page: { kind: "image", data: "AAAA" },
    pages: 1,
  }))
})

afterEach(() => {
  vi.useRealTimers()
})

describe("a page's request", () => {
  // A private window's cookies aren't the background's.
  it("has its picture fetched for the tab it is in", async () => {
    const { dispatchMangaPort } = await load()
    translateMock.mockImplementation(async () => streamOf([ERASED, TRANSLATED, done(true)]))
    connect(dispatchMangaPort).translate("p1")
    await vi.advanceTimersByTimeAsync(0)
    expect(prepareMock.mock.calls.map(([, , tab]) => tab)).toEqual([TAB])
  })

  it("asks without the picture first, and sends it only when the server doesn't know the page", async () => {
    const { dispatchMangaPort } = await load()
    translateMock
      .mockRejectedValueOnce(imageRequired())
      .mockResolvedValueOnce(streamOf([ERASED, TRANSLATED, done(false)]))
    const page = connect(dispatchMangaPort)

    page.translate("p1")
    await vi.advanceTimersByTimeAsync(0)

    expect(sentInputs()).toEqual([
      { fingerprint: "sha-of-https://manga.example/p1.jpg", targetLanguage: "zh-Hans" },
      {
        fingerprint: "sha-of-https://manga.example/p1.jpg",
        targetLanguage: "zh-Hans",
        page: { kind: "image", data: "AAAA" },
      },
    ])
    expect(page.typesOf("p1")).toEqual(["working", "working", "result"])
  })

  it.each([
    [403, { reason: "refused", status: 403 }],
    [404, { reason: "refused", status: 404 }],
    [429, { reason: "unreachable", status: 429 }],
    [503, { reason: "unreachable", status: 503 }],
    [null, { reason: "unreachable", status: null }],
  ])("tells the page why its picture can't be had: %s", async (status, failure) => {
    const { dispatchMangaPort } = await load()
    const { MangaImageFetchError } = await import("../fetch-image")
    prepareMock.mockRejectedValueOnce(new MangaImageFetchError(status))
    const page = connect(dispatchMangaPort)
    page.translate("p1")
    await vi.advanceTimersByTimeAsync(0)
    expect(page.posted).toEqual([
      { type: "failure", id: "p1", failure: { kind: "unreadable", ...failure } },
    ])
  })

  it("tells the page when nothing in its picture can be sent", async () => {
    const { dispatchMangaPort } = await load()
    const { MangaUnreadablePageError } = await import("../page-source")
    prepareMock.mockRejectedValueOnce(new MangaUnreadablePageError("Too many files"))
    const page = connect(dispatchMangaPort)
    page.translate("p1")
    await vi.advanceTimersByTimeAsync(0)
    expect(page.posted).toEqual([
      {
        type: "failure",
        id: "p1",
        failure: { kind: "unreadable", reason: "unusable", status: null },
      },
    ])
  })

  it("never sends the picture of a page the server answered from the cache", async () => {
    const { dispatchMangaPort } = await load()
    translateMock.mockResolvedValueOnce(streamOf([TRANSLATED, ERASED, done(true)]))
    const page = connect(dispatchMangaPort)

    page.translate("p1")
    await vi.advanceTimersByTimeAsync(0)

    expect(sentInputs()).toHaveLength(1)
    expect(sentInputs()[0]).not.toHaveProperty("page")
    expect(page.posted).toContainEqual({
      type: "result",
      id: "p1",
      result: { width: 800, height: 1200, patches: [], blocks: TRANSLATED.blocks, cached: true },
    })
  })
})

describe("the account's token bucket", () => {
  it("takes one turn for a probe and the upload that follows it", async () => {
    const { dispatchMangaPort } = await load()
    translateMock.mockImplementation(async (input: MangaTranslatePageInput) =>
      input.page ? streamOf([ERASED, TRANSLATED, done(false)]) : Promise.reject(imageRequired()),
    )
    const page = connect(dispatchMangaPort)

    for (const id of ["p1", "p2", "p3", "p4", "p5"]) page.translate(id)
    await vi.advanceTimersByTimeAsync(0)

    // Four turns: four pages, each with its probe and its upload.
    expect(sentInputs()).toHaveLength(8)
    expect(page.typesOf("p4")).toContain("result")
    expect(page.typesOf("p5")).toEqual(["queued"])
    expect(page.posted).toContainEqual({ type: "queued", id: "p5", startsAt: Date.now() + 5_000 })

    await vi.advanceTimersByTimeAsync(5_000)
    expect(page.typesOf("p5")).toEqual(["queued", "working", "working", "result"])
  })

  // With the bucket full, a count that started at the probes, or as the uploads went, would let
  // the fifth page go before the server has its token: it took the four when it had the uploads.
  it("counts the uploads' tokens from when the server has them", async () => {
    const { dispatchMangaPort } = await load()
    const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))
    translateMock.mockImplementation(async (input: MangaTranslatePageInput) => {
      await wait(input.page ? 7_000 : 800)
      if (!input.page) throw imageRequired()
      return {
        async *[Symbol.asyncIterator]() {
          await wait(20_000)
          yield* streamOf([ERASED, TRANSLATED, done(false)])
        },
      }
    })
    const page = connect(dispatchMangaPort)

    for (const id of ["p1", "p2", "p3", "p4", "p5"]) page.translate(id)
    await vi.advanceTimersByTimeAsync(7_800 + 4_999)
    expect(page.typesOf("p5")).not.toContain("working")
    await vi.advanceTimersByTimeAsync(1)
    expect(page.typesOf("p5")).toContain("working")
  })

  // The first page of a chapter is often its largest file, and its picture the last to be here.
  it.each([
    ["a page", { width: 800, height: 1200 }, 3],
    ["a long strip", { width: 800, height: 12_000 }, 0],
  ])(
    "sends %s on screen before those ahead, though its picture comes last",
    async (_, shown, rest) => {
      const { dispatchMangaPort } = await load()
      prepareMock.mockImplementation(async (source) => {
        const isOnScreen = source.url.includes("on-screen")
        if (isOnScreen) await new Promise((resolve) => setTimeout(resolve, 900))
        const pages = isOnScreen && shown.height > 2_400 ? 5 : 1
        return { fingerprint: source.url, page: { kind: "image", data: "AAAA" }, pages }
      })
      translateMock.mockImplementation(async () => streamOf([ERASED, TRANSLATED, done(false)]))
      const page = connect(dispatchMangaPort)
      page.translate("on-screen", 0, shown)
      const ahead = ["p2", "p3", "p4", "p5"]
      for (const [index, id] of ahead.entries()) page.translate(id, 2 + index)
      await vi.advanceTimersByTimeAsync(0)
      expect(sentInputs()).toHaveLength(rest)
      await vi.advanceTimersByTimeAsync(900)
      expect(page.typesOf("on-screen")).toEqual(["working", "result"])
      for (const id of ahead.slice(rest))
        expect(new Set(page.typesOf(id))).toEqual(new Set(["queued"]))
    },
  )

  // Its server gives it to the page only, which then reads it, and asks again.
  it("keeps the turn of a page whose picture it couldn't get, until the page has none either", async () => {
    const { dispatchMangaPort } = await load()
    prepareMock.mockRejectedValueOnce(new Error("403")).mockRejectedValueOnce(new Error("403"))
    translateMock.mockImplementation(async () => streamOf([ERASED, TRANSLATED, done(false)]))
    const page = connect(dispatchMangaPort)
    page.translate("on-screen", 0)
    page.translate("beside", 1)
    for (const id of ["p3", "p4", "p5", "p6"]) page.translate(id)
    await vi.advanceTimersByTimeAsync(1_000)
    expect(page.typesOf("p4").at(-1)).toBe("result")
    expect(page.typesOf("p5").at(-1)).toBe("queued")

    page.translate("on-screen", 0)
    await vi.advanceTimersByTimeAsync(0)
    expect(page.typesOf("on-screen")).toEqual(["failure", "working", "result"])
    expect(page.typesOf("p5").at(-1)).toBe("queued")
    page.send({ type: "cancel", id: "beside", force: true })
    await vi.advanceTimersByTimeAsync(0)
    expect(page.typesOf("p5").at(-1)).toBe("result")
  })

  it("keeps it no longer from those ahead once the reader has passed the page", async () => {
    const { dispatchMangaPort } = await load()
    prepareMock.mockRejectedValueOnce(new Error("403"))
    translateMock.mockImplementation(async () => streamOf([ERASED, TRANSLATED, done(false)]))
    const page = connect(dispatchMangaPort)
    page.translate("passed", 0, { width: 800, height: 12_000 })
    page.translate("p2")
    await vi.advanceTimersByTimeAsync(0)
    expect(page.typesOf("p2")).toEqual(["queued"])
    page.send({ type: "priority", id: "passed", priority: 3 })
    await vi.advanceTimersByTimeAsync(0)
    expect(page.typesOf("p2").at(-1)).toBe("result")
  })

  it("keeps no turn for a picture that is no page", async () => {
    const { dispatchMangaPort } = await load()
    const { MangaSkippedPageError } = await import("../page-source")
    prepareMock.mockRejectedValueOnce(new MangaSkippedPageError("small", true))
    translateMock.mockImplementation(async () => streamOf([ERASED, TRANSLATED, done(false)]))
    const page = connect(dispatchMangaPort)
    page.translate("icon", 0)
    for (const id of ["p2", "p3", "p4", "p5"]) page.translate(id)
    await vi.advanceTimersByTimeAsync(0)
    expect(page.typesOf("p5").at(-1)).toBe("result")
  })

  it("gives a turn back when the answer came whole from the cache", async () => {
    const { dispatchMangaPort } = await load()
    translateMock.mockImplementation(async () => streamOf([ERASED, TRANSLATED, done(true)]))
    const page = connect(dispatchMangaPort)

    for (const id of ["p1", "p2", "p3", "p4", "p5", "p6"]) page.translate(id)
    await vi.advanceTimersByTimeAsync(0)

    // Without waiting: each cached answer let the next page go.
    expect(sentInputs()).toHaveLength(6)
    expect(page.typesOf("p6").slice(-2)).toEqual(["working", "result"])
  })

  // The page's text was cached, its translation into this language wasn't: the probe is charged.
  it("keeps the turn of a probe the server answered but didn't have whole", async () => {
    const { dispatchMangaPort } = await load()
    translateMock.mockImplementation(async () => streamOf([ERASED, TRANSLATED, done(false)]))
    const page = connect(dispatchMangaPort)

    for (const id of ["p1", "p2", "p3", "p4", "p5"]) page.translate(id)
    await vi.advanceTimersByTimeAsync(0)

    expect(sentInputs()).toHaveLength(4)
    expect(page.typesOf("p5")).toEqual(["queued"])
  })

  it("waits as long as the server says when it refuses for the rate, then asks again", async () => {
    const { dispatchMangaPort } = await load()
    translateMock
      .mockRejectedValueOnce(
        new ORPCError("MANGA_RATE_LIMITED", {
          status: 429,
          data: { retryAfterMs: 12_000 },
        }),
      )
      .mockResolvedValueOnce(streamOf([ERASED, TRANSLATED, done(false)]))
    const page = connect(dispatchMangaPort)

    page.translate("p1", 0)
    await vi.advanceTimersByTimeAsync(0)
    expect(page.typesOf("p1")).toEqual(["working", "queued"])
    expect(page.posted).toContainEqual({ type: "queued", id: "p1", startsAt: Date.now() + 12_000 })

    await vi.advanceTimersByTimeAsync(11_999)
    expect(sentInputs()).toHaveLength(1)
    await vi.advanceTimersByTimeAsync(1)
    expect(sentInputs()).toHaveLength(2)
    expect(sentInputs()[1]).not.toHaveProperty("page")
    expect(page.typesOf("p1")).toEqual(["working", "queued", "working", "result"])
  })

  // The page on screen would wait while one further down took its place, to be refused as well.
  it("lets no page go before one the server refused", async () => {
    const { dispatchMangaPort } = await load()
    const refuse = (retryAfterMs: number) => async () => {
      throw new ORPCError("MANGA_RATE_LIMITED", { status: 429, data: { retryAfterMs } })
    }
    translateMock
      .mockImplementationOnce(refuse(2_000))
      .mockImplementation(async () => streamOf([ERASED, TRANSLATED, done(false)]))
    prepareMock.mockImplementation(async (source) => ({
      fingerprint: `sha-of-${source.url}`,
      page: { kind: "image", data: "AAAA" },
      pages: source.url.includes("strip") ? 4 : 1,
    }))
    const page = connect(dispatchMangaPort)
    page.translate("strip", 0)
    page.translate("p2", 2)
    await vi.advanceTimersByTimeAsync(1_999)
    expect(page.typesOf("p2")).not.toContain("working")
    await vi.advanceTimersByTimeAsync(1)
    expect(page.typesOf("strip").at(-1)).toBe("result")
    expect(page.typesOf("p2").at(-1)).toBe("queued")
  })

  // A strip more than nine times as tall as wide takes the whole bucket, 20 s to fill again.
  it("lets a long strip wait for its own tokens as long as they take", async () => {
    const { dispatchMangaPort } = await load()
    prepareMock.mockImplementation(async (source) => ({
      fingerprint: `sha-of-${source.url}`,
      page: { kind: "image", data: "AAAA" },
      pages: 6,
    }))
    translateMock.mockImplementation(async () => streamOf([ERASED, TRANSLATED, done(false)]))
    const page = connect(dispatchMangaPort)
    for (const id of ["p1", "p2", "p3", "p4"]) page.translate(id)

    await vi.advanceTimersByTimeAsync(59_999)
    expect(page.typesOf("p3").at(-1)).toBe("result")
    expect(page.typesOf("p4").at(-1)).toBe("queued")
    await vi.advanceTimersByTimeAsync(1)
    expect(page.typesOf("p4").at(-1)).toBe("result")
    expect(page.posted.some((message) => message.type === "failure")).toBe(false)
  })

  // A site with a document for each page: the strip ahead took the whole bucket, and the document the
  // reader turned to asks for that strip again.
  describe("for a strip the server has answered before", () => {
    async function readAhead() {
      const { dispatchMangaPort } = await load()
      prepareMock.mockImplementation(async (source) => ({
        fingerprint: `sha-of-${source.url}`,
        page: { kind: "image", data: "AAAA" },
        pages: 6,
      }))
      translateMock.mockImplementation(async () => streamOf([ERASED, TRANSLATED, done(false)]))
      const before = connect(dispatchMangaPort)
      before.translate("p2")
      await vi.advanceTimersByTimeAsync(0)
      expect(before.typesOf("p2").at(-1)).toBe("result")
      before.disconnect()
      translateMock.mockClear()
      return connect(dispatchMangaPort)
    }

    it("asks for it at once, and for the next one when its tokens are there", async () => {
      const page = await readAhead()
      translateMock.mockImplementation(async ({ fingerprint }) =>
        streamOf([ERASED, TRANSLATED, done(fingerprint.endsWith("p2.jpg"))]),
      )
      await vi.advanceTimersByTimeAsync(15_000)
      page.translate("p2", 0)
      page.translate("p3")
      await vi.advanceTimersByTimeAsync(0)
      expect(page.typesOf("p2")).toEqual(["working", "result"])

      await vi.advanceTimersByTimeAsync(4_999)
      expect(page.typesOf("p3").at(-1)).toBe("queued")
      await vi.advanceTimersByTimeAsync(1)
      expect(page.typesOf("p3").at(-1)).toBe("result")
    })

    it("has it wait for its tokens when the server doesn't know it any more", async () => {
      const page = await readAhead()
      translateMock.mockImplementation(async (input) => {
        if (!input.page) throw imageRequired()
        return streamOf([ERASED, TRANSLATED, done(false)])
      })
      page.translate("p2", 0)
      await vi.advanceTimersByTimeAsync(19_999)
      expect(sentInputs()).toHaveLength(1)
      expect(page.typesOf("p2").at(-1)).toBe("queued")
      await vi.advanceTimersByTimeAsync(1)
      expect(page.typesOf("p2").at(-1)).toBe("result")
    })

    it("has it wait for its tokens when the server has to translate it again", async () => {
      const page = await readAhead()
      translateMock.mockRejectedValueOnce(
        new ORPCError("MANGA_RATE_LIMITED", { status: 429, data: { retryAfterMs: 20_000 } }),
      )
      page.translate("p2", 0)
      await vi.advanceTimersByTimeAsync(19_999)
      expect(sentInputs()).toHaveLength(1)
      await vi.advanceTimersByTimeAsync(1)
      expect(page.typesOf("p2").at(-1)).toBe("result")
    })

    it("has it wait for its tokens in another language", async () => {
      const page = await readAhead()
      page.send({
        type: "translate",
        id: "p2",
        source: {
          kind: "url",
          url: "https://manga.example/p2.jpg",
          page: "https://manga.example",
          referrer: "",
          shown: { width: 800, height: 7200 },
        },
        targetLanguage: "fr",
        priority: 0,
      })
      await vi.advanceTimersByTimeAsync(19_999)
      expect(sentInputs()).toHaveLength(0)
      await vi.advanceTimersByTimeAsync(1)
      expect(page.typesOf("p2").at(-1)).toBe("result")
    })
  })

  it("gives up on a page 30 s after the server first had no room for it", async () => {
    const { dispatchMangaPort } = await load()
    translateMock.mockImplementation(async () => {
      throw new ORPCError("MANGA_RATE_LIMITED", {
        status: 429,
        data: { retryAfterMs: 8_000 },
      })
    })
    const page = connect(dispatchMangaPort)
    page.translate("p1", 0)
    await vi.advanceTimersByTimeAsync(29_999)
    // Each time it is back in the line, the page is told anew.
    expect(page.typesOf("p1")).toEqual(
      Array.from({ length: 4 }, () => ["working", "queued"]).flat(),
    )

    await vi.advanceTimersByTimeAsync(1)
    expect(page.posted.at(-1)).toEqual({ type: "failure", id: "p1", failure: { kind: "busy" } })
    expect(sentInputs()).toHaveLength(4)
  })

  // Both are 429s: the code decides.
  it("stops a page at the allowance, and gives its turn back", async () => {
    const { dispatchMangaPort } = await load()
    const data = {
      plan: "free",
      limitPages: 20,
      remainingPages: 0,
      pages: 1,
      resetAt: null,
    }
    translateMock
      .mockImplementationOnce(async () => streamOf([ERASED, TRANSLATED, done(false)]))
      .mockImplementationOnce(async () => streamOf([ERASED, TRANSLATED, done(false)]))
      .mockImplementationOnce(async () => streamOf([ERASED, TRANSLATED, done(false)]))
      .mockRejectedValueOnce(new ORPCError("MANGA_QUOTA_EXCEEDED", { status: 429, data }))
      .mockImplementation(async () => streamOf([ERASED, TRANSLATED, done(false)]))
    const page = connect(dispatchMangaPort)

    for (const id of ["p1", "p2", "p3", "p4", "p5"]) page.translate(id)
    await vi.advanceTimersByTimeAsync(0)

    expect(page.posted).toContainEqual({
      type: "failure",
      id: "p4",
      failure: { kind: "quota", data },
    })
    // Not sent again; the turn it gave back lets the next page go now.
    expect(sentInputs().filter((input) => input.fingerprint.includes("p4"))).toHaveLength(1)
    expect(page.typesOf("p5").slice(-2)).toEqual(["working", "result"])
  })

  // The model call is what the credit pays, once the page is read: the answer has begun by then.
  it.each([
    ["before it is read", []],
    ["in the middle of its answer", [ERASED]],
  ])("stops a page the account's credit can't pay for, refused %s", async (_, parts) => {
    const { dispatchMangaPort } = await load()
    const resetAt = "2026-12-28T00:00:00.000Z"
    translateMock.mockResolvedValue({
      async *[Symbol.asyncIterator]() {
        yield* parts
        throw new ORPCError("HOSTED_AI_QUOTA_EXHAUSTED", {
          status: 429,
          data: { modelTier: "normal", policyId: "free-weekly-v1", usedPercent: 100, resetAt },
        })
      },
    })
    const page = connect(dispatchMangaPort)

    page.translate("p1")
    await vi.advanceTimersByTimeAsync(0)

    expect(page.typesOf("p1")).toEqual(["working", "failure"])
    expect(page.posted.at(-1)).toMatchObject({ failure: { kind: "credit", resetAt } })
    expect(sentInputs()).toHaveLength(1)

    // Its tokens count as not taken: with the credit back, a whole bucket is there at once.
    translateMock.mockImplementation(async () => streamOf([ERASED, TRANSLATED, done(false)]))
    const next = ["p2", "p3", "p4", "p5"]
    for (const id of next) page.translate(id)
    await vi.advanceTimersByTimeAsync(0)
    for (const id of next) expect(page.typesOf(id).at(-1)).toBe("result")
  })
})

// At 16 KB/s, what a slow line leaves for one of several, the picture below takes 50 s more.
describe("a page's time", () => {
  const PICTURE = "A".repeat(800_000)

  /** The upload takes `uploadMs`, and the server `answerMs` from then on. */
  function serverTakes(uploadMs: number, answerMs: number) {
    prepareMock.mockResolvedValue({
      fingerprint: "large",
      page: { kind: "image", data: PICTURE },
      pages: 1,
    })
    const wait = (ms: number, signal: AbortSignal) =>
      new Promise<void>((resolve, reject) => {
        setTimeout(resolve, ms)
        signal.addEventListener("abort", () => reject(signal.reason))
      })
    translateMock.mockImplementation(async (input, { signal }) => {
      if (!input.page) throw imageRequired()
      await wait(uploadMs, signal)
      return {
        async *[Symbol.asyncIterator]() {
          await wait(answerMs, signal)
          yield* streamOf([ERASED, TRANSLATED, done(false)])
        },
      }
    })
  }

  it.each([
    ["lets a picture take as long to the server as a slow line needs", 139_000, 89_000, "result"],
    ["gives up on a picture that doesn't get there", 141_000, 0, "failure"],
    ["gives up on a server that has it and says nothing more", 1_000, 91_000, "failure"],
  ])("%s", async (_, uploadMs, answerMs, outcome) => {
    const { dispatchMangaPort } = await load()
    serverTakes(uploadMs, answerMs)
    const page = connect(dispatchMangaPort)
    page.translate("p1")
    await vi.advanceTimersByTimeAsync(uploadMs + answerMs)
    expect(page.typesOf("p1").at(-1)).toBe(outcome)
  })
})

describe("the answer's stream", () => {
  it("passes over parts it doesn't know", async () => {
    const { dispatchMangaPort } = await load()
    translateMock.mockResolvedValueOnce(
      streamOf([{ type: "progress", step: 1 }, TRANSLATED, { type: "erased" }, ERASED, done(true)]),
    )
    const page = connect(dispatchMangaPort)

    page.translate("p1")
    await vi.advanceTimersByTimeAsync(0)

    expect(page.typesOf("p1")).toEqual(["working", "result"])
  })

  it.each([
    ["ends without done", [ERASED, TRANSLATED]],
    ["is done before the translation came", [ERASED, done(false)]],
  ])("fails a page whose stream %s", async (_, parts) => {
    const { dispatchMangaPort } = await load()
    translateMock.mockResolvedValueOnce(streamOf(parts))
    const page = connect(dispatchMangaPort)

    page.translate("p1")
    await vi.advanceTimersByTimeAsync(0)

    expect(page.posted).toContainEqual({ type: "failure", id: "p1", failure: { kind: "failed" } })
    expect(page.posted.some((message) => message.type === "result")).toBe(false)
  })

  it("fails a page whose stream breaks off", async () => {
    const { dispatchMangaPort } = await load()
    translateMock.mockResolvedValueOnce({
      async *[Symbol.asyncIterator]() {
        yield ERASED
        throw new ORPCError("MANGA_UNAVAILABLE", { status: 503 })
      },
    })
    const page = connect(dispatchMangaPort)

    page.translate("p1")
    await vi.advanceTimersByTimeAsync(0)

    expect(page.posted).toContainEqual({ type: "failure", id: "p1", failure: { kind: "failed" } })
  })
})

describe("leaving a page", () => {
  it("lets a page the server is working on finish when the reader scrolls past it", async () => {
    const { dispatchMangaPort } = await load()
    let finish: (() => void) | undefined
    translateMock.mockImplementationOnce(async () => ({
      async *[Symbol.asyncIterator]() {
        await new Promise<void>((resolve) => {
          finish = resolve
        })
        yield* streamOf([ERASED, TRANSLATED, done(false)])
      },
    }))
    const page = connect(dispatchMangaPort)
    page.translate("p1")
    await vi.advanceTimersByTimeAsync(0)

    page.send({ type: "cancel", id: "p1", force: false })
    const [, options] = translateMock.mock.calls[0] as Call
    expect(options.signal.aborted).toBe(false)
    finish!()
    await vi.advanceTimersByTimeAsync(0)
    expect(page.typesOf("p1")).toEqual(["working", "result"])
  })

  // A probe says nothing of the picture: nothing is lost by stopping there.
  describe("while the server is asked whether it knows the page", () => {
    async function leaveDuringProbe() {
      const { dispatchMangaPort } = await load()
      let answerProbe: () => void = () => {}
      translateMock.mockImplementation(async (input: MangaTranslatePageInput) => {
        if (input.page) return streamOf([ERASED, TRANSLATED, done(false)])
        await new Promise<void>((resolve) => (answerProbe = resolve))
        throw imageRequired()
      })
      const page = connect(dispatchMangaPort)
      page.translate("p1")
      await vi.advanceTimersByTimeAsync(0)
      page.send({ type: "cancel", id: "p1", force: false })
      return { page, answerProbe: () => answerProbe() }
    }

    it("sends no picture of it, says so, and keeps no turn for it", async () => {
      const { page, answerProbe } = await leaveDuringProbe()
      answerProbe()
      await vi.advanceTimersByTimeAsync(0)
      expect(sentInputs().some((input) => input.page)).toBe(false)
      expect(page.posted.at(-1)).toEqual({
        type: "failure",
        id: "p1",
        failure: { kind: "dropped" },
      })

      translateMock.mockImplementation(async () => streamOf([ERASED, TRANSLATED, done(false)]))
      const next = ["p2", "p3", "p4", "p5"]
      for (const id of next) page.translate(id)
      await vi.advanceTimersByTimeAsync(0)
      for (const id of next) expect(page.typesOf(id).at(-1)).toBe("result")
    })

    it("sends it if the reader came back to it meanwhile", async () => {
      const { page, answerProbe } = await leaveDuringProbe()
      page.send({ type: "priority", id: "p1", priority: 0 })
      answerProbe()
      await vi.advanceTimersByTimeAsync(0)
      expect(page.typesOf("p1").at(-1)).toBe("result")
    })
  })

  // With its next turn that near, the page isn't told that it waits again: it takes it for sent.
  it.each(["before", "after"])(
    "asks no more for a page left %s the server had no room for it, and says so",
    async (when) => {
      const { dispatchMangaPort } = await load()
      let refuse: () => void = () => {}
      translateMock.mockImplementation(async (input: MangaTranslatePageInput) => {
        if (!input.fingerprint.endsWith("p5.jpg")) {
          return streamOf([ERASED, TRANSLATED, done(false)])
        }
        await new Promise<void>((resolve) => (refuse = resolve))
        throw new ORPCError("MANGA_RATE_LIMITED", { status: 429, data: { retryAfterMs: 300 } })
      })
      const page = connect(dispatchMangaPort)
      for (const id of ["p1", "p2", "p3", "p4", "p5", "p6"]) page.translate(id)
      await vi.advanceTimersByTimeAsync(5_000)
      expect(page.typesOf("p5").at(-1)).toBe("working")

      const leave = () => page.send({ type: "cancel", id: "p5", force: false })
      if (when === "before") leave()
      refuse()
      await vi.advanceTimersByTimeAsync(0)
      expect(page.typesOf("p5")).not.toContain("result")
      if (when === "after") leave()
      await vi.advanceTimersByTimeAsync(400)

      expect(page.posted).toContainEqual({
        type: "failure",
        id: "p5",
        failure: { kind: "dropped" },
      })
      expect(sentInputs().filter((input) => input.fingerprint.endsWith("p5.jpg"))).toHaveLength(1)
      // Its turn is the next one's.
      expect(page.typesOf("p6").at(-1)).toBe("result")
    },
  )

  const unanswered = ({ signal }: { signal: AbortSignal }) =>
    new Promise<never>((_, reject) => {
      signal.addEventListener("abort", () => reject(signal.reason))
    })
  /** The answer begins as soon as the server has the request, and then says `parts`. */
  async function* answering(parts: unknown[], options: { signal: AbortSignal }) {
    yield* parts
    yield* pending(options)
  }

  // The next chapter, opened a moment after this one, with another tab's page under way.
  it.each<[string, (...call: Call) => unknown, number]>([
    [
      "before the server answered whether it knows them",
      (_input, options) => answering([], options),
      3,
    ],
    [
      "with their pictures on their way",
      ({ page }, options) => (page ? unanswered(options) : Promise.reject(imageRequired())),
      3,
    ],
    [
      "as the server worked on them",
      ({ page }, options) => (page ? answering([], options) : Promise.reject(imageRequired())),
      0,
    ],
    [
      "as the server translated them, having read them for another reader",
      (_input, options) => answering([ERASED], options),
      0,
    ],
  ])("has the turns of pages stopped %s that the server didn't take", async (_, serve, left) => {
    const { dispatchMangaPort } = await load()
    translateMock.mockImplementation(async (_input, options) => unanswered(options))
    connect(dispatchMangaPort).translate("other")
    await vi.advanceTimersByTimeAsync(0)
    translateMock.mockImplementation(async (...call) => await serve(...call))
    const page = connect(dispatchMangaPort)
    for (const id of ["p1", "p2", "p3"]) page.translate(id)
    await vi.advanceTimersByTimeAsync(0)
    page.disconnect()

    translateMock.mockImplementation(async () => streamOf([ERASED, TRANSLATED, done(false)]))
    const next = connect(dispatchMangaPort)
    for (const id of ["n1", "n2", "n3", "n4"]) next.translate(id)
    await vi.advanceTimersByTimeAsync(0)
    expect(next.posted.filter(({ type }) => type === "result")).toHaveLength(left)
  })

  it("lets a picture on its way get there when the reader scrolls past its page", async () => {
    const { dispatchMangaPort } = await load()
    translateMock.mockImplementation(async (input: MangaTranslatePageInput) => {
      if (!input.page) throw imageRequired()
      await new Promise((resolve) => setTimeout(resolve, 3_000))
      return streamOf([ERASED, TRANSLATED, done(false)])
    })
    const page = connect(dispatchMangaPort)
    page.translate("p1")
    await vi.advanceTimersByTimeAsync(1_000)
    page.send({ type: "cancel", id: "p1", force: false })
    await vi.advanceTimersByTimeAsync(2_000)
    expect(page.typesOf("p1").at(-1)).toBe("result")
  })

  it("stops a page the reader restored, even while the server works on it", async () => {
    const { dispatchMangaPort } = await load()
    translateMock.mockImplementationOnce(async (_: unknown, options: { signal: AbortSignal }) =>
      pending(options),
    )
    const page = connect(dispatchMangaPort)
    page.translate("p1")
    await vi.advanceTimersByTimeAsync(0)

    page.send({ type: "cancel", id: "p1", force: true })
    await vi.advanceTimersByTimeAsync(0)

    const [, options] = translateMock.mock.calls[0] as Call
    expect(options.signal.aborted).toBe(true)
    expect(page.typesOf("p1")).toEqual(["working"])
  })

  it("never asks for a waiting page the reader scrolled away from", async () => {
    const { dispatchMangaPort } = await load()
    translateMock.mockImplementation(async () => streamOf([ERASED, TRANSLATED, done(false)]))
    const page = connect(dispatchMangaPort)
    for (const id of ["p1", "p2", "p3", "p4", "p5", "p6"]) page.translate(id)
    await vi.advanceTimersByTimeAsync(0)

    page.send({ type: "cancel", id: "p5", force: false })
    await vi.advanceTimersByTimeAsync(5_000)

    expect(sentInputs().map((input) => input.fingerprint.slice(-6))).toEqual([
      "p1.jpg",
      "p2.jpg",
      "p3.jpg",
      "p4.jpg",
      "p6.jpg",
    ])
  })

  // A long strip is made to fit a request, which takes a moment, and needs the whole bucket.
  it("keeps a page left as it was being prepared out of the others' way", async () => {
    const { dispatchMangaPort } = await load()
    translateMock.mockImplementation(async () => streamOf([ERASED, TRANSLATED, done(false)]))
    const page = connect(dispatchMangaPort)
    for (const id of ["p1", "p2", "p3", "p4"]) page.translate(id)
    await vi.advanceTimersByTimeAsync(0)

    let prepared: ((page: unknown) => void) | undefined
    prepareMock.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          prepared = resolve
        }),
    )
    page.translate("strip", 0)
    page.send({ type: "cancel", id: "strip", force: false })
    prepared!({ fingerprint: "strip", page: { kind: "image", data: "AAAA" }, pages: 4 })
    page.translate("p5")
    await vi.advanceTimersByTimeAsync(5_000)

    expect(page.typesOf("p5")).toContain("result")
    expect(page.typesOf("strip")).not.toContain("working")
  })

  it("stops every page of a tab that closed, whatever it was doing", async () => {
    const { dispatchMangaPort } = await load()
    translateMock.mockImplementation(async (_: unknown, options: { signal: AbortSignal }) =>
      pending(options),
    )
    const page = connect(dispatchMangaPort)
    for (const id of ["p1", "p2", "p3", "p4", "p5"]) page.translate(id)
    await vi.advanceTimersByTimeAsync(0)
    expect(sentInputs()).toHaveLength(4)

    page.disconnect()
    await vi.advanceTimersByTimeAsync(30_000)

    for (const [, options] of translateMock.mock.calls as Call[]) {
      expect(options.signal.aborted).toBe(true)
    }
    expect(sentInputs()).toHaveLength(4)
  })

  // Turned off, or jumped ahead, and then on to the next chapter: going on, they would be counted.
  it("also stops pages let go of before their tab closed, and no other tab's", async () => {
    const { dispatchMangaPort } = await load()
    translateMock.mockImplementation(async (_: unknown, options: { signal: AbortSignal }) =>
      pending(options),
    )
    const page = connect(dispatchMangaPort)
    const other = connect(dispatchMangaPort)
    for (const id of ["p1", "p2", "p3"]) page.translate(id)
    other.translate("o1")
    await vi.advanceTimersByTimeAsync(0)
    const aborted = () =>
      (translateMock.mock.calls as Call[]).map(([, options]) => options.signal.aborted)

    for (const id of ["p1", "p2"]) page.send({ type: "cancel", id, force: false })
    // The reader came back to this one.
    page.send({ type: "priority", id: "p2", priority: 0 })
    expect(aborted()).toEqual([false, false, false, false])

    page.disconnect()
    expect(aborted()).toEqual([true, true, true, false])
  })
})

describe("classifyMangaError", () => {
  it.each([
    [new ORPCError("UNAUTHORIZED", { status: 401 }), { code: "signedOut" }],
    [new ORPCError("MANGA_BETA_RESTRICTED", { status: 403 }), { code: "restricted" }],
    [new ORPCError("MANGA_IMAGE_REQUIRED", { status: 404 }), { code: "imageRequired" }],
    [new ORPCError("MANGA_IMAGE_REJECTED", { status: 422 }), { code: "rejected" }],
    [new ORPCError("MANGA_UNAVAILABLE", { status: 503 }), { code: "failed" }],
    [new ORPCError("BAD_REQUEST", { status: 400 }), { code: "badRequest" }],
    // A code this build doesn't know, with a status it does.
    [new ORPCError("MANGA_SOMETHING_NEW", { status: 429 }), { code: "failed" }],
    // Without the retry time, the bucket's own refill.
    [
      new ORPCError("MANGA_RATE_LIMITED", { status: 429 }),
      { code: "rateLimited", retryAfterMs: 5_000 },
    ],
    // Built-in AI's refusal says enough by its code.
    [
      new ORPCError("HOSTED_AI_QUOTA_EXHAUSTED", { status: 429 }),
      { code: "credit", resetAt: null },
    ],
    // The allowance's refusal without its data can't open the right dialog.
    [new ORPCError("MANGA_QUOTA_EXCEEDED", { status: 429 }), { code: "failed" }],
    [new TypeError("Failed to fetch"), { code: "failed" }],
  ])("reads %s by its code", async (error, failure) => {
    const { classifyMangaError } = await import("../translate")
    expect(classifyMangaError(error)).toEqual(failure)
  })
})
