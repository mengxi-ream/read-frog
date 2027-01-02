// @vitest-environment jsdom
import type { PageOnScreen } from "../reader-waits"
import type { MangaPageRead, MangaPageResult } from "@/utils/manga/protocol"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { ReaderWaits } from "../reader-waits"

const { sendMessageMock } = vi.hoisted(() => ({
  sendMessageMock: vi.fn<(type: string, data: MangaPageRead) => Promise<void>>(async () => {}),
}))

vi.mock("@/utils/message", () => ({ sendMessage: sendMessageMock }))

const SITE = { ruleId: "manga-test", adapted: false, pagePerAddress: false }
const TEXTLESS: MangaPageResult = {
  width: 800,
  height: 1200,
  patches: [],
  blocks: [],
  cached: false,
}
const TRANSLATED: MangaPageResult = {
  ...TEXTLESS,
  patches: [
    { x: 0, y: 0, width: 9, height: 9, mediaType: "image/webp", data: "AAAA", blockIds: [0] },
  ],
  blocks: [
    {
      id: 0,
      box: [0, 0, 9, 9],
      angle: 0,
      vertical: false,
      lineCount: 1,
      bubble: null,
      textColor: "black",
      outline: false,
      text: "你好",
    },
  ],
}
const SHOWN: Partial<PageOnScreen> = { status: "done", result: TRANSLATED }

const WINDOW_HEIGHT = 900
let pages: Map<string, PageOnScreen>
let visibility: DocumentVisibilityState
const waits = new ReaderWaits(() => ({ site: SITE, pages }))

/** A page at `top` in the window, as its reader shows it, with nothing done for it yet. */
function put(name: string, state: Partial<PageOnScreen> = {}, top = 0, height = 900) {
  // A canvas counts as loaded.
  const element = document.createElement("canvas")
  element.getBoundingClientRect = () => new DOMRect(0, top, 600, height)
  const page: PageOnScreen = {
    element,
    status: "idle",
    waitingSince: null,
    skipped: false,
    askedAhead: false,
    result: null,
    ...state,
  }
  pages.set(name, page)
  return page
}

/** The reader turns to a page, and has none of the others before them. */
function turnTo(name: string, state: Partial<PageOnScreen> = {}) {
  pages = new Map()
  return put(name, state)
}

/** Pages are looked at each quarter of a second: a wait is known to that. */
const pass = (ms: number) => vi.advanceTimersByTime(ms)

/** What was reported since the last time: what was waited for, how long, and how it ended. */
function told() {
  const reads = sendMessageMock.mock.calls.map(([, { why, seconds, end }]) => [why, seconds, end])
  sendMessageMock.mockClear()
  return reads
}

/** Manga translation is on, and the reader past the pages that were there as it came on. */
function readOn() {
  waits.start(performance.now())
  turnTo("first", SHOWN)
  pass(2000)
  told()
}

beforeEach(() => {
  vi.useFakeTimers()
  sendMessageMock.mockClear()
  pages = new Map()
  visibility = "visible"
  vi.spyOn(document, "visibilityState", "get").mockImplementation(() => visibility)
  vi.stubGlobal("innerWidth", 1200)
  vi.stubGlobal("innerHeight", WINDOW_HEIGHT)
})

afterEach(() => {
  waits.stop()
  vi.useRealTimers()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe("what a page was waited for", () => {
  it("tells one that was looked ahead at from one that was asked for only on screen", () => {
    readOn()
    turnTo("ready", { ...SHOWN, askedAhead: true })
    pass(1000)
    const late = turnTo("late")
    pass(500)
    late.status = "working"
    pass(2500)
    Object.assign(late, SHOWN)
    pass(1000)
    const working = turnTo("working", { status: "working", askedAhead: true })
    pass(1000)
    Object.assign(working, SHOWN)
    pass(1000)
    expect(told()).toEqual([
      ["ready", 0, "translated"],
      ["late", 3, "translated"],
      ["working", 1, "translated"],
    ])
  })

  it("goes by how a page was asked for, not by what it says before or after", () => {
    readOn()
    // Nothing came of looking ahead, and it was asked for and answered from one look to the next.
    const refused = turnTo("refused", { askedAhead: true })
    pass(1000)
    Object.assign(refused, SHOWN, { askedAhead: false })
    pass(1000)
    // The reader turned away from it, and back once it was done.
    const back = turnTo("back", { status: "working", askedAhead: true })
    pass(2000)
    Object.assign(back, SHOWN, { askedAhead: false })
    pass(1000)
    expect(told()).toEqual([
      ["late", 1, "translated"],
      ["working", 2, "translated"],
    ])
  })

  it("names the line for the rate where a page stood in it before the reader", () => {
    readOn()
    const page = turnTo("page", { status: "queued", askedAhead: true })
    pass(4000)
    page.status = "working"
    pass(2000)
    Object.assign(page, SHOWN)
    pass(250)
    turnTo("left in the line", { status: "queued", askedAhead: true })
    pass(1000)
    turnTo("next", SHOWN)
    pass(5000)
    expect(told()).toEqual([
      ["queued", 6, "translated"],
      ["ready", 0, "translated"],
      ["queued", 1, "left"],
    ])
  })

  it("keeps those apart that were there as it came on, from the moment it was asked to", () => {
    const first = put("first", { status: "working" })
    const beside = put("beside", { status: "working" }, 450)
    waits.start(performance.now() - 750)
    pass(500)
    const soon = put("there a moment later", { status: "working" })
    pass(500)
    const late = put("come late", { status: "working" })
    pass(2000)
    for (const page of [first, beside, soon, late]) Object.assign(page, SHOWN)
    pass(1000)
    expect(told()).toEqual([
      ["opening", 4, "translated"],
      ["opening", 4, "translated"],
      ["opening", 2.5, "translated"],
      ["late", 2, "translated"],
    ])
  })

  it("says whether the server had the translation already", () => {
    readOn()
    turnTo("page", { ...SHOWN, result: { ...TRANSLATED, cached: true } })
    pass(1000)
    expect(sendMessageMock.mock.calls).toEqual([
      [
        "reportMangaPageRead",
        { ...SITE, why: "ready", seconds: 0, end: "translated", cached: true },
      ],
    ])
  })
})

describe("how a page's wait ends", () => {
  it("tells of a page with nothing to translate, and of one that failed, as what they are", () => {
    readOn()
    turnTo("empty", { result: TEXTLESS })
    pass(1000)
    const failed = turnTo("failed", { status: "working" })
    pass(2000)
    failed.status = "failed"
    pass(1000)
    expect(told()).toEqual([
      ["ready", 0, "empty"],
      ["late", 2, "failed"],
    ])
  })

  it("has a page left once the reader has been away from it for a while", () => {
    readOn()
    const page = turnTo("page", { status: "working" })
    pass(1000)
    turnTo("next", SHOWN)
    pass(3000)
    // Back in time, it is waited for on.
    pages = new Map([["page", page]])
    pass(1000)
    pages = new Map()
    pass(4750)
    expect(told()).toEqual([["ready", 0, "translated"]])
    pass(500)
    expect(told()).toEqual([["late", 2, "left"]])
    // It counts once, however often the reader comes back.
    pages = new Map([["page", Object.assign(page, SHOWN)]])
    pass(5000)
    expect(told()).toEqual([])
  })

  it("has those left that the reader waits for as they leave the site's page", () => {
    readOn()
    turnTo("page", { status: "working" })
    pass(2250)
    window.dispatchEvent(new Event("pagehide"))
    expect(told()).toEqual([["late", 2, "left"]])
  })

  it("says nothing of a page that is waited for as it goes off, but of those left before", () => {
    readOn()
    turnTo("left", { status: "working" })
    pass(1000)
    turnTo("page", { status: "working" })
    pass(1000)
    waits.stop()
    pass(10_000)
    expect(told()).toEqual([["late", 1, "left"]])
  })
})

describe("what counts as having a page before one", () => {
  it("passes over pages that the reader went past, and pictures that are no page", () => {
    readOn()
    turnTo("past", SHOWN)
    pass(250)
    const advert = turnTo("advert", { status: "working" })
    pass(2000)
    advert.skipped = true
    pass(250)
    pages = new Map()
    pass(10_000)
    expect(told()).toEqual([])
  })

  it("holds nothing against a page that the reader only went past before they read it", () => {
    readOn()
    turnTo("past")
    pass(250)
    turnTo("first", SHOWN)
    pass(5000)
    turnTo("past", { ...SHOWN, askedAhead: true })
    pass(1000)
    expect(told()).toEqual([["ready", 0, "translated"]])
  })

  it("starts with a quarter of a page, or with half a window of a long one", () => {
    readOn()
    pages = new Map()
    const next = put("next", { status: "working" }, 700)
    const strip = put("strip", { status: "working" }, 500, 12_000)
    pass(3000)
    next.element.getBoundingClientRect = () => new DOMRect(0, 600, 600, 900)
    strip.element.getBoundingClientRect = () => new DOMRect(0, 400, 600, 12_000)
    pass(2000)
    for (const page of [next, strip]) Object.assign(page, SHOWN)
    pass(250)
    expect(told()).toEqual([
      ["late", 2, "translated"],
      ["late", 2, "translated"],
    ])
  })

  it("counts no time without the site's picture, nor with the tab behind another", () => {
    readOn()
    const unloaded = document.createElement("img")
    const page = turnTo("page", { waitingSince: 1 })
    pass(3000)
    const { element } = page
    unloaded.getBoundingClientRect = () => element.getBoundingClientRect()
    Object.assign(page, { waitingSince: null, element: unloaded })
    pass(3000)
    page.element = element
    pass(1000)
    visibility = "hidden"
    pass(3000)
    visibility = "visible"
    pass(1000)
    Object.assign(page, SHOWN)
    pass(250)
    expect(told()).toEqual([["late", 2, "translated"]])
  })

  it("counts no more than a second for a time that the computer slept", () => {
    readOn()
    const page = turnTo("page", { status: "working" })
    pass(1000)
    const now = performance.now.bind(performance)
    vi.spyOn(performance, "now").mockImplementation(() => now() + 3_600_000)
    pass(250)
    Object.assign(page, SHOWN)
    pass(250)
    expect(told()).toEqual([["late", 2, "translated"]])
  })
})
