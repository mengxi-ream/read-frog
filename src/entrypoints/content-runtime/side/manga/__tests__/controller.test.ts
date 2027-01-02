// @vitest-environment jsdom
import type { MangaBlock, MangaUsage } from "@read-frog/api-contract"
import type { Size } from "../page-geometry"
import type { Config } from "@/types/config/config"
import type {
  MangaPageRead,
  MangaPageResult,
  MangaPortRequest,
  MangaPortResponse,
  MangaSourceRequest,
  MangaTabChange,
  MangaTabMemory,
} from "@/utils/manga/protocol"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { fakeBrowser } from "wxt/testing/fake-browser"
import { DEFAULT_CONFIG } from "@/utils/constants/config"
import {
  MANGA_CANVAS_DRAWN_EVENT,
  MANGA_CANVAS_HURRY_EVENT,
  MANGA_PAGE_READIED_EVENT,
  MANGA_PLACE_HURRY_EVENT,
  MANGA_READY_PAGE_EVENT,
  MANGA_READY_PAGES_ASK_EVENT,
} from "@/utils/manga/canvas-protocol"
import { changeMangaTabMemory, EMPTY_MANGA_TAB_MEMORY } from "@/utils/manga/tab-memory"
import { setupUrlChangeListener } from "../../../host/listen"

const {
  sendMessageMock,
  toastAddMock,
  lookMock,
  captureMock,
  trailMock,
  leavePictureMock,
  setNearMock,
  planMock,
  buyableMock,
  drawing,
} = vi.hoisted(() => ({
  sendMessageMock: vi.fn<(type: string, data?: unknown) => Promise<unknown>>(),
  toastAddMock: vi.fn<(toast: { id?: string }) => void>(),
  lookMock: vi.fn<(element: Element) => { key: string | null } | null>(),
  captureMock: vi.fn<(element: Element, after: string | null) => Promise<unknown>>(),
  trailMock: vi.fn<() => boolean>(),
  leavePictureMock: vi.fn<(element: Element) => boolean>(),
  setNearMock: vi.fn<(element: Element, near: boolean) => void>(),
  planMock: vi.fn<() => Promise<{ plan: string } | null>>(),
  buyableMock: vi.fn<(pack: string) => Promise<boolean>>(),
  /** How long it takes to draw a translation. */
  drawing: { ms: 0 },
}))

vi.mock("@/utils/message", () => ({ sendMessage: sendMessageMock }))

vi.mock("@/utils/hosted-ai/upgrade-plan", () => ({ getBuiltInAiUpgradePlan: planMock }))

vi.mock("@/utils/credit-packs", () => ({ canBuyCreditPack: buyableMock }))

vi.mock("@/components/ui/base-ui/toast", () => ({
  toastManager: { add: toastAddMock, close: () => {} },
}))

// Every address is a reading page but a title page. A page its translation is beside isn't found.
/** The site's rule: which pictures are its pages. */
const IMAGE_SELECTOR = ".page:not(.crowded)"
let imageSelector = IMAGE_SELECTOR
/** The site's rule: its pages are read as they lie, from right to left where this finds something. */
let rightToLeft: string | null = null
/** The site's rule: what its reader hides the pages with that are beside those it shows. */
let curtain: string | null = null
/** The site's rule: its link to the next page. */
let nextPage: string | null = null
/** The site's rule: what is in the address of its list of pages. */
let pageList: string | null = null
/** The site's rule: what is in the address of a picture that is no page. */
let ignoreSources: string[] = []
/** The site's rule: its pages are drawn on canvases, or cut into strips. */
let isDrawn = false
/** What the reader's list of the sites translated as they open has for an address. */
let listedAs: (url: string) => string[] = () => []

vi.mock("@/utils/manga/site", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/utils/manga/site")>()),
  getAutoTranslatePatterns: (_config: unknown, url: string) => listedAs(url),
  getMangaSite: (_config: unknown, url: string) =>
    new URL(url).pathname === "/title"
      ? null
      : {
          ruleIds: ["manga-test"],
          imageSelector,
          canvas: isDrawn,
          strips: isDrawn,
          rightToLeft,
          holder: null,
          curtain,
          nextPage,
          pageList,
          ignoreSources,
        },
}))

/** Whether an element has its picture, as far as the tests say. */
const hasPicture = (element: Element) =>
  !element.hasAttribute("data-loading") &&
  (!(element instanceof HTMLImageElement) || element.hasAttribute("src"))

vi.mock("../capture", async (importOriginal) => {
  const original = await importOriginal<typeof import("../capture")>()
  return {
    ...original,
    isLoaded: (element: Element) => hasPicture(element),
    lookAtPage: lookMock,
    shownKey: (element: HTMLElement) =>
      element instanceof HTMLCanvasElement
        ? (lookMock(element)?.key ?? null)
        : original.pageKey(element),
    captureMangaPage: captureMock,
  }
})

vi.mock("../overlay", () => ({
  MangaPageOverlay: class {
    readonly barSlot = document.createElement("div")
    hasResult = false
    trail = trailMock
    constructor(readonly element: Element) {}
    get screenRect() {
      return this.element.getBoundingClientRect()
    }
    align() {}
    followScroll() {}
    leavePicture() {
      return leavePictureMock(this.element)
    }
    setBar() {}
    setCovered() {}
    setFramed() {}
    setNear(near: boolean) {
      setNearMock(this.element, near)
    }
    setResult(prepared: unknown) {
      this.hasResult = prepared !== null
    }
    showOriginal(original: boolean) {
      this.element.toggleAttribute("data-original", original)
    }
    destroy() {}
  },
}))

vi.mock("../render", async (importOriginal) => ({
  drawsAnything: (await importOriginal<typeof import("../render")>()).drawsAnything,
  prepareMangaPage: async () => {
    if (drawing.ms > 0) await new Promise((resolve) => setTimeout(resolve, drawing.ms))
    return { width: 1, height: 1, patches: [], texts: [] }
  },
  releaseMangaPage: () => {},
}))

const USAGE: MangaUsage = {
  plan: "pro",
  limitPages: 500,
  usedPages: 12,
  remainingPages: 488,
  resetAt: "2027-01-01T00:00:00.000Z",
  rate: { burst: 4, refillMs: 5_000 },
}

const BLOCK: MangaBlock = {
  id: 0,
  box: [100, 100, 200, 160],
  angle: 0,
  vertical: false,
  lineCount: 1,
  bubble: null,
  textColor: "black",
  outline: false,
  text: "你好",
}

const PAGE_RESULT: MangaPageResult = {
  width: 800,
  height: 1200,
  patches: [
    {
      x: 100,
      y: 100,
      width: 100,
      height: 60,
      mediaType: "image/webp",
      data: "AAAA",
      blockIds: [0],
    },
  ],
  blocks: [BLOCK],
  cached: false,
}

type FileSource = Extract<MangaSourceRequest, { kind: "bytes" }>

const PICTURE_SOURCE = {
  kind: "url",
  page: "https://manga.example",
  referrer: "https://manga.example/c1",
} as const
const REFUSED = { kind: "unreadable", reason: "refused", status: 403 } as const
const UNREADABLE = { kind: "unreadable", reason: "unusable", status: null } as const

const CONFIG: Config = {
  ...DEFAULT_CONFIG,
  siteIntros: { ...DEFAULT_CONFIG.siteIntros, enabled: false },
}

// ------------------------------------------------------------------ the page and its observers

const PAGE_HEIGHT = 1200
/** As wide as a page and this high, a strip counts as five. */
const STRIP_HEIGHT = 12_000

let visibleCallback: IntersectionObserverCallback | null = null
let nearCallback: IntersectionObserverCallback | null = null

/** Tells only of what it was given to watch, as the browser does. */
class FakeIntersectionObserver {
  private readonly targets = new Set<Element>()
  constructor(callback: IntersectionObserverCallback, options?: IntersectionObserverInit) {
    const tell: IntersectionObserverCallback = (entries, observer) => {
      const watched = entries.filter(({ target }) => this.targets.has(target))
      if (watched.length > 0) callback(watched, observer)
    }
    if (options?.threshold) visibleCallback = tell
    else nearCallback = tell
  }
  observe(target: Element) {
    this.targets.add(target)
  }
  unobserve(target: Element) {
    this.targets.delete(target)
  }
  disconnect() {
    this.targets.clear()
  }
}

class FakeResizeObserver {
  observe() {}
  unobserve() {}
  disconnect() {}
}

function pages() {
  return [...document.querySelectorAll<HTMLElement>(".page")]
}

function numberIn(address: string) {
  return Number(address.match(/(\d+)\.jpg$/)?.[1])
}

function numberOf(picture: HTMLElement) {
  return numberIn((picture as HTMLImageElement).src)
}

function pageOf(index: number) {
  return pages().find((page) => numberOf(page) === index)!
}

/** Puts pages at the end of the document that belong between the others. */
function shuffle() {
  for (const at of [1, 5, 7]) document.body.append(pages()[at]!)
}

function addPage(index: number) {
  const image = document.createElement("img")
  image.className = "page"
  image.setAttribute("src", `https://manga.example/c1/${index}.jpg`)
  document.body.append(image)
}

/** A chapter of `count` pages, one under the other. */
function chapter(count: number, height = PAGE_HEIGHT) {
  document.body.replaceChildren()
  for (let index = 1; index <= count; index++) addPage(index)
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (
    this: HTMLElement,
  ) {
    const index = pages().indexOf(this)
    if (index === -1) return new DOMRect()
    const top = index * height - scrollTop
    return {
      x: 0,
      y: top,
      top,
      left: 0,
      right: 800,
      bottom: top + height,
      width: 800,
      height,
    } as DOMRect
  })
  const whenLoaded = (size: number) =>
    function (this: HTMLImageElement) {
      return hasPicture(this) ? size : 0
    }
  const picture = HTMLImageElement.prototype
  vi.spyOn(picture, "naturalWidth", "get").mockImplementation(whenLoaded(800))
  vi.spyOn(picture, "naturalHeight", "get").mockImplementation(whenLoaded(height))
  // jsdom loads no picture.
  vi.spyOn(picture, "complete", "get").mockImplementation(function (this: HTMLImageElement) {
    return !this.hasAttribute("data-loading") || this.hasAttribute("data-blocked")
  })
}

/** Each page lies so far from page 1 for every number it is after it, wherever it is in the document. */
function layOut(across: number, down: number) {
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (
    this: HTMLElement,
  ) {
    if (!pages().includes(this)) return new DOMRect()
    const after = numberOf(this) - 1
    return new DOMRect(after * across, after * down - scrollTop, 800, PAGE_HEIGHT)
  })
}

/** Has the page's elements measure as `change` makes of what they did. */
function measuring(change: (element: HTMLElement, rect: DOMRect) => DOMRect) {
  const rects = vi.spyOn(HTMLElement.prototype, "getBoundingClientRect")
  const measure = rects.getMockImplementation()!
  rects.mockImplementation(function (this: HTMLElement) {
    return change(this, measure.call(this))
  })
}

/** Has the pictures be as large, by themselves, as `change` makes of what they were. */
function measuringOwn(change: (image: HTMLImageElement, size: Size) => Size) {
  const picture = HTMLImageElement.prototype
  const ownWidth = vi.spyOn(picture, "naturalWidth", "get")
  const ownHeight = vi.spyOn(picture, "naturalHeight", "get")
  const [width, height] = [ownWidth, ownHeight].map((own) => own.getMockImplementation()!)
  const sizeOf = (image: HTMLImageElement) =>
    change(image, { width: width!.call(image), height: height!.call(image) })
  ownWidth.mockImplementation(function (this: HTMLImageElement) {
    return sizeOf(this).width
  })
  ownHeight.mockImplementation(function (this: HTMLImageElement) {
    return sizeOf(this).height
  })
}

/** A chapter on canvases, each showing the picture of `keys`, or nothing yet for null. */
function canvasChapter(keys: (string | null)[]) {
  isDrawn = true
  document.body.replaceChildren()
  for (const key of keys) {
    const canvas = canvasPage()
    document.body.append(canvas)
    if (key === null) canvas.setAttribute("data-loading", "")
    else canvas.setAttribute("data-key", key)
  }
  captureMock.mockImplementation(async (element) => ({
    kind: "source",
    method: "pixels",
    source: { kind: "bytes", base64: element.getAttribute("data-key") },
  }))
}

function canvasPage() {
  const canvas = document.createElement("canvas")
  canvas.className = "page"
  return canvas
}

/** The reader drew `key` on a canvas, as the recorder reports it. */
function drawOn(index: number, key: string) {
  const canvas = pages()[index - 1]!
  canvas.removeAttribute("data-loading")
  canvas.setAttribute("data-key", key)
  canvas.dispatchEvent(new CustomEvent(MANGA_CANVAS_DRAWN_EVENT, { bubbles: true }))
}

let visibility: DocumentVisibilityState = "visible"

/** The reader goes to another tab, or comes to this one. */
function look(state: DocumentVisibilityState) {
  visibility = state
  document.dispatchEvent(new Event("visibilitychange"))
}

let scrollTop = 0

/** The browser says what is in the window: page `index`, or none, or all of a stack. */
function seeOnly(index: number | "all" | null) {
  const entries = pages().map((target, position) => {
    const onScreen = index === "all" || position + 1 === index
    return {
      target,
      isIntersecting: onScreen,
      intersectionRect: onScreen ? { width: 800, height: 800 } : { width: 0, height: 0 },
    } as unknown as IntersectionObserverEntry
  })
  visibleCallback?.(entries, {} as IntersectionObserver)
}

/** The reader scrolled to page `index` (1-based): it fills the screen. */
function scrollTo(index: number) {
  scrollTop = (index - 1) * PAGE_HEIGHT
  seeOnly(index)
  nearCallback?.(
    pages().map(
      (target, position) =>
        ({
          target,
          isIntersecting: Math.abs(position - (index - 1)) <= 2,
        }) as unknown as IntersectionObserverEntry,
    ),
    {} as IntersectionObserver,
  )
}

// ------------------------------------------------------------------ the background's end of the port

let posted: MangaPortRequest[] = []
let toPage: ((message: MangaPortResponse) => void) | null = null
let disconnectPort: (() => void) | null = null
/** Ports opened, and what the page closed of them. */
let ports: { closed: boolean }[] = []
/** What `postMessage` does with a message: throws where the port can't take it. */
let onPost: () => void = () => {}

function translations() {
  return posted.filter(
    (message): message is Extract<MangaPortRequest, { type: "translate" }> =>
      message.type === "translate",
  )
}

function jobOf(pageIndex: number) {
  return translations()
    .filter(({ source }) => source.kind === "url" && numberIn(source.url) === pageIndex)
    .at(-1)!.id
}

function answer(message: MangaPortResponse) {
  toPage!(message)
}

/** The numbers of the pages sent, in order. */
function sentPages() {
  return translations().map(({ source }) => (source.kind === "url" ? numberIn(source.url) : null))
}

/** The keys of the canvas pages sent, in order. */
function sentKeys() {
  return translations().map(({ source }) => (source.kind === "bytes" ? source.base64 : null))
}

function jobOfKey(key: string) {
  return translations()
    .filter(({ source }) => source.kind === "bytes" && source.base64 === key)
    .at(-1)!.id
}

/** What the tab remembers, as the background keeps it. */
let tabMemory: MangaTabMemory

const HERE = window.location.hostname
const ON_HERE: MangaTabMemory = { on: HERE, ranOut: false, off: [] }
const RAN_OUT: MangaTabMemory = { on: null, ranOut: true, off: [] }
const LISTED = [`*.${HERE}`]

/** What came of it on another page in the tab: of this site, or of `host`, which is on the list. */
function inTab(kind: MangaTabChange["kind"], host = HERE) {
  const patterns = host === HERE ? listedAs(window.location.href) : [host]
  tabMemory = changeMangaTabMemory(tabMemory, { kind, host, listedAs: patterns })
}

/** The background's answers, with `allowed` for whether the account may. */
function answerAccess(allowed: () => boolean | Promise<boolean>) {
  const other = sendMessageMock.getMockImplementation()!
  sendMessageMock.mockImplementation(async (type, data) =>
    type === "getMangaAccess" ? await allowed() : await other(type, data),
  )
}

/** What was told of the pages read: what each was waited for, and for how long. */
function toldReads() {
  return sendMessageMock.mock.calls
    .filter(([type]) => type === "reportMangaPageRead")
    .map(([, data]) => data as MangaPageRead)
    .map(({ why, seconds, end }) => [why, seconds, end])
}

const controllers: { dispose: () => void }[] = []

async function load() {
  const { MangaController } = await import("../controller")
  const controller = new MangaController()
  controllers.push(controller)
  controller.setConfig(CONFIG)
  await vi.advanceTimersByTimeAsync(0)
  return controller
}

/** Of each page, what its eye says and whether the site's own picture shows. */
function originals(controller: Awaited<ReturnType<typeof load>>) {
  return [
    controller.getSnapshot().pages.map(({ original }) => original),
    pages().map((page) => page.hasAttribute("data-original")),
  ]
}

function statuses(controller: { getSnapshot: () => { pages: readonly { status: string }[] } }) {
  return controller.getSnapshot().pages.map((page) => page.status)
}

beforeEach(() => {
  vi.useFakeTimers()
  vi.resetModules()
  fakeBrowser.reset()
  visibility = "visible"
  vi.spyOn(document, "visibilityState", "get").mockImplementation(() => visibility)
  scrollTop = 0
  imageSelector = IMAGE_SELECTOR
  rightToLeft = null
  curtain = null
  nextPage = null
  pageList = null
  ignoreSources = []
  isDrawn = false
  listedAs = () => []
  posted = []
  toPage = null
  disconnectPort = null
  ports = []
  onPost = () => {}
  tabMemory = EMPTY_MANGA_TAB_MEMORY
  drawing.ms = 0
  visibleCallback = null
  nearCallback = null
  vi.stubGlobal("IntersectionObserver", FakeIntersectionObserver)
  vi.stubGlobal("ResizeObserver", FakeResizeObserver)
  sendMessageMock.mockReset()
  sendMessageMock.mockImplementation(async (type, data) => {
    if (type === "getMangaAccess") return true
    if (type === "getMangaTabMemory") return tabMemory
    if (type === "changeMangaTabMemory") {
      tabMemory = changeMangaTabMemory(tabMemory, data as MangaTabChange)
    }
    if (type === "fetchMangaUsage") return { kind: "ok", usage: USAGE }
    return undefined
  })
  toastAddMock.mockReset()
  trailMock.mockReset()
  trailMock.mockReturnValue(false)
  leavePictureMock.mockReset()
  leavePictureMock.mockReturnValue(false)
  setNearMock.mockReset()
  planMock.mockReset()
  buyableMock.mockReset()
  lookMock.mockReset()
  lookMock.mockImplementation((element) => {
    if (!hasPicture(element)) return null
    return { key: element.getAttribute("data-key") ?? `img:${element.getAttribute("src")}` }
  })
  captureMock.mockReset()
  captureMock.mockImplementation(async (element) => ({
    kind: "source",
    method: "address",
    source: { ...PICTURE_SOURCE, url: element.getAttribute("src") },
  }))
  vi.spyOn(fakeBrowser.runtime, "connect").mockImplementation(() => {
    const onMessage: ((message: MangaPortResponse) => void)[] = []
    const onDisconnect: (() => void)[] = []
    const state = { closed: false }
    ports.push(state)
    toPage = (message) => {
      for (const listener of onMessage) listener(message)
    }
    disconnectPort = () => {
      for (const listener of onDisconnect) listener()
    }
    return {
      name: "manga",
      postMessage: (message: MangaPortRequest) => {
        onPost()
        // A port the browser closed takes what is written to it, and it goes nowhere.
        if (!state.closed) posted.push(message)
      },
      onMessage: {
        addListener: (listener: (message: MangaPortResponse) => void) => onMessage.push(listener),
      },
      onDisconnect: { addListener: (listener: () => void) => onDisconnect.push(listener) },
      disconnect: () => {
        state.closed = true
      },
    } as never
  })
  document.elementsFromPoint = () => []
  chapter(10)
})

afterEach(() => {
  // A controller left running would scan the next test's pages and post to its port.
  for (const controller of controllers.splice(0)) controller.dispose()
  window.history.replaceState(null, "", "/")
  vi.useRealTimers()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  document.body.replaceChildren()
  document.body.removeAttribute("class")
  Reflect.deleteProperty(document, "elementsFromPoint")
})

describe("following the reader", () => {
  it("translates the page on screen first, then the next four", async () => {
    const controller = await load()
    scrollTo(1)
    await controller.turnOn("button")
    await vi.advanceTimersByTimeAsync(0)

    expect(translations().map((message) => [message.source, message.priority])).toEqual([
      [expect.objectContaining({ url: "https://manga.example/c1/1.jpg" }), 0],
      [expect.objectContaining({ url: "https://manga.example/c1/2.jpg" }), 2],
      [expect.objectContaining({ url: "https://manga.example/c1/3.jpg" }), 3],
      [expect.objectContaining({ url: "https://manga.example/c1/4.jpg" }), 4],
      [expect.objectContaining({ url: "https://manga.example/c1/5.jpg" }), 5],
    ])
    expect(
      translations().every((message) => message.targetLanguage === CONFIG.language.targetCode),
    ).toBe(true)
  })

  // Of pages put together here, those ahead may be ready first, and would take all the tokens.
  it("sends none ahead before those on screen, nor one that is past or gone by then", async () => {
    const controller = await load()
    const capture = captureMock.getMockImplementation()!
    const read = new Map<Element, () => void>()
    captureMock.mockImplementation(async (element, after) => {
      if (pages().indexOf(element as HTMLElement) % 6 === 0) {
        await new Promise<void>((resolve) => read.set(element, resolve))
      }
      return capture(element, after)
    })
    scrollTo(1)
    await controller.turnOn("button")
    await vi.advanceTimersByTimeAsync(400)
    expect(sentPages()).toEqual([])

    scrollTo(7)
    await vi.advanceTimersByTimeAsync(500)
    read.get(pages()[0]!)!()
    await vi.advanceTimersByTimeAsync(0)
    expect(sentPages()).toEqual([])
    pages()[7]!.remove()
    await vi.advanceTimersByTimeAsync(300)
    read.get(pages()[6]!)!()
    await vi.advanceTimersByTimeAsync(0)
    expect(sentPages()).toEqual([7])
    await vi.advanceTimersByTimeAsync(500)
    expect(sentPages()).toEqual([7, 9, 10])
  })

  // It turns on by itself as the next chapter opens, before the browser has told of any page.
  it("sends none below the window before it is known what is in it", async () => {
    const controller = await load()
    await controller.turnOn("restore")
    await vi.advanceTimersByTimeAsync(300)
    expect(sentPages()).toEqual([])
    seeOnly(1)
    await vi.advanceTimersByTimeAsync(500)
    expect(sentPages()).toEqual([1, 2, 3, 4, 5])
  })

  // A site that shows its pages once they have loaded, and the first one never does.
  it("sends them after a few seconds all the same when nothing in it shows", async () => {
    const controller = await load()
    await controller.turnOn("button")
    await vi.advanceTimersByTimeAsync(4_900)
    expect(sentPages()).toEqual([])
    await vi.advanceTimersByTimeAsync(1_100)
    expect(sentPages()).toEqual([2, 3, 4, 5])

    // Counted anew once one was on screen.
    scrollTo(5)
    await vi.advanceTimersByTimeAsync(500)
    expect(sentPages()).toEqual([2, 3, 4, 5, 6, 7, 8, 9])
    seeOnly(null)
    scrollTop = 0
    pages()[9]!.dispatchEvent(new Event("load"))
    controller.turnOff()
    await controller.turnOn("button")
    await vi.advanceTimersByTimeAsync(4_900)
    expect(sentPages()).toHaveLength(8)
  })

  it("waits for one as long again after the reader was where there is none", async () => {
    const controller = await load()
    await controller.turnOn("button")
    await vi.advanceTimersByTimeAsync(3_000)
    scrollTop = pages().length * PAGE_HEIGHT
    await vi.advanceTimersByTimeAsync(3_000)
    scrollTop = 0
    pages()[9]!.dispatchEvent(new Event("load"))
    await vi.advanceTimersByTimeAsync(4_900)
    expect(sentPages()).toEqual([])
  })

  it("goes on to the next pages as soon as the picture of one translated before is back", async () => {
    const controller = await load()
    scrollTo(1)
    await controller.turnOn("button")
    await vi.advanceTimersByTimeAsync(0)
    for (const index of [1, 2, 3, 4, 5]) {
      answer({ type: "result", id: jobOf(index), result: PAGE_RESULT })
    }
    // Some sites make each page anew as the reader comes to it.
    const anew = pages()[4]!.cloneNode() as HTMLElement
    anew.setAttribute("data-loading", "")
    pages()[4]!.replaceWith(anew)
    scrollTo(5)
    await vi.advanceTimersByTimeAsync(250)
    scrollTo(5)
    await vi.advanceTimersByTimeAsync(1_000)
    expect(sentPages()).toEqual([1, 2, 3, 4, 5])
    anew.removeAttribute("data-loading")
    anew.dispatchEvent(new Event("load"))
    await vi.advanceTimersByTimeAsync(0)
    expect(sentPages()).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9])
  })

  it("goes on with the next pages while the reader is at an advert that never comes", async () => {
    addPage(0)
    const advert = pages().at(-1)!
    for (const name of ["data-loading", "data-blocked"]) advert.setAttribute(name, "")
    pages()[2]!.after(advert)
    measuring((element, rect) => (element === advert ? new DOMRect(0, rect.y, 24, 24) : rect))
    const controller = await load()
    scrollTo(1)
    await controller.turnOn("button")
    await vi.advanceTimersByTimeAsync(0)
    expect(sentPages()).toEqual([1, 2, 3, 4, 5])
    scrollTo(4)
    await vi.advanceTimersByTimeAsync(1_000)
    expect(sentPages()).toEqual([1, 2, 3, 4, 5, 6, 7])
  })

  it("sends none ahead that loads while those on screen are still being read", async () => {
    for (const page of pages().slice(2)) page.setAttribute("data-loading", "")
    const controller = await load()
    const capture = captureMock.getMockImplementation()!
    const read: (() => void)[] = []
    captureMock.mockImplementation(async (element, after) => {
      if (pages().indexOf(element as HTMLElement) < 2) {
        await new Promise<void>((resolve) => read.push(resolve))
      }
      return capture(element, after)
    })
    seeOnly("all")
    visibleCallback!(
      pages()
        .slice(2)
        .map((target) => ({ target, intersectionRect: { width: 0, height: 0 } }) as never),
      {} as IntersectionObserver,
    )
    await controller.turnOn("button")
    await vi.advanceTimersByTimeAsync(0)
    pages()[2]!.removeAttribute("data-loading")
    pages()[2]!.dispatchEvent(new Event("load"))
    await vi.advanceTimersByTimeAsync(1_000)
    read[0]!()
    await vi.advanceTimersByTimeAsync(1_000)
    expect(sentPages()).toEqual([1])
    read[1]!()
    await vi.advanceTimersByTimeAsync(0)
    expect(sentPages()).toEqual([1, 2, 3])
  })

  it("lets go of its pages when the reader jumps ahead, and shows one that comes all the same", async () => {
    const controller = await load()
    scrollTo(1)
    await controller.turnOn("button")
    await vi.advanceTimersByTimeAsync(0)
    answer({ type: "working", id: jobOf(1) })
    answer({ type: "queued", id: jobOf(2), startsAt: Date.now() + 5_000 })

    scrollTo(7)
    await vi.advanceTimersByTimeAsync(500)

    // Page 1 was sent: whether it goes on is for the background to say.
    const cancels = posted.filter((message) => message.type === "cancel")
    expect(cancels).toEqual([
      { type: "cancel", id: jobOf(1), force: false },
      { type: "cancel", id: jobOf(2), force: false },
      { type: "cancel", id: jobOf(3), force: false },
      { type: "cancel", id: jobOf(4), force: false },
      { type: "cancel", id: jobOf(5), force: false },
    ])
    expect(
      translations()
        .slice(5)
        .map((message) => message.priority),
    ).toEqual([0, 2, 3, 4])

    answer({ type: "result", id: jobOf(1), result: PAGE_RESULT })
    expect(statuses(controller)[0]).toBe("done")
  })

  // The server was asked whether it knows the page as the reader left it: its picture never went.
  it("sends a page the background dropped again once the reader is back, whichever comes first", async () => {
    const controller = await load()
    scrollTo(1)
    await controller.turnOn("button")
    await vi.advanceTimersByTimeAsync(0)
    for (const index of [1, 2]) answer({ type: "working", id: jobOf(index) })
    scrollTo(7)
    await vi.advanceTimersByTimeAsync(500)
    const [first, second] = [jobOf(1), jobOf(2)]
    answer({ type: "failure", id: first, failure: { kind: "dropped" } })
    expect(statuses(controller)).toEqual(["working", "working", "working", "working", "working"])

    scrollTo(1)
    await vi.advanceTimersByTimeAsync(500)
    expect(jobOf(1)).not.toBe(first)
    // Page 2 is told of as wanted again, too late for the background.
    expect(posted).toContainEqual({ type: "priority", id: second, priority: 2 })
    expect(jobOf(2)).toBe(second)
    answer({ type: "failure", id: second, failure: { kind: "dropped" } })
    await vi.advanceTimersByTimeAsync(0)
    expect(jobOf(2)).not.toBe(second)
    expect(statuses(controller).slice(0, 4)).toEqual(["working", "working", "working", "working"])
  })

  it("translates only the next of a chapter's long strips ahead", async () => {
    chapter(10, STRIP_HEIGHT)
    const controller = await load()
    scrollTo(1)
    await controller.turnOn("button")
    await vi.advanceTimersByTimeAsync(0)
    expect(sentPages()).toEqual([1, 2])

    scrollTo(2)
    await vi.advanceTimersByTimeAsync(500)
    expect(sentPages()).toEqual([1, 2, 3])
  })

  // Pictures loaded by a lazy site reuse their <img> for another page.
  it("never puts a page's translation on the picture that replaced it", async () => {
    const controller = await load()
    scrollTo(1)
    await controller.turnOn("button")
    await vi.advanceTimersByTimeAsync(0)
    const oldJob = jobOf(1)
    answer({ type: "working", id: oldJob })

    pages()[0]!.setAttribute("src", "https://manga.example/c2/1.jpg")
    await vi.advanceTimersByTimeAsync(800)
    answer({ type: "result", id: oldJob, result: PAGE_RESULT })

    expect(posted).toContainEqual({ type: "cancel", id: oldJob, force: true })
    expect(statuses(controller)[0]).toBe("working")
    expect(translations().at(-1)!.source).toMatchObject({ url: "https://manga.example/c2/1.jpg" })
  })

  it("stops a page the reader restored, and leaves it as the site shows it", async () => {
    const controller = await load()
    scrollTo(1)
    await controller.turnOn("button")
    await vi.advanceTimersByTimeAsync(0)
    answer({ type: "working", id: jobOf(1) })
    const job = jobOf(1)

    controller.dismiss(controller.getSnapshot().pages[0]!.id)
    scrollTo(2)
    scrollTo(1)
    await vi.advanceTimersByTimeAsync(500)

    expect(posted).toContainEqual({ type: "cancel", id: job, force: true })
    expect(jobOf(1)).toBe(job)

    controller.onButtonClick()
    await controller.turnOn("button")
    await vi.advanceTimersByTimeAsync(0)
    expect(sentPages().filter((page) => page === 1)).toHaveLength(2)
  })

  it("sends nothing for the pages the reader passes in a reader that swaps their elements", async () => {
    chapter(1)
    const controller = await load()
    scrollTo(1)
    await controller.turnOn("button")
    await vi.advanceTimersByTimeAsync(600)
    for (let index = 2; index <= 8; index++) {
      pages()[0]!.remove()
      addPage(index)
      // The new one is noticed a moment later, and what is on screen reported again.
      await vi.advanceTimersByTimeAsync(300)
      scrollTo(1)
      await vi.advanceTimersByTimeAsync(50)
    }
    expect(sentPages()).toEqual([1])
    await vi.advanceTimersByTimeAsync(500)
    expect(sentPages()).toEqual([1, 8])
  })

  // Read over a slow connection, a page's picture may come once its reader is at the next one.
  it("sends no page whose element went as its picture was being read", async () => {
    chapter(1)
    const controller = await load()
    scrollTo(1)
    let read: (() => void) | undefined
    const capture = captureMock.getMockImplementation()!
    captureMock.mockImplementationOnce(async (...args) => {
      await new Promise<void>((resolve) => {
        read = resolve
      })
      return await capture(...args)
    })
    await controller.turnOn("button")
    await vi.advanceTimersByTimeAsync(0)

    pages()[0]!.remove()
    addPage(2)
    await vi.advanceTimersByTimeAsync(300)
    read!()
    scrollTo(1)
    await vi.advanceTimersByTimeAsync(600)
    expect(sentPages()).toEqual([2])
  })

  // It keeps a few around the one that shows, and puts the first behind the last on a turn.
  it("sends the next pages of a reader that moves its elements", async () => {
    chapter(6)
    const controller = await load()
    scrollTo(1)
    await controller.turnOn("button")
    await vi.advanceTimersByTimeAsync(600)
    expect(sentPages()).toEqual([1, 2, 3, 4, 5])

    for (const page of [1, 2, 3]) {
      const element = pages()[0]!
      expect(element.getAttribute("src")).toContain(`/${page}.jpg`)
      document.body.append(element)
      element.setAttribute("src", `https://manga.example/c1/${page + 6}.jpg`)
    }
    scrollTo(1)
    await vi.advanceTimersByTimeAsync(1_000)
    expect(new Set(sentPages().slice(5))).toEqual(new Set([6, 7, 8]))
  })

  // A strip adds the pages to come as the reader goes: that is no move of theirs.
  it("follows the reader by where they stay in a strip that grows", async () => {
    chapter(12)
    const controller = await load()
    scrollTo(1)
    await controller.turnOn("button")
    await vi.advanceTimersByTimeAsync(600)
    for (let index = 2; index <= 8; index++) {
      addPage(index + 20)
      scrollTo(index)
      await vi.advanceTimersByTimeAsync(350)
    }
    expect(sentPages()).toEqual([1, 2, 3, 4, 5])

    for (let index = 29; index <= 31; index++) {
      addPage(index)
      seeOnly(8)
      await vi.advanceTimersByTimeAsync(100)
    }
    expect(sentPages().slice(5)).toEqual([8, 9, 10, 11, 12])
  })

  // Sideways, every page is at the same height, those the reader passed too.
  it("sends no page the reader passed long ago at the end of a reader that goes sideways", async () => {
    chapter(6)
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue(
      new DOMRect(0, 0, 800, PAGE_HEIGHT),
    )
    const controller = await load()
    seeOnly(5)
    await controller.turnOn("button")
    await vi.advanceTimersByTimeAsync(600)
    expect(translations()).toHaveLength(2)

    // The panel after the last page.
    seeOnly(null)
    await vi.advanceTimersByTimeAsync(1_000)
    expect(translations()).toHaveLength(2)
  })

  // Cmoa's reader has the last page of most books first in the document, and the first one of those
  // read from left to right. Bookhodai's puts back pages it took out at the end.
  it.each([
    { book: "rtl", document: "last page first", across: -800, down: 0 },
    { book: "rtl", document: "in no order", across: -800, down: 0 },
    { book: "ltr", document: "in order", across: 800, down: 0 },
    { book: "ltr", document: "in no order", across: 800, down: 0 },
    // Pages of several heights, in the middle of the window.
    { book: "rtl", document: "in no order", across: -800, down: -10 },
    // Both have a mode that puts the pages one below the other, and a zoomed window rounds.
    { book: "rtl", document: "in no order", across: 0, down: PAGE_HEIGHT - 1 },
  ])(
    "goes on as the pages lie: a $book book, $document, each $across across and $down down",
    async ({ book, document: order, across, down }) => {
      chapter(12)
      if (order === "last page first") for (const page of pages()) document.body.prepend(page)
      if (order === "in no order") shuffle()
      rightToLeft = "body.rtl"
      document.body.className = book
      layOut(across, down)
      const controller = await load()
      seeOnly(pages().indexOf(pageOf(6)) + 1)
      await controller.turnOn("button")
      await vi.advanceTimersByTimeAsync(0)
      expect(sentPages()).toEqual([6, 7, 8, 9, 10])
      expect(translations().map((message) => message.priority)).toEqual([0, 2, 3, 4, 5])
    },
  )

  // A reader from right to left whose document is in order: most have no need of the rule.
  it("goes on in the document's order without such a rule, wherever the pages lie", async () => {
    document.body.className = "rtl"
    layOut(-800, 0)
    const controller = await load()
    seeOnly(6)
    await controller.turnOn("button")
    await vi.advanceTimersByTimeAsync(0)
    expect(sentPages()).toEqual([6, 7, 8, 9, 10])
  })

  // It lies nowhere any more, and is known until the next scan.
  it("isn't led astray by a page the site just took out", async () => {
    chapter(12)
    shuffle()
    rightToLeft = "body.rtl"
    document.body.className = "rtl"
    layOut(-800, 0)
    const see = (index: number) => seeOnly(pages().indexOf(pageOf(index)) + 1)
    const controller = await load()
    see(5)
    await controller.turnOn("button")
    await vi.advanceTimersByTimeAsync(0)
    posted = []
    see(6)
    await vi.advanceTimersByTimeAsync(400)
    pageOf(12).remove()
    await vi.advanceTimersByTimeAsync(100)
    expect(sentPages()).toEqual([10])
    await vi.advanceTimersByTimeAsync(1000)
    expect(sentPages()).toEqual([10])
  })

  // Cmoa's reader has the page that was turned right at the window's edge.
  it("doesn't take a page beside the window for one on screen", async () => {
    const controller = await load()
    visibleCallback!(
      pages().map((target, index) => {
        const width = [0.00001, 800][index] ?? 0
        const intersectionRect = { width, height: width && 800 }
        return { target, isIntersecting: width > 0, intersectionRect } as never
      }),
      {} as IntersectionObserver,
    )
    await controller.turnOn("button")
    await vi.advanceTimersByTimeAsync(0)
    expect(sentPages()).toEqual([2, 3, 4, 5, 6])
  })

  // Chrome and Safari add the two margins up, and kept eight windows' height of drawings. Without
  // the pixel, Chrome never tells that a page turned right to the window's edge is gone.
  it.each([
    { margin: "scrollMargin", browser: "a browser that has it" },
    { margin: "rootMargin", browser: "one without the other" },
  ])("asks for pages near and on screen by $margin alone in $browser", async ({ margin }) => {
    const asked: (IntersectionObserverInit | undefined)[] = []
    class Observer extends FakeIntersectionObserver {
      constructor(callback: IntersectionObserverCallback, options?: IntersectionObserverInit) {
        super(callback, options)
        asked.push(options)
      }
    }
    if (margin === "scrollMargin") Object.assign(Observer.prototype, { scrollMargin: "" })
    vi.stubGlobal("IntersectionObserver", Observer)
    chapter(1)
    const controller = await load()
    await controller.turnOn("button")
    const [onScreen, near] = asked
    expect(near).toEqual({ [margin]: "150%" })
    expect(onScreen).toEqual({ [margin]: "-1px", threshold: expect.any(Array) })
  })

  // Every page is in the window, one over the other, and all but one are hidden.
  it("takes a stack of pages for the one that shows, and draws no more than it needs", async () => {
    chapter(10)
    const show = (index: number) => {
      for (const [at, page] of pages().entries()) {
        page.style.visibility = at + 1 === index ? "" : "hidden"
      }
    }
    const kept = () => {
      const near = new Map(setNearMock.mock.calls)
      return pages().filter((page) => near.get(page)).length
    }
    show(1)
    const controller = await load()
    nearCallback!(
      pages().map((target) => ({ target, isIntersecting: true }) as never),
      {} as IntersectionObserver,
    )
    seeOnly("all")
    await controller.turnOn("button")
    await vi.advanceTimersByTimeAsync(600)
    expect(translations().map((message) => message.priority)).toEqual([0, 2, 3, 4, 5])

    show(4)
    await vi.advanceTimersByTimeAsync(1_000)
    expect(translations()).toHaveLength(8)
    // The page that shows and the next four.
    expect(kept()).toBe(5)
  })

  // None is hidden: the page that shows is the one on top.
  it("takes a stack of pages for the one on top", async () => {
    chapter(10)
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue(
      new DOMRect(0, 0, 800, PAGE_HEIGHT),
    )
    let top = 1
    document.elementsFromPoint = () => [pages()[top - 1]!, ...pages()]
    const controller = await load()
    seeOnly("all")
    await controller.turnOn("button")
    await vi.advanceTimersByTimeAsync(600)
    expect(sentPages()).toEqual([1, 2, 3, 4, 5])
    expect(translations().map((message) => message.priority)).toEqual([0, 2, 3, 4, 5])

    top = 4
    await vi.advanceTimersByTimeAsync(1_600)
    expect(sentPages()).toEqual([1, 2, 3, 4, 5, 6, 7, 8])
  })

  // The page before shows at the window's edge, but for the curtain over it.
  it("doesn't translate a page the reader has passed under the site's curtain", async () => {
    curtain = ".curtain"
    chapter(3)
    const cover = document.createElement("div")
    cover.className = "curtain"
    document.body.append(cover)
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (
      this: HTMLElement,
    ) {
      if (this === cover) return new DOMRect(0, 0, 100, PAGE_HEIGHT)
      return new DOMRect(-500 + 600 * pages().findIndex((page) => page === this), 0, 600, 800)
    })
    document.elementsFromPoint = (x) =>
      x < 100 ? [cover, pages()[0]!] : [pages()[x < 700 ? 1 : 2]!]
    const controller = await load()
    seeOnly("all")
    await controller.turnOn("button")
    await vi.advanceTimersByTimeAsync(600)
    expect(sentPages()).toEqual([2, 3])
  })

  // It has one more canvas over each page, which never gets a picture.
  it("finds the page under an empty layer of its size", async () => {
    canvasChapter(["a", null])
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue(
      new DOMRect(0, 0, 800, PAGE_HEIGHT),
    )
    document.elementsFromPoint = () => pages().reverse()
    const controller = await load()
    seeOnly("all")
    await controller.turnOn("button")
    await vi.advanceTimersByTimeAsync(2_000)
    expect(sentKeys()).toEqual(["a"])
  })

  // It keeps its pages from being saved with a picture over each, which has an address like any.
  it("finds the page under a see-through picture of its size, and not the one under a real page", async () => {
    chapter(3)
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue(
      new DOMRect(0, 0, 800, PAGE_HEIGHT),
    )
    // The last one is on top.
    document.elementsFromPoint = () => pages().reverse()
    const controller = await load()
    seeOnly("all")
    await controller.turnOn("button")
    await vi.advanceTimersByTimeAsync(600)
    expect(sentPages()).toEqual([3])

    answer({ type: "failure", id: jobOf(3), failure: { kind: "skipped", isLayer: true } })
    await vi.advanceTimersByTimeAsync(600)
    expect(sentPages()).toEqual([3, 2])

    // A page without text, and an animated one, hide what is under them as any page does.
    answer({ type: "result", id: jobOf(2), result: { ...PAGE_RESULT, patches: [], blocks: [] } })
    await vi.advanceTimersByTimeAsync(2000)
    expect(sentPages()).toEqual([3, 2])

    // The reader turns the page, and has a page in the layer's place now.
    for (const [index, name] of [
      [1, "5"],
      [2, "4"],
    ] as const) {
      pages()[index]!.setAttribute("src", `https://manga.example/c1/${name}.jpg`)
      pages()[index]!.dispatchEvent(new Event("load"))
    }
    await vi.advanceTimersByTimeAsync(2000)
    expect(sentPages()).toEqual([3, 2, 4])
  })

  // The rule finds a picture that has no neighbour, and its translation is one.
  it("keeps a page that its own translation hides from the site's rules", async () => {
    const controller = await load()
    scrollTo(1)
    await controller.turnOn("button")
    await vi.advanceTimersByTimeAsync(0)
    answer({ type: "result", id: jobOf(1), result: PAGE_RESULT })
    leavePictureMock.mockImplementation((element) => {
      element.classList.remove("crowded")
      return true
    })
    pages()[0]!.classList.add("crowded")
    await vi.advanceTimersByTimeAsync(300)
    expect(leavePictureMock).toHaveBeenCalledTimes(1)
    expect(statuses(controller)[0]).toBe("done")
  })

  it("sends a tab's pages again when the background restarted", async () => {
    const controller = await load()
    scrollTo(1)
    await controller.turnOn("button")
    await vi.advanceTimersByTimeAsync(0)
    answer({ type: "working", id: jobOf(1) })

    disconnectPort!()
    await vi.advanceTimersByTimeAsync(0)

    expect(translations()).toHaveLength(10)
    expect(statuses(controller)).toEqual(["working", "working", "working", "working", "working"])
  })

  // A page that brings it down would do so again.
  it("gives a page up that the background was lost with twice", async () => {
    chapter(1)
    const controller = await load()
    scrollTo(1)
    await controller.turnOn("button")
    await vi.advanceTimersByTimeAsync(0)
    disconnectPort!()
    await vi.advanceTimersByTimeAsync(0)
    disconnectPort!()
    await vi.advanceTimersByTimeAsync(0)
    expect(translations()).toHaveLength(2)
    expect(statuses(controller)).toEqual(["failed"])
  })

  // The extension was updated with the page open, or the picture is more than a message takes.
  it("says a page wasn't translated when it can't be handed to the background", async () => {
    chapter(1)
    const controller = await load()
    scrollTo(1)
    onPost = () => {
      throw new Error("Extension context invalidated.")
    }
    await controller.turnOn("button")
    await vi.advanceTimersByTimeAsync(0)
    expect(ports).toHaveLength(2)
    expect(statuses(controller)).toEqual(["failed"])
  })

  // A single-page app moves between its pages without loading one. The button shows once
  // a reading page's pictures are found.
  it("finds the pages of each chapter the reader goes to, also by way of a title page", async () => {
    window.history.replaceState(null, "", "/title")
    const stopListening = setupUrlChangeListener()
    try {
      const controller = await load()
      expect(controller.getSnapshot().available).toBe(false)

      // The site moves first, then draws the chapter.
      document.body.replaceChildren()
      window.history.pushState(null, "", "/c1")
      chapter(3)
      await vi.advanceTimersByTimeAsync(300)
      expect(controller.getSnapshot().available).toBe(true)

      // Back to the title page, which the site starts drawing before it moves.
      document.body.replaceChildren()
      await vi.advanceTimersByTimeAsync(0)
      window.history.pushState(null, "", "/title")
      expect(controller.getSnapshot().available).toBe(false)

      window.history.pushState(null, "", "/c2")
      chapter(2)
      await vi.advanceTimersByTimeAsync(300)
      expect(controller.getSnapshot().available).toBe(true)
    } finally {
      stopListening()
    }
  })
})

describe("telling a chapter from the rest of the site", () => {
  /** What the site's rules find on this page, as large as `size`; those with a link are covers. */
  function sitePage(size: [number, number], ...links: (string | null)[]) {
    chapter(links.length)
    const found = pages()
    links.forEach((href, index) => {
      if (href === null) return
      const link = document.createElement("a")
      link.href = href
      found[index]!.replaceWith(link)
      link.append(found[index]!)
    })
    resize(size)
  }

  function resize([width, height]: [number, number]) {
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(
      () =>
        ({ x: 0, y: 0, top: 0, left: 0, right: width, bottom: height, width, height }) as DOMRect,
    )
  }

  it.each([
    ["a list of series", [600, 400], ["/series/1", "/series/2", "/series/3", "/series/4"]],
    ["a series' own page", [300, 450], [null]],
  ] as const)(
    "shows no button on %s, and sends nothing there by itself",
    async (_, size, links) => {
      inTab("on")
      sitePage([...size], ...links)
      const controller = await load()
      seeOnly("all")
      await vi.advanceTimersByTimeAsync(3000)

      expect(controller.getSnapshot()).toMatchObject({ available: false, enabled: false })
      expect(translations()).toEqual([])
    },
  )

  it.each([
    ["the covers under it", ["/series/1", "/series/2", "/series/3"]],
    ["the site's banner among them", ["/shop"]],
  ])("sends the pages of a chapter, not %s", async (_, links) => {
    inTab("on")
    sitePage([800, 1200], null, null, ...links)
    await load()
    seeOnly("all")
    await vi.advanceTimersByTimeAsync(3000)

    expect(sentPages()).toEqual([1, 2])
  })

  it("finds a reader opened over the series' page, and keeps its pages when they get small", async () => {
    sitePage([300, 450], null)
    const controller = await load()
    expect(controller.getSnapshot().available).toBe(false)

    // Only a style sheet changes: nothing tells of it.
    resize([800, 1200])
    await vi.advanceTimersByTimeAsync(1100)
    expect(controller.getSnapshot().available).toBe(true)

    resize([300, 450])
    addPage(2)
    await vi.advanceTimersByTimeAsync(1100)
    expect(controller.getSnapshot().available).toBe(true)
  })

  it("keeps finding the pages of a reader that made them small, and has a new element for each", async () => {
    sitePage([800, 1200], null)
    const controller = await load()
    seeOnly("all")
    await controller.turnOn("button")

    resize([300, 450])
    pages()[0]!.style.width = "300px"
    await vi.advanceTimersByTimeAsync(300)
    pages()[0]!.remove()
    addPage(2)
    await vi.advanceTimersByTimeAsync(300)
    seeOnly("all")
    await vi.advanceTimersByTimeAsync(6000)
    expect(controller.getSnapshot().available).toBe(true)
    expect(sentPages()).toEqual([1, 2])
  })

  // Only the pages near the screen are in the document, and none of the next is large by itself.
  it.each([
    ["a short strip after a tall one", [400, 1200], [400, 400], [1, 2]],
    ["a single page after a double one", [760, 500], [380, 500], [1, 2]],
    ["a series' cover after a short strip", [720, 300], [300, 450], [1]],
  ] as const)("knows %s for what it is", async (_, size, nextSize, sent) => {
    sitePage([...size], null)
    const controller = await load()
    seeOnly("all")
    await controller.turnOn("button")
    await vi.advanceTimersByTimeAsync(0)

    pages()[0]!.remove()
    addPage(2)
    resize([...nextSize])
    await vi.advanceTimersByTimeAsync(300)
    seeOnly("all")
    await vi.advanceTimersByTimeAsync(1000)
    expect(sentPages()).toEqual(sent)
  })

  it("sends nothing of the series' page that a single-page site goes to from a chapter", async () => {
    sitePage([800, 1200], null, null)
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (
      this: HTMLElement,
    ) {
      return this.hasAttribute("data-cover")
        ? new DOMRect(0, 0, 300, 450)
        : new DOMRect(0, 0, 800, 1200)
    })
    const controller = await load()
    seeOnly("all")
    await controller.turnOn("button")
    await vi.advanceTimersByTimeAsync(0)
    const chapterPages = pages()

    // The new page fades in as the chapter fades out: for a moment, both are there.
    for (const index of [8, 9]) {
      addPage(index)
      pages().at(-1)!.setAttribute("data-cover", "")
    }
    await vi.advanceTimersByTimeAsync(300)
    for (const page of chapterPages) page.remove()
    seeOnly("all")
    await vi.advanceTimersByTimeAsync(6000)
    expect(sentPages()).toEqual([1, 2])
    expect(controller.getSnapshot()).toMatchObject({ available: false, enabled: true })
  })

  // Taken away and put back at every page turn, the button would pull the frog's column about.
  it.each([
    ["on", true],
    ["off", false],
  ])(
    "keeps the button between two pages, not once the reader left, with manga %s",
    async (_, enabled) => {
      const controller = await load()
      scrollTo(1)
      if (enabled) await controller.turnOn("button")

      // A reader that puts in a new element for each page has none for a moment.
      document.body.replaceChildren()
      await vi.advanceTimersByTimeAsync(4000)
      expect(controller.getSnapshot()).toMatchObject({ available: true, enabled })
      chapter(1)
      await vi.advanceTimersByTimeAsync(9000)
      expect(controller.getSnapshot()).toMatchObject({ available: true, enabled })

      document.body.replaceChildren()
      await vi.advanceTimersByTimeAsync(4000)
      expect(controller.getSnapshot()).toMatchObject({ available: true, enabled })
      await vi.advanceTimersByTimeAsync(2500)
      expect(controller.getSnapshot()).toMatchObject({ available: false, enabled })

      chapter(3)
      await vi.advanceTimersByTimeAsync(1000)
      expect(controller.getSnapshot()).toMatchObject({ available: true, enabled })
    },
  )
})

// The server alone decides which accounts may use manga translation.
describe("an account the server doesn't let in", () => {
  it("has its manga pages left alone", async () => {
    answerAccess(() => false)
    // On in this tab for the account that was logged in before.
    inTab("on")
    const query = vi.spyOn(document, "querySelectorAll")
    const controller = await load()
    addPage(11)
    await vi.advanceTimersByTimeAsync(10_000)
    expect(controller.getSnapshot()).toMatchObject({ available: false, enabled: false, pages: [] })
    // Not looked through, nor watched.
    expect(query.mock.calls.filter(([selector]) => selector.includes(".page"))).toEqual([])
    expect(visibleCallback).toBeNull()
    // Nor does a popup that was open before turn it on.
    await controller.setEnabledFromPopup(true)
    expect(sendMessageMock.mock.calls).toEqual([["getMangaAccess", {}]])
  })

  // Or every page of the web would ask the server.
  it("is only asked about on a manga site", async () => {
    const stopListening = setupUrlChangeListener()
    try {
      window.history.replaceState(null, "", "/title")
      await load()
      await vi.advanceTimersByTimeAsync(10_000)
      expect(sendMessageMock).not.toHaveBeenCalled()

      window.history.pushState(null, "", "/")
      expect(sendMessageMock.mock.calls).toEqual([["getMangaAccess", {}]])
    } finally {
      stopListening()
    }
  })

  it.each([
    ["as it turns on", false],
    ["as a page is sent", true],
  ])("loses the button when it is refused %s, and the page is left alone", async (_, on) => {
    const controller = await load()
    scrollTo(1)
    // The site goes on adding pages: they were last seen a moment ago.
    addPage(11)
    await vi.advanceTimersByTimeAsync(500)
    if (on) {
      await controller.turnOn("button")
      await vi.advanceTimersByTimeAsync(0)
      answer({ type: "result", id: jobOf(1), result: PAGE_RESULT })
      answer({ type: "failure", id: jobOf(2), failure: { kind: "restricted" } })
    } else {
      const other = sendMessageMock.getMockImplementation()!
      sendMessageMock.mockImplementation(async (type, data) =>
        type === "fetchMangaUsage" ? { kind: "restricted" } : await other(type, data),
      )
      controller.onButtonClick()
      await vi.advanceTimersByTimeAsync(0)
    }
    expect(controller.getSnapshot()).toMatchObject({ available: false, enabled: false, pages: [] })
    expect(tabMemory).toEqual(EMPTY_MANGA_TAB_MEMORY)
    posted = []
    addPage(12)
    scrollTo(4)
    await vi.advanceTimersByTimeAsync(3000)
    expect(posted).toEqual([])
    expect(controller.getSnapshot().available).toBe(false)
  })

  function comeBack() {
    window.dispatchEvent(new Event("pagehide"))
    window.dispatchEvent(Object.assign(new Event("pageshow"), { persisted: true }))
  }

  it("gets nothing for a click from before it was refused", async () => {
    const controller = await load()
    let refuse = () => {}
    answerAccess(() => new Promise((resolve) => (refuse = () => resolve(false))))
    let fail = () => {}
    const other = sendMessageMock.getMockImplementation()!
    sendMessageMock.mockImplementation(async (type, data) =>
      type === "fetchMangaUsage"
        ? await new Promise((_, reject) => (fail = () => reject(new Error("No answer"))))
        : await other(type, data),
    )
    // The button is still there from before the page was left.
    comeBack()
    controller.onButtonClick()
    expect(controller.getSnapshot()).toMatchObject({ available: true, starting: true })
    refuse()
    await vi.advanceTimersByTimeAsync(0)
    fail()
    await vi.advanceTimersByTimeAsync(0)
    expect(controller.getSnapshot()).toMatchObject({
      available: false,
      enabled: false,
      starting: false,
    })
  })

  it("is asked about again as the reader comes back to the page", async () => {
    let allowed: boolean | Promise<boolean> = new Promise(() => {})
    answerAccess(() => allowed)
    // The page was left before the server had answered.
    const controller = await load()
    allowed = true
    comeBack()
    await vi.advanceTimersByTimeAsync(0)
    expect(controller.getSnapshot().available).toBe(true)

    // The background is gone: what it said last stands.
    answerAccess(() => Promise.reject(new Error("The background didn't answer")))
    comeBack()
    await vi.advanceTimersByTimeAsync(0)
    expect(controller.getSnapshot().available).toBe(true)
  })

  // The page stays in sight beside the window they log in in.
  it.each([
    ["tab they logged in on", () => look("hidden"), () => look("visible")],
    [
      "window they logged in in",
      () => window.dispatchEvent(new Event("blur")),
      () => window.dispatchEvent(new Event("focus")),
    ],
  ])("has the button once the reader is back from the %s", async (_, leave, comeBackFromThere) => {
    let loggedIn = false
    answerAccess(() => loggedIn)
    const controller = await load()
    leave()
    loggedIn = true
    await vi.advanceTimersByTimeAsync(10_000)
    expect(controller.getSnapshot().available).toBe(false)
    comeBackFromThere()
    await vi.advanceTimersByTimeAsync(0)
    expect(controller.getSnapshot().available).toBe(true)
  })

  // On a single-page site no page loads again to ask.
  it("has the button on the next chapter when the API was out of reach on the last", async () => {
    const stopListening = setupUrlChangeListener()
    try {
      let reachable = false
      answerAccess(() => reachable)
      const controller = await load()
      reachable = true
      await vi.advanceTimersByTimeAsync(5_000)
      expect(controller.getSnapshot().available).toBe(false)

      window.history.pushState(null, "", "/c2")
      await vi.advanceTimersByTimeAsync(0)
      expect(controller.getSnapshot().available).toBe(true)
    } finally {
      stopListening()
    }
  })
})

describe("the hint at the button", () => {
  async function loadWithHint() {
    const other = sendMessageMock.getMockImplementation()!
    sendMessageMock.mockImplementation(async (type, data) =>
      type === "claimSiteIntro" ? true : await other(type, data),
    )
    const controller = await load()
    controller.setButtonMounted(true)
    controller.setConfig({ ...CONFIG, siteIntros: { ...CONFIG.siteIntros, enabled: true } })
    return controller
  }

  it("shows on a page to translate, not where the button only stays a while", async () => {
    const controller = await loadWithHint()
    await vi.advanceTimersByTimeAsync(1000)
    document.body.replaceChildren()
    await vi.advanceTimersByTimeAsync(3000)
    expect(controller.getSnapshot()).toMatchObject({ available: true, hint: false })

    chapter(3)
    await vi.advanceTimersByTimeAsync(3000)
    expect(controller.getSnapshot()).toMatchObject({ available: true, hint: true })
  })

  it("isn't used up in a tab that nobody has looked at yet", async () => {
    visibility = "hidden"
    const controller = await loadWithHint()
    await vi.advanceTimersByTimeAsync(1500)
    // Looked at, and gone from again before its time.
    look("visible")
    await vi.advanceTimersByTimeAsync(1000)
    look("hidden")
    // The site goes on adding pages.
    for (let index = 11; index <= 30; index++) {
      addPage(index)
      await vi.advanceTimersByTimeAsync(1000)
    }
    expect(sendMessageMock).not.toHaveBeenCalledWith("claimSiteIntro", expect.anything())

    look("visible")
    await vi.advanceTimersByTimeAsync(1900)
    expect(controller.getSnapshot().hint).toBe(false)
    await vi.advanceTimersByTimeAsync(100)
    expect(controller.getSnapshot().hint).toBe(true)
  })

  it("is still there for a reader who went to another tab", async () => {
    const controller = await loadWithHint()
    await vi.advanceTimersByTimeAsync(3000)
    look("hidden")
    await vi.advanceTimersByTimeAsync(20_000)
    look("visible")
    await vi.advanceTimersByTimeAsync(7000)
    expect(controller.getSnapshot().hint).toBe(true)
    await vi.advanceTimersByTimeAsync(1000)
    expect(controller.getSnapshot().hint).toBe(false)
  })

  // It says to click the button, which would turn manga off again.
  it("goes when manga is turned on from the popup, without counting as clicked", async () => {
    const controller = await loadWithHint()
    await vi.advanceTimersByTimeAsync(3000)
    expect(controller.getSnapshot().hint).toBe(true)

    await controller.setEnabledFromPopup(true)
    expect(controller.getSnapshot()).toMatchObject({ enabled: true, hint: false })
    expect(sendMessageMock).not.toHaveBeenCalledWith("reportSiteIntroAction", expect.anything())
  })

  // The frog's × and lock stay away while it shows.
  it("goes with its button when the reader leaves the chapter", async () => {
    const stopListening = setupUrlChangeListener()
    try {
      const controller = await loadWithHint()
      await vi.advanceTimersByTimeAsync(3000)
      expect(controller.getSnapshot().hint).toBe(true)
      window.history.pushState(null, "", "/title")
      expect(controller.getSnapshot()).toMatchObject({ available: false, hint: false })
    } finally {
      stopListening()
    }
  })
})

// The browser keeps a page that is left, and brings it back as it was, but for its port.
describe("coming back to a page with the browser's Back", () => {
  function leave() {
    window.dispatchEvent(new Event("pagehide"))
  }
  function comeBack() {
    window.dispatchEvent(Object.assign(new Event("pageshow"), { persisted: true }))
  }

  it("sends the pages that were under way again, and later ones too", async () => {
    const controller = await load()
    scrollTo(1)
    await controller.turnOn("button")
    await vi.advanceTimersByTimeAsync(0)
    answer({ type: "result", id: jobOf(1), result: PAGE_RESULT })
    answer({ type: "working", id: jobOf(2) })

    leave()
    expect(ports).toEqual([{ closed: true }])
    comeBack()
    await vi.advanceTimersByTimeAsync(500)
    expect(ports).toEqual([{ closed: true }, { closed: false }])
    // Pages 2 to 5: page 1 is there.
    expect(translations()).toHaveLength(9)
    expect(statuses(controller)).toEqual(["done", "working", "working", "working", "working"])

    scrollTo(6)
    await vi.advanceTimersByTimeAsync(500)
    expect(jobOf(6)).toBeTruthy()
  })

  it.each([
    ["a later chapter", HERE],
    ["another site", "a.example"],
  ])("is off and sends nothing once the reader turned it off on %s", async (_, host) => {
    const controller = await load()
    scrollTo(1)
    await controller.turnOn("button")
    await vi.advanceTimersByTimeAsync(0)
    answer({ type: "result", id: jobOf(1), result: PAGE_RESULT })
    // The next page's half second isn't over as the reader leaves: it goes on when they are back.
    scrollTo(6)
    await vi.advanceTimersByTimeAsync(300)
    leave()
    inTab("off", host)
    posted = []
    // A background that has to start first takes its time to say so.
    const other = sendMessageMock.getMockImplementation()!
    sendMessageMock.mockImplementation(async (type, data) => {
      if (type === "getMangaTabMemory") await new Promise((resolve) => setTimeout(resolve, 2000))
      return await other(type, data)
    })
    comeBack()
    await vi.advanceTimersByTimeAsync(500)
    scrollTo(7)
    await vi.advanceTimersByTimeAsync(2500)
    expect(controller.getSnapshot().enabled).toBe(false)
    expect(statuses(controller)).toEqual([])
    scrollTo(8)
    await vi.advanceTimersByTimeAsync(3000)
    expect(posted).toEqual([])
  })

  it.each([
    ["the credit", "ranOut", USAGE],
    // The tab keeps its site then, for a next chapter to ask again.
    ["the allowance", "on", { ...USAGE, usedPages: 500, remainingPages: 0 }],
  ] as const)(
    "keeps its translations, and sends nothing more, once %s ran out on one",
    async (...ranOut) => {
      const [, change, usage] = ranOut
      const controller = await load()
      scrollTo(1)
      await controller.turnOn("button")
      await vi.advanceTimersByTimeAsync(0)
      answer({ type: "result", id: jobOf(1), result: PAGE_RESULT })
      leave()
      inTab(change)
      const other = sendMessageMock.getMockImplementation()!
      sendMessageMock.mockImplementation(async (type, data) =>
        type === "fetchMangaUsage" ? { kind: "ok", usage } : await other(type, data),
      )
      posted = []
      comeBack()
      await vi.advanceTimersByTimeAsync(0)
      expect(controller.getSnapshot()).toMatchObject({ enabled: false, dialog: null })
      expect(statuses(controller)).toEqual(["done"])
      scrollTo(6)
      await vi.advanceTimersByTimeAsync(3000)
      expect(posted).toEqual([])
    },
  )

  it("stays on where the background can't say whether it was turned off", async () => {
    const controller = await load()
    scrollTo(1)
    await controller.turnOn("button")
    leave()
    const other = sendMessageMock.getMockImplementation()!
    sendMessageMock.mockImplementation(async (type, data) => {
      if (type === "getMangaTabMemory") throw new Error("The background didn't answer")
      return await other(type, data)
    })
    comeBack()
    await vi.advanceTimersByTimeAsync(1000)
    expect(controller.getSnapshot().enabled).toBe(true)
  })

  it("stays as the reader has it who clicked before the tab's state was known", async () => {
    const controller = await load()
    scrollTo(1)
    await controller.turnOn("button")
    leave()
    let say: (memory: MangaTabMemory) => void = () => {}
    const other = sendMessageMock.getMockImplementation()!
    sendMessageMock.mockImplementation(async (type, data) =>
      type === "getMangaTabMemory"
        ? await new Promise((resolve) => (say = resolve))
        : await other(type, data),
    )
    comeBack()
    posted = []
    controller.onButtonClick()
    controller.onButtonClick()
    await vi.advanceTimersByTimeAsync(0)
    expect(sentPages()).toEqual([1, 2, 3, 4, 5])
    say(EMPTY_MANGA_TAB_MEMORY)
    await vi.advanceTimersByTimeAsync(1000)
    expect(controller.getSnapshot().enabled).toBe(true)
  })

  // Neither Chrome nor Firefox ever answers what a page asked before it was left.
  it("can be turned on after the reader left while the allowance was asked for", async () => {
    let asked = 0
    sendMessageMock.mockImplementation(async (type: string) => {
      if (type === "getMangaAccess") return true
      if (type !== "fetchMangaUsage") return null
      return asked++ === 0 ? await new Promise(() => {}) : { kind: "ok", usage: USAGE }
    })
    const controller = await load()
    scrollTo(1)
    controller.onButtonClick()
    await vi.advanceTimersByTimeAsync(0)
    expect(controller.getSnapshot().starting).toBe(true)

    leave()
    comeBack()
    expect(controller.getSnapshot().starting).toBe(false)
    controller.onButtonClick()
    await vi.advanceTimersByTimeAsync(0)
    expect(controller.getSnapshot().enabled).toBe(true)
    expect(translations()).toHaveLength(5)
  })

  it("sends a page again whose files were being asked for", async () => {
    chapter(1)
    const controller = await load()
    scrollTo(1)
    captureMock.mockImplementationOnce(() => new Promise(() => {}))
    await controller.turnOn("button")
    await vi.advanceTimersByTimeAsync(0)
    expect(statuses(controller)).toEqual(["working"])
    leave()
    comeBack()
    await vi.advanceTimersByTimeAsync(500)
    expect(translations()).toHaveLength(1)
  })
})

// Its turn came first: a slow picture, or a canvas the site draws only as the reader comes.
describe("a page whose picture isn't there yet", () => {
  // Those ahead would take the tokens there are, and it would wait for the next one.
  it("goes as soon as its picture loaded, and those ahead right after it", async () => {
    pages()[0]!.setAttribute("data-loading", "")
    const controller = await load()
    scrollTo(1)
    await controller.turnOn("button")
    await vi.advanceTimersByTimeAsync(4_000)
    expect(translations()).toEqual([])

    pages()[0]!.removeAttribute("data-loading")
    pages()[0]!.dispatchEvent(new Event("load"))
    expect(statuses(controller)).toEqual(["working"])
    await vi.advanceTimersByTimeAsync(0)
    expect(sentPages()).toEqual([1, 2, 3, 4, 5])
    expect(translations()[0]).toMatchObject({ priority: 0 })
  })

  // Page 1 may never come, and page 3 be an empty canvas over the page.
  it("keeps those ahead waiting a few seconds at most, and only once", async () => {
    for (const index of [1, 3]) pages()[index - 1]!.setAttribute("data-loading", "")
    const controller = await load()
    scrollTo(1)
    await controller.turnOn("button")
    await vi.advanceTimersByTimeAsync(4_900)
    expect(sentPages()).toEqual([])
    await vi.advanceTimersByTimeAsync(1_100)
    expect(sentPages()).toEqual([2, 4, 5])

    await vi.advanceTimersByTimeAsync(5_000)
    scrollTo(3)
    await vi.advanceTimersByTimeAsync(500)
    expect(sentPages()).toEqual([2, 4, 5, 6, 7])
  })

  describe("and may never be: an empty canvas on screen", () => {
    /** Canvas pages of these heights at a width of 800, the first `onScreen` of them on screen. */
    async function read(keys: (string | null)[], onScreen: number, heights: number[] = []) {
      canvasChapter(keys)
      for (const [index, canvas] of pages().entries()) {
        Object.assign(canvas, { width: 800, height: heights[index] ?? PAGE_HEIGHT })
      }
      const controller = await load()
      seeOnly("all")
      visibleCallback!(
        pages()
          .slice(onScreen)
          .map((target) => ({ target, intersectionRect: { width: 0, height: 0 } }) as never),
        {} as IntersectionObserver,
      )
      await controller.turnOn("button")
      await vi.advanceTimersByTimeAsync(0)
    }

    // ynjn.jp has one beside the first page of nearly every chapter.
    it("leaves the tokens it doesn't take to the pages ahead", async () => {
      await read([null, "b", "c", "d", "e", "f"], 2)
      expect(sentKeys()).toEqual(["b", "c", "d"])
      await vi.advanceTimersByTimeAsync(4_900)
      expect(sentKeys()).toHaveLength(3)
      await vi.advanceTimersByTimeAsync(1_100)
      expect(sentKeys()).toEqual(["b", "c", "d", "e", "f"])
    })

    it("leaves them to the nearest, though those further on are drawn first", async () => {
      await read([null, "b", null, "d", "e", "f"], 2)
      expect(sentKeys()).toEqual(["b", "d"])
      drawOn(3, "c")
      await vi.advanceTimersByTimeAsync(0)
      expect(sentKeys()).toEqual(["b", "d", "c"])
    })

    it("goes once it is drawn", async () => {
      await read([null, "b", "c", "d", "e"], 1)
      expect(sentKeys()).toEqual(["b", "c", "d"])
      drawOn(1, "a")
      await vi.advanceTimersByTimeAsync(0)
      expect(sentKeys()).toEqual(["b", "c", "d", "a", "e"])
    })

    // That one will go, and the bucket may not be full.
    it("leaves them none while another one on screen is being read", async () => {
      const source = { kind: "bytes", base64: "b" }
      captureMock.mockReturnValueOnce(
        new Promise((resolve) => {
          setTimeout(resolve, 1_000, { kind: "source", method: "pixels", source })
        }),
      )
      await read([null, "b", "c", "d"], 2)
      await vi.advanceTimersByTimeAsync(900)
      expect(sentKeys()).toEqual([])
      await vi.advanceTimersByTimeAsync(100)
      expect(sentKeys()).toEqual(["b", "c", "d"])
    })

    it.each([
      ["a long strip on screen takes them all", [12_000], []],
      ["one ahead takes more than there are", [PAGE_HEIGHT, 12_000], []],
      ["one ahead takes two of them", [PAGE_HEIGHT, 4_800], ["b", "c"]],
      ["one further on takes fewer than the next", [4_800, 7_200], []],
    ])("goes by what each page takes: %s", async (_, heights, sent) => {
      await read([null, "b", "c", "d"], 1, heights)
      expect(sentKeys()).toEqual(sent)
    })
  })

  // Many lazy sites hold a page's place with an SVG.
  it("goes as soon as its picture is in the placeholder's place", async () => {
    pages()[1]!.setAttribute("src", "https://manga.example/loading.svg")
    pages()[1]!.setAttribute("data-loading", "")
    const controller = await load()
    scrollTo(1)
    await controller.turnOn("button")
    await vi.advanceTimersByTimeAsync(700)
    expect(translations()).toHaveLength(4)

    pages()[1]!.removeAttribute("data-loading")
    pages()[1]!.setAttribute("src", "https://manga.example/c1/2.jpg")
    pages()[1]!.dispatchEvent(new Event("load"))
    await vi.advanceTimersByTimeAsync(0)
    expect(jobOf(2)).toBeTruthy()
  })

  it("isn't sent when its picture comes after the reader went on, nor hurries the next ones", async () => {
    pages()[0]!.setAttribute("data-loading", "")
    const controller = await load()
    scrollTo(1)
    await controller.turnOn("button")
    await vi.advanceTimersByTimeAsync(0)
    const sent = translations().length

    scrollTo(6)
    pages()[0]!.removeAttribute("data-loading")
    pages()[0]!.dispatchEvent(new Event("load"))
    // The reader hasn't stayed on page 6 yet.
    await vi.advanceTimersByTimeAsync(499)
    expect(translations()).toHaveLength(sent)
    await vi.advanceTimersByTimeAsync(3_000)
    expect(translations()).toHaveLength(sent + 5)
    expect(
      translations().filter(
        ({ source }) => source.kind === "url" && source.url.endsWith("/c1/1.jpg"),
      ),
    ).toEqual([])
  })

  it("goes once its canvas is drawn", async () => {
    canvasChapter(["a", "b", null, "d"])
    const controller = await load()
    scrollTo(1)
    await controller.turnOn("button")
    await vi.advanceTimersByTimeAsync(700)
    expect(sentKeys()).toEqual(["a", "b", "d"])

    drawOn(3, "c")
    await vi.advanceTimersByTimeAsync(0)
    expect(sentKeys()).toEqual(["a", "b", "d", "c"])
  })

  it("goes once the last strip of it loaded, as one page", async () => {
    canvasChapter([null, "b"])
    const [box] = pages().map((canvas) => {
      const strips = document.createElement("div")
      for (const { name, value } of canvas.attributes) strips.setAttribute(name, value)
      strips.append(document.createElement("img"), document.createElement("img"))
      canvas.replaceWith(strips)
      return strips
    })
    const controller = await load()
    seeOnly(1)
    await controller.turnOn("button")
    await vi.advanceTimersByTimeAsync(500)
    box!.removeAttribute("data-loading")
    box!.setAttribute("data-key", "a")
    expect(sentKeys()).toEqual([])
    box!.lastElementChild!.dispatchEvent(new Event("load"))
    await vi.advanceTimersByTimeAsync(0)
    expect(sentKeys()).toEqual(["a", "b"])
    expect([...box!.querySelectorAll("img")].map((strip) => controller.isAt(strip))).toEqual([
      true,
      true,
    ])
  })

  // Drawn in a way the recorder doesn't see, or on a site without one.
  it("goes within a second when nothing tells that its canvas is drawn", async () => {
    canvasChapter(["a", null])
    const controller = await load()
    scrollTo(1)
    await controller.turnOn("button")
    await vi.advanceTimersByTimeAsync(0)
    pages()[1]!.removeAttribute("data-loading")
    pages()[1]!.setAttribute("data-key", "b")
    await vi.advanceTimersByTimeAsync(1_000)
    expect(sentKeys()).toEqual(["a", "b"])
  })
})

// `loading="lazy"`: until the reader is near it.
describe("a page whose picture the site leaves to the browser", () => {
  // jsdom has no `loading`.
  beforeEach(() => {
    Object.defineProperty(HTMLImageElement.prototype, "loading", {
      configurable: true,
      get(this: HTMLImageElement) {
        return this.getAttribute("loading") ?? "eager"
      },
      set(this: HTMLImageElement, value: string) {
        this.setAttribute("loading", value)
      },
    })
  })

  afterEach(() => {
    Reflect.deleteProperty(HTMLImageElement.prototype, "loading")
  })

  /** Page `first` and those after it aren't loaded. */
  function leaveToBrowser(first: number) {
    for (const picture of (pages() as HTMLImageElement[]).slice(first - 1)) {
      picture.setAttribute("data-loading", "")
      picture.loading = "lazy"
    }
  }

  function leftToBrowser() {
    return (pages() as HTMLImageElement[])
      .filter((picture) => picture.loading === "lazy")
      .map(numberOf)
  }

  /** The picture of page `index` loaded. */
  function arrive(index: number) {
    const picture = pageOf(index)
    picture.removeAttribute("data-loading")
    picture.dispatchEvent(new Event("load"))
  }

  it("has it once it is one of the next four, and not before manga translation is on", async () => {
    leaveToBrowser(1)
    const controller = await load()
    scrollTo(3)
    await vi.advanceTimersByTimeAsync(1_000)
    expect(leftToBrowser()).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10])

    await controller.turnOn("button")
    await vi.advanceTimersByTimeAsync(0)
    // Page 3 is on screen: the browser has it by itself.
    expect(leftToBrowser()).toEqual([1, 2, 3, 8, 9, 10])
  })

  it("has it where the site has its last page first", async () => {
    for (const page of pages()) document.body.prepend(page)
    rightToLeft = "body.rtl"
    document.body.className = "rtl"
    layOut(-800, 0)
    leaveToBrowser(1)
    const controller = await load()
    seeOnly(10 - 3)
    await controller.turnOn("button")
    await vi.advanceTimersByTimeAsync(0)
    expect(leftToBrowser()).toEqual([10, 9, 4, 3, 2, 1])
  })

  it.each([
    ["is still above the chapter", 1, -PAGE_HEIGHT],
    ["has its first half a pixel at the window's edge", 1, 0.5 - window.innerHeight],
    ["is at a long advert after the third page", 4, 2 * 3000 + 1500],
  ])("has the next four while the reader %s", async (_, first, scrolled) => {
    layOut(0, 3000)
    leaveToBrowser(1)
    const controller = await load()
    scrollTop = scrolled
    seeOnly(null)
    await controller.turnOn("button")
    await vi.advanceTimersByTimeAsync(0)
    const numbers = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10]
    expect(leftToBrowser()).toEqual(numbers.filter((n) => n < first || n >= first + 4))
  })

  // The site's own script is to put page 7 in, and no `<img>` of the document shows that one yet.
  it("has it while the reader is at a long advert, and the one before it is still to be put in", async () => {
    layOut(0, 3000)
    leaveToBrowser(8)
    for (const page of pages()) page.setAttribute("data-src", page.getAttribute("src")!)
    pages()[6]!.setAttribute("src", "https://manga.example/loading.jpg")
    ignoreSources = ["loading.jpg"]
    measuring((element, rect) =>
      element === pages()[6] ? new DOMRect(0, 6 * 3000 - scrollTop, 800, PAGE_HEIGHT) : rect,
    )
    const controller = await load()
    scrollTo(1)
    await controller.turnOn("button")
    await vi.advanceTimersByTimeAsync(0)
    answer({ type: "working", id: jobOf(1) })
    scrollTop = 5 * 3000 + 1500
    seeOnly(null)
    await vi.advanceTimersByTimeAsync(1_000)
    expect(leftToBrowser()).toEqual([])
  })

  // It is no page until then. An advert that is there is none either, and isn't one of the four.
  it("has it too when it has no height until then, and goes", async () => {
    leaveToBrowser(3)
    addPage(0)
    const advert = pages().at(-1)!
    pages()[2]!.before(advert)
    measuring((element, rect) =>
      element === advert || element.hasAttribute("data-loading")
        ? new DOMRect(rect.x, rect.y, rect.width, 0)
        : rect,
    )
    const controller = await load()
    scrollTo(1)
    await controller.turnOn("button")
    await vi.advanceTimersByTimeAsync(0)
    expect(sentPages()).toEqual([1, 2])
    expect(leftToBrowser()).toEqual([6, 7, 8, 9, 10])

    for (const index of [3, 4, 5]) arrive(index)
    await vi.advanceTimersByTimeAsync(1_000)
    expect(sentPages()).toEqual([1, 2, 3, 4, 5])
  })

  it("has the next four where a small picture, which is no page, lies after each page", async () => {
    leaveToBrowser(3)
    const icons: HTMLElement[] = pages().map((page) => {
      const icon = document.createElement("img")
      icon.className = "page"
      icon.setAttribute("src", "https://manga.example/icon.gif")
      page.after(icon)
      return icon
    })
    const small = { width: 50, height: 50 }
    measuringOwn((image, size) => (icons.includes(image) ? small : size))
    measuring((element, rect) =>
      icons.includes(element) ? new DOMRect(rect.x, rect.y, small.width, small.height) : rect,
    )
    const controller = await load()
    scrollTo(1)
    await controller.turnOn("button")
    await vi.advanceTimersByTimeAsync(0)
    expect(leftToBrowser()).toEqual([6, 7, 8, 9, 10])
  })

  // The room a site keeps for a picture doesn't tell how long that is: the strip before it does.
  it("has only the next of a chapter's long strips, and sends no later one that loads first", async () => {
    chapter(10, STRIP_HEIGHT)
    leaveToBrowser(2)
    measuring((element, rect) =>
      element.hasAttribute("data-loading") ? new DOMRect(rect.x, rect.y, rect.width, 600) : rect,
    )
    const controller = await load()
    scrollTo(1)
    await controller.turnOn("button")
    await vi.advanceTimersByTimeAsync(0)
    expect(leftToBrowser()).toEqual([3, 4, 5, 6, 7, 8, 9, 10])

    arrive(3)
    await vi.advanceTimersByTimeAsync(1_000)
    expect(sentPages()).toEqual([1])
    arrive(2)
    await vi.advanceTimersByTimeAsync(1_000)
    expect(sentPages()).toEqual([1, 2])
  })

  it("has it in the place of one of the four that turns out to be no page", async () => {
    leaveToBrowser(3)
    const controller = await load()
    scrollTo(1)
    await controller.turnOn("button")
    await vi.advanceTimersByTimeAsync(0)
    expect(leftToBrowser()).toEqual([6, 7, 8, 9, 10])

    answer({ type: "failure", id: jobOf(2), failure: { kind: "skipped", isLayer: false } })
    await vi.advanceTimersByTimeAsync(0)
    expect(leftToBrowser()).toEqual([7, 8, 9, 10])
  })

  it.each([
    ["the attribute", ".page[loading='lazy']"],
    ["the attribute, written another way", ".page[ loading = lazy i ]"],
    ["what the attribute isn't", ".page:not([loading='eager'])"],
  ])("stays a page where the site's rule goes by %s", async (_, selector) => {
    imageSelector = selector
    leaveToBrowser(1)
    const [first, second, , , , sixth] = pages() as HTMLImageElement[]
    // Not one of the pages by that rule.
    sixth!.loading = "eager"
    for (const picture of [first, second, sixth]) arrive(numberOf(picture!))
    const controller = await load()
    scrollTo(1)
    await controller.turnOn("button")
    await vi.advanceTimersByTimeAsync(0)
    for (const index of [3, 4, 5]) arrive(index)
    await vi.advanceTimersByTimeAsync(1_000)
    expect(sentPages()).toEqual([1, 2, 3, 4, 5])
    expect(posted).not.toContainEqual(expect.objectContaining({ type: "cancel" }))

    // Its reader has another page in the same place.
    pages()[2]!.setAttribute("src", "https://manga.example/c1/33.jpg")
    arrive(33)
    await vi.advanceTimersByTimeAsync(1_000)
    expect(sentPages()).toEqual([1, 2, 3, 4, 5, 33])
    scrollTo(2)
    await vi.advanceTimersByTimeAsync(1_000)
    arrive(7)
    await vi.advanceTimersByTimeAsync(1_000)
    expect(sentPages()).toEqual([1, 2, 3, 4, 5, 33, 7])
  })

  it("is no page where the site's rule wants the others", async () => {
    imageSelector = ".page:not([loading='lazy'])"
    leaveToBrowser(4)
    const controller = await load()
    scrollTo(1)
    await controller.turnOn("button")
    await vi.advanceTimersByTimeAsync(1_000)
    expect(sentPages()).toEqual([1, 2, 3])
    expect(leftToBrowser()).toEqual([4, 5, 6, 7, 8, 9, 10])
  })

  it("gives its place to the next page when it is an advert between two", async () => {
    leaveToBrowser(2)
    measuring((element, rect) =>
      numberOf(element) === 3 ? new DOMRect(rect.x, rect.y, rect.width, 90) : rect,
    )
    const controller = await load()
    scrollTo(1)
    await controller.turnOn("button")
    await vi.advanceTimersByTimeAsync(0)
    for (const index of [2, 3, 4, 5]) arrive(index)
    await vi.advanceTimersByTimeAsync(1_000)
    expect(leftToBrowser()).toEqual([7, 8, 9, 10])
  })

  // The covers under a chapter, say. While a page waits for its picture, it is looked again every
  // second which are the next four.
  it("keeps its place when it is no page and none comes after it", async () => {
    leaveToBrowser(3)
    measuring((element, rect) =>
      numberOf(element) > 3 ? new DOMRect(rect.x, rect.y, 100, 140) : rect,
    )
    const controller = await load()
    scrollTo(1)
    await controller.turnOn("button")
    await vi.advanceTimersByTimeAsync(0)
    expect(leftToBrowser()).toEqual([6, 7, 8, 9, 10])
    arrive(4)
    arrive(5)
    await vi.advanceTimersByTimeAsync(5_000)
    expect(leftToBrowser()).toEqual([6, 7, 8, 9, 10])

    scrollTo(2)
    await vi.advanceTimersByTimeAsync(1_000)
    expect(leftToBrowser()).toEqual([7, 8, 9, 10])
  })

  it("is asked for as far ahead as ever after covers were loaded for nothing", async () => {
    leaveToBrowser(1)
    measuring((element, rect) =>
      numberOf(element) > 6 ? new DOMRect(rect.x, rect.y, 100, 140) : rect,
    )
    const controller = await load()
    scrollTo(6)
    await controller.turnOn("button")
    await vi.advanceTimersByTimeAsync(0)
    expect(leftToBrowser()).toEqual([1, 2, 3, 4, 5, 6])
    for (const index of [7, 8, 9, 10]) arrive(index)

    scrollTo(1)
    await vi.advanceTimersByTimeAsync(1_000)
    // The browser has pages 1 and 6 by itself: they were on screen.
    expect(leftToBrowser()).toEqual([1, 6])
  })

  it("is asked for as the reader comes nearer, with those before it still on their way", async () => {
    leaveToBrowser(3)
    // Without a height until they are there, none of them is known for a page.
    measuring((element, rect) =>
      element.hasAttribute("data-loading") ? new DOMRect(rect.x, rect.y, rect.width, 0) : rect,
    )
    const controller = await load()
    scrollTo(1)
    await controller.turnOn("button")
    await vi.advanceTimersByTimeAsync(0)
    expect(leftToBrowser()).toEqual([6, 7, 8, 9, 10])
    scrollTo(2)
    await vi.advanceTimersByTimeAsync(1_000)
    expect(leftToBrowser()).toEqual([7, 8, 9, 10])
  })
})

describe("a page whose picture the site's own script puts in as the reader comes near", () => {
  const PLACEHOLDER = "https://manga.example/loading.jpg"
  /** What the background gets for the picture of a page: as large as one, unless it is in here. */
  let files: Map<number, () => unknown>

  beforeEach(() => {
    ignoreSources = ["loading.jpg"]
    files = new Map()
    const answerOther = sendMessageMock.getMockImplementation()!
    sendMessageMock.mockImplementation(async (type, data) => {
      if (type !== "fetchMangaImageBytes") return await answerOther(type, data)
      const index = numberIn((data as { url: string }).url)
      const file = { base64: String(index), width: 800, height: PAGE_HEIGHT }
      return files.has(index) ? await files.get(index)!() : file
    })
    leaveToSite(3)
  })

  /** From page `first` on there is a placeholder, and an attribute that tells where the picture is. */
  function leaveToSite(first: number) {
    for (const [position, page] of pages().entries()) {
      page.setAttribute("data-src", page.getAttribute("src")!)
      if (position + 1 >= first) page.setAttribute("src", PLACEHOLDER)
    }
  }

  /** The site has the picture of page `index` load in its place. */
  function putIn(index: number) {
    const page = pages()[index - 1]!
    page.setAttribute("src", page.getAttribute("data-src")!)
    page.setAttribute("data-loading", "")
  }

  /** The picture of page `index` is there. */
  function arrive(index: number) {
    const page = pages()[index - 1]!
    page.removeAttribute("data-loading")
    page.dispatchEvent(new Event("load"))
  }

  /** The pages that still have a placeholder. */
  const untouched = () =>
    pages().flatMap((page, position) =>
      page.getAttribute("src") === PLACEHOLDER ? [position + 1] : [],
    )
  const fetched = () =>
    sendMessageMock.mock.calls
      .filter(([type]) => type === "fetchMangaImageBytes")
      .map(([, data]) => numberIn((data as { url: string }).url))
  const sent = () =>
    translations().map(({ source }) => {
      return source.kind === "url" ? numberIn(source.url) : Number((source as FileSource).base64)
    })
  const jobOfPage = (index: number) => translations()[sent().lastIndexOf(index)]!.id
  const cancelled = () =>
    posted.flatMap((message) => (message.type === "cancel" ? [message.id] : []))

  /** The reader is at page `index`, which the background has sent by now. */
  async function read(index = 1) {
    const controller = await load()
    scrollTo(index)
    await controller.turnOn("button")
    await vi.advanceTimersByTimeAsync(0)
    answer({ type: "working", id: jobOfPage(index) })
    await vi.advanceTimersByTimeAsync(0)
    return controller
  }

  it("is fetched and sent as one of the next four, and nothing in the document is changed", async () => {
    await read()
    expect(fetched()).toEqual([3, 4, 5])
    expect(sent()).toEqual([1, 2, 3, 4, 5])
    expect(translations().map(({ priority }) => priority)).toEqual([0, 2, 3, 4, 5])
    expect(untouched()).toEqual([3, 4, 5, 6, 7, 8, 9, 10])
  })

  // A server may have another picture for who isn't to have its own, and say nothing of it. That is
  // found out on a page that shows the real one.
  it("isn't before the background had the picture of a page that shows it, by its address", async () => {
    const controller = await load()
    scrollTo(1)
    await controller.turnOn("button")
    await vi.advanceTimersByTimeAsync(1_000)
    expect(fetched()).toEqual([])

    captureMock.mockResolvedValue({
      kind: "source",
      method: "file",
      source: { kind: "bytes", base64: "1" },
    })
    answer({ type: "failure", id: jobOfPage(1), failure: REFUSED })
    await vi.advanceTimersByTimeAsync(0)
    answer({ type: "working", id: jobOfPage(1) })
    await vi.advanceTimersByTimeAsync(1_000)
    expect(fetched()).toEqual([])
  })

  // There, one that is still to come is an advert after the last page.
  it.each([
    ["by the site's rule", () => (isDrawn = true)],
    [
      "as a canvas among them tells",
      () => {
        const canvas = canvasPage()
        canvas.setAttribute("data-loading", "")
        pages()[1]!.replaceWith(canvas)
      },
    ],
  ])("isn't where the site draws its pages, %s", async (_, draw) => {
    draw()
    await read()
    await vi.advanceTimersByTimeAsync(1_000)
    expect(fetched()).toEqual([])
  })

  it("isn't where the site has it load already", async () => {
    for (const index of [3, 4, 5]) putIn(index)
    await read()
    await vi.advanceTimersByTimeAsync(2_000)
    expect(fetched()).toEqual([])
  })

  it.each([
    ["page", PAGE_HEIGHT, [3, 4, 5]],
    ["long strip", STRIP_HEIGHT, [3]],
  ])("has its translation at once as the site puts it in: a %s", async (_, height, numbers) => {
    chapter(10, height)
    leaveToSite(3)
    for (const index of numbers) {
      files.set(index, () => ({ base64: String(index), width: 800, height }))
    }
    const controller = await load()
    scrollTop = height
    seeOnly(2)
    await controller.turnOn("button")
    await vi.advanceTimersByTimeAsync(0)
    answer({ type: "result", id: jobOfPage(2), result: PAGE_RESULT })
    await vi.advanceTimersByTimeAsync(0)
    answer({ type: "result", id: jobOfPage(3), result: { ...PAGE_RESULT, width: 800, height } })
    await vi.advanceTimersByTimeAsync(1_000)
    const before = [fetched(), sent()]
    expect(statuses(controller)).toEqual(["done"])

    putIn(3)
    arrive(3)
    expect(statuses(controller)).toEqual(["done", "done"])
    await vi.advanceTimersByTimeAsync(1_000)
    expect([fetched(), sent()]).toEqual(before)
  })

  it.each([
    ["keeps", () => {}],
    ["takes off", (page: HTMLElement) => page.removeAttribute("data-src")],
  ])("goes on with what is under way for it where the site %s its address", async (_, then) => {
    const controller = await read()
    answer({ type: "queued", id: jobOfPage(3), startsAt: Date.now() + 60_000 })
    answer({ type: "working", id: jobOfPage(4) })
    for (const index of [3, 4]) {
      putIn(index)
      then(pages()[index - 1]!)
    }
    await vi.advanceTimersByTimeAsync(2_000)
    scrollTo(2)
    await vi.advanceTimersByTimeAsync(2_000)
    // Page 1 is past.
    expect(cancelled()).toEqual([jobOfPage(1)])

    arrive(3)
    arrive(4)
    expect(statuses(controller)).toEqual(["working", "working", "queued", "working"])
    answer({ type: "result", id: jobOfPage(4), result: PAGE_RESULT })
    expect(statuses(controller)).toEqual(["working", "working", "queued", "done"])
    await vi.advanceTimersByTimeAsync(1_000)
    expect(cancelled()).toEqual([jobOfPage(1)])
    expect(new Set(sent()).size).toBe(sent().length)
  })

  it("goes first once the reader is at it, also before its own picture is there", async () => {
    await read()
    const job = jobOfPage(3)
    answer({ type: "queued", id: job, startsAt: Date.now() + 60_000 })
    putIn(3)
    await vi.advanceTimersByTimeAsync(250)
    scrollTo(3)
    await vi.advanceTimersByTimeAsync(500)
    expect(posted).toContainEqual({ type: "priority", id: job, priority: 0 })
    expect(cancelled()).not.toContain(job)
    expect(sent().filter((index) => index === 3)).toEqual([3])
  })

  it.each([
    ["its file is still to come", () => new Promise(() => {})],
    ["its file couldn't be had", () => ({ reason: "refused", status: 403 })],
  ])("has those after it wait a few seconds while the reader is at it and %s", async (_, file) => {
    files.set(3, file)
    await read()
    expect(sent()).toEqual([1, 2, 4, 5])
    putIn(3)
    await vi.advanceTimersByTimeAsync(250)
    scrollTo(3)
    await vi.advanceTimersByTimeAsync(4_000)
    expect(fetched()).toEqual([3, 4, 5, 6, 7])
    expect(sent()).toEqual([1, 2, 4, 5])
    await vi.advanceTimersByTimeAsync(3_000)
    expect(sent()).toEqual([1, 2, 4, 5, 6, 7])
  })

  /** The placeholders are an SVG, shown as large as a page, and small by itself: they count as pages. */
  function holdWithSvg() {
    for (const page of pages().slice(2)) page.setAttribute("src", "https://manga.example/wait.svg")
    const isSvg = (element: Element) => !!element.getAttribute("src")?.endsWith(".svg")
    const lookAt = lookMock.getMockImplementation()!
    lookMock.mockImplementation((element) => (isSvg(element) ? null : lookAt(element)))
    measuringOwn((image, size) => (isSvg(image) ? { width: 300, height: 100 } : size))
  }

  it("goes before those after it once its file couldn't be had, also where its placeholder is a page", async () => {
    holdWithSvg()
    files.set(3, () => ({ reason: "refused", status: 403 }))
    await read()
    expect(sent()).toEqual([1, 2, 4, 5])
    scrollTo(3)
    await vi.advanceTimersByTimeAsync(2_000)
    expect(sent()).toEqual([1, 2, 4, 5])
    putIn(3)
    arrive(3)
    await vi.advanceTimersByTimeAsync(1_000)
    expect(sent()).toEqual([1, 2, 4, 5, 3, 6, 7])
  })

  it("isn't taken for a page where only the placeholders are as small", async () => {
    holdWithSvg()
    files.set(4, () => ({ base64: "4", width: 300, height: 100 }))
    await read()
    expect(fetched()).toEqual([3, 4, 5])
    expect(sent()).toEqual([1, 2, 3, 5])
  })

  // A placeholder tells nothing of it.
  it("counts by its own file: of long strips only the next is sent", async () => {
    for (const index of [3, 4, 5]) {
      files.set(index, () => ({ base64: String(index), width: 800, height: STRIP_HEIGHT }))
    }
    await read()
    expect(sent()).toEqual([1, 2, 3])
    // Its translation tells it too, once the file is gone.
    const result = { ...PAGE_RESULT, width: 800, height: STRIP_HEIGHT }
    answer({ type: "result", id: jobOfPage(3), result })
    scrollTo(2)
    await vi.advanceTimersByTimeAsync(1_000)
    expect(sent()).toEqual([1, 2, 3])
  })

  it.each([
    ["no more are fetched where it is", STRIP_HEIGHT, [2]],
    ["the others are fetched where it isn't", PAGE_HEIGHT, [2, 3, 4, 5]],
  ])("is taken to be as long as the strip before it: %s", async (_, height, numbers) => {
    chapter(10, STRIP_HEIGHT)
    leaveToSite(2)
    for (const index of [2, 3, 4, 5]) {
      files.set(index, () => ({ base64: String(index), width: 800, height }))
    }
    await read()
    expect(fetched()).toEqual(numbers)
    expect(sent()).toEqual([1, ...numbers])
  })

  it.each([
    ["is as small as no page", () => ({ base64: "4", width: 120, height: 180 })],
    ["can't be read", () => ({ base64: "4", width: 0, height: 0 })],
    ["is refused", () => ({ reason: "refused", status: 403 })],
    ["doesn't come", () => Promise.reject(new Error("The background is gone"))],
  ])(
    "is left to the page that will show it where its file %s, and isn't asked for again",
    async (_, file) => {
      files.set(4, file)
      await read()
      expect(sent()).toEqual([1, 2, 3, 5])
      for (const index of [1, 2, 3]) {
        answer({ type: "result", id: jobOfPage(index), result: PAGE_RESULT })
        await vi.advanceTimersByTimeAsync(2_000)
      }
      expect(fetched()).toEqual([3, 4, 5])

      putIn(4)
      arrive(4)
      await vi.advanceTimersByTimeAsync(1_000)
      expect(sent()).toEqual([1, 2, 3, 5, 4])
      expect(translations().at(-1)!.source.kind).toBe("url")
    },
  )

  // Each in a folder of its own, they don't tell by their addresses that they are of one chapter.
  it("isn't asked for again either as the reader goes up and comes back", async () => {
    chapter(10)
    for (const page of pages()) {
      const index = numberOf(page)
      page.setAttribute("src", `https://manga.example/c1/f${index}/${index}.jpg`)
    }
    leaveToSite(7)
    files.set(7, () => ({ reason: "refused", status: 403 }))
    await read(6)
    expect(fetched()).toEqual([7, 8, 9, 10])
    scrollTo(1)
    await vi.advanceTimersByTimeAsync(1_000)
    scrollTo(6)
    await vi.advanceTimersByTimeAsync(1_000)
    expect(fetched().filter((index) => index === 7)).toEqual([7])
  })

  it("is fetched no further ahead where none is as large as a page", async () => {
    for (let index = 3; index <= 10; index++) {
      files.set(index, () => ({ base64: String(index), width: 300, height: 100 }))
    }
    await read()
    await vi.advanceTimersByTimeAsync(10_000)
    expect(fetched()).toEqual([3, 4, 5])
  })

  it.each([
    ["isn't as large as one", { width: 300, height: 100 }, [1, 2, 4, 5, 6]],
    ["is none to the background", { width: 800, height: PAGE_HEIGHT }, [1, 2, 3, 4, 5, 6]],
  ])("takes no place among the next four once it is there and %s", async (_, size, then) => {
    files.set(3, () => ({ base64: "3", ...size }))
    measuring((element, rect) =>
      element === pages()[2] ? new DOMRect(rect.x, rect.y, 120, 40) : rect,
    )
    await read()
    if (sent().includes(3)) {
      answer({ type: "failure", id: jobOfPage(3), failure: { kind: "skipped", isLayer: false } })
    }
    putIn(3)
    arrive(3)
    await vi.advanceTimersByTimeAsync(2_000)
    expect(sent()).toEqual(then)
  })

  it("isn't sent again that the background found to be animated, or no page", async () => {
    await read()
    answer({ type: "failure", id: jobOfPage(4), failure: { kind: "skipped", isLayer: false } })
    for (const index of [1, 2, 3]) {
      answer({ type: "result", id: jobOfPage(index), result: PAGE_RESULT })
      await vi.advanceTimersByTimeAsync(2_000)
    }
    expect(sent()).toEqual([1, 2, 3, 4, 5])
    putIn(4)
    arrive(4)
    await vi.advanceTimersByTimeAsync(2_000)
    // Page 6 has its place among the next four.
    expect(sent()).toEqual([1, 2, 3, 4, 5, 6])
  })

  it("is fetched once where it has two places, and not at all in one that is hidden", async () => {
    const [third, sixth, seventh] = [2, 5, 6].map((position) => pages()[position]!)
    third!.after(third!.cloneNode())
    for (const hidden of [sixth!, seventh!]) hidden.style.display = "none"
    third!.before(sixth!, seventh!)
    await read()
    expect(fetched()).toEqual([3, 4, 5])
    expect(sent()).toEqual([1, 2, 3, 4, 5])
  })

  it("isn't taken for a page in a link, where the pages are in none", async () => {
    const link = document.createElement("a")
    link.href = "https://shop.example/"
    pages()[2]!.replaceWith(link)
    addPage(99)
    const advert = pages().at(-1)!
    advert.setAttribute("data-src", advert.getAttribute("src")!)
    advert.setAttribute("src", PLACEHOLDER)
    link.append(advert)
    await read()
    expect(fetched()).toEqual([4, 5, 6])
  })

  it("is taken for a page in no link, or in one that leads where the pages lead", async () => {
    for (const [position, page] of pages().entries()) {
      if (position === 3) continue
      const link = document.createElement("a")
      link.href = position < 5 ? "/c1/next" : `/series/${position}`
      page.replaceWith(link)
      link.append(page)
    }
    await read(2)
    expect(fetched()).toEqual([3, 4, 5])
  })

  it("isn't what the site's rule says is no page", async () => {
    ignoreSources = ["loading.jpg", "/4.jpg"]
    await read()
    expect(fetched()).toEqual([3, 5, 6])
  })

  describe("that the site has loaded besides", () => {
    /** The site has the picture of page `index` in a place that it hides, too. */
    function addCopy(index: number) {
      addPage(index)
      const copy = pages().at(-1)!
      copy.style.display = "none"
      measuring((element, rect) => (element === copy ? new DOMRect() : rect))
    }

    it("is one of the next four once, in its turn", async () => {
      chapter(5)
      leaveToSite(3)
      addCopy(3)
      await read(2)
      expect(sent()).toEqual([2, 3, 4, 5])
      const priorities = [3, 4, 5].map((index) =>
        posted.findLast((message) => "priority" in message && message.id === jobOfPage(index)),
      )
      expect(priorities).toMatchObject([{ priority: 2 }, { priority: 3 }, { priority: 4 }])
    })

    it("goes on with what came of that where its file doesn't come", async () => {
      chapter(3)
      leaveToSite(3)
      let fail: (error: Error) => void = () => {}
      files.set(3, () => new Promise((_, reject) => (fail = reject)))
      const controller = await read(2)
      expect([fetched(), sent()]).toEqual([[3], [2]])
      addCopy(3)
      pages().at(-1)!.dispatchEvent(new Event("load"))
      await vi.advanceTimersByTimeAsync(250)
      expect(sent()).toEqual([2, 3])
      const job = jobOfPage(3)
      answer({ type: "working", id: job })
      putIn(3)
      arrive(3)
      await vi.advanceTimersByTimeAsync(250)
      fail(new Error("The background is gone"))
      await vi.advanceTimersByTimeAsync(1_000)
      expect(cancelled()).not.toContain(job)
      answer({ type: "result", id: job, result: PAGE_RESULT })
      expect(statuses(controller).at(-1)).toBe("done")
    })
  })

  it("goes in its turn with the pages around it that are there", async () => {
    for (const index of [3, 5, 6, 7, 8, 9, 10]) {
      putIn(index)
      arrive(index)
    }
    await read()
    expect(fetched()).toEqual([4])
    // Pages 5 and 6 were among the next four till it was found.
    expect(sent()).toEqual([1, 2, 3, 5, 6, 4])
    expect(translations().at(-1)!.priority).toBe(4)
    expect(posted).toContainEqual({ type: "priority", id: jobOfPage(5), priority: 5 })
    expect(cancelled()).toEqual([jobOfPage(6)])
  })

  it.each([
    ["to a page that is there", 8, [8]],
    ["to places that the site is still to fill", 8, []],
    ["past the last page", 11, []],
  ])("is let go of as the reader jumps past it %s", async (_, to, there) => {
    await read()
    const waiting = [4, 5].map(jobOfPage)
    for (const id of waiting) answer({ type: "queued", id, startsAt: Date.now() + 60_000 })
    for (const index of there) {
      putIn(index)
      arrive(index)
    }
    await vi.advanceTimersByTimeAsync(250)
    scrollTo(to)
    await vi.advanceTimersByTimeAsync(500)
    expect(cancelled()).toEqual(expect.arrayContaining(waiting))
    expect(sent().slice(5)).toEqual(there.length > 0 ? [8, 9, 10] : [])
  })

  describe("in a reader that goes sideways", () => {
    beforeEach(() => measuring((_, { y }) => new DOMRect(y, 0, 800, PAGE_HEIGHT)))

    it.each([
      ["to places that the site is still to fill", 8, [8, 9, 10]],
      ["past the last page", 12, []],
    ])("is let go of as the reader jumps past it %s", async (_, to, then) => {
      await read()
      const waiting = [3, 4, 5].map(jobOfPage)
      for (const id of waiting) answer({ type: "queued", id, startsAt: Date.now() + 60_000 })
      scrollTo(to)
      await vi.advanceTimersByTimeAsync(7_000)
      expect(cancelled()).toEqual(expect.arrayContaining(waiting))
      expect(sent().slice(5)).toEqual(then)
    })

    it("goes in its turn with the pages around it while the reader is at an advert", async () => {
      measuring((element, rect) =>
        element === pages()[2] ? new DOMRect(rect.x, 0, 120, 40) : rect,
      )
      for (const index of [3, 4, 6]) {
        putIn(index)
        arrive(index)
      }
      await read()
      expect(sent()).toEqual([1, 2, 4, 6, 5])
      scrollTo(3)
      await vi.advanceTimersByTimeAsync(1_000)
      expect(sent()).toEqual([1, 2, 4, 6, 5, 7])
      expect(cancelled()).toEqual([jobOfPage(1), jobOfPage(2)])
    })

    // Read as they lie, those without a size tell nothing of their order.
    it("isn't asked for once the reader has passed it, also from right to left and without a size", async () => {
      rightToLeft = "body"
      measuring((element, rect) => {
        const isPlace = element.getAttribute("src") === PLACEHOLDER
        return new DOMRect(-rect.x, 0, isPlace ? 0 : rect.width, isPlace ? 0 : rect.height)
      })
      await read()
      putIn(10)
      arrive(10)
      const advert = pages()[9]!
      measuring((element, rect) => (element === advert ? new DOMRect(rect.x, 0, 120, 40) : rect))
      const before = fetched()
      scrollTo(10)
      await vi.advanceTimersByTimeAsync(7_000)
      expect(fetched()).toEqual(before)
    })

    it("waits for the picture that the reader is at, also where that is small until it is there", async () => {
      putIn(3)
      measuring((element, rect) =>
        element.hasAttribute("data-loading") ? new DOMRect(rect.x, 0, 24, 24) : rect,
      )
      await read()
      expect(sent()).toEqual([1, 2, 4, 5, 6])
      scrollTo(3)
      await vi.advanceTimersByTimeAsync(3_000)
      expect(sent()).toEqual([1, 2, 4, 5, 6])
      arrive(3)
      await vi.advanceTimersByTimeAsync(250)
      scrollTo(3)
      await vi.advanceTimersByTimeAsync(1_000)
      expect(sent()).toEqual([1, 2, 4, 5, 6, 3, 7])
    })
  })

  it("is let go of as the reader turns past it where the whole chapter lies in one place", async () => {
    measuring((element, rect) =>
      pages().includes(element) ? new DOMRect(0, 0, 800, PAGE_HEIGHT) : rect,
    )
    const showOnly = (index: number) => {
      for (const [position, page] of pages().entries()) {
        page.style.opacity = position + 1 === index ? "1" : "0"
      }
    }
    showOnly(1)
    await read()
    const waiting = [3, 4, 5].map(jobOfPage)
    for (const id of waiting) answer({ type: "queued", id, startsAt: Date.now() + 60_000 })
    showOnly(8)
    seeOnly("all")
    await vi.advanceTimersByTimeAsync(7_000)
    expect(cancelled()).toEqual(expect.arrayContaining(waiting))
    expect(sent().slice(5)).toEqual([8, 9, 10])
  })

  // Its site may take a while to have the picture, and a token may come meanwhile.
  it.each([
    ["down", () => {}],
    [
      "sideways, and shows no place before its picture is there",
      () => {
        measuring((_, { y }) => new DOMRect(y, 0, 800, PAGE_HEIGHT))
        for (const page of pages().slice(2)) page.style.opacity = "0"
      },
    ],
    [
      "from right to left, two pages at a time, whatever their order in the document",
      () => {
        rightToLeft = "body"
        measuring((element, rect) => {
          if (!pages().includes(element)) return rect
          const after = numberIn(element.dataset.src!) - 1 - scrollTop / PAGE_HEIGHT
          return new DOMRect(600 - after * 500, 0, 400, PAGE_HEIGHT)
        })
        document.body.append(pages()[3]!)
      },
    ],
  ])(
    "goes first as the reader comes to its place, and the next ones after it, in one that goes %s",
    async (_, lie) => {
      lie()
      await read()
      const [third, fourth, fifth] = [3, 4, 5].map(jobOfPage)
      for (const id of [third!, fourth!, fifth!]) {
        answer({ type: "queued", id, startsAt: Date.now() + 60_000 })
      }
      scrollTo(4)
      await vi.advanceTimersByTimeAsync(4_000)
      expect(posted).toContainEqual({ type: "priority", id: fourth, priority: 2 })
      expect(posted).toContainEqual({ type: "priority", id: fifth, priority: 3 })
      expect(cancelled()).toContain(third)
      for (const id of [fourth, fifth]) expect(cancelled()).not.toContain(id)
    },
  )

  // The site is to put it there any moment, and it would wait for the tokens that the others took.
  it("has those after it wait while none but its place is in the window", async () => {
    await read()
    scrollTo(7)
    await vi.advanceTimersByTimeAsync(1_000)
    expect(fetched()).toEqual([3, 4, 5])
    await vi.advanceTimersByTimeAsync(5_000)
    expect(fetched()).toEqual([3, 4, 5, 7, 8, 9, 10])
    expect(sent()).toEqual([1, 2, 3, 4, 5, 7, 8, 9, 10])
  })

  it("is asked for no more once manga translation is off", async () => {
    let come: (file: unknown) => void = () => {}
    files.set(3, () => new Promise((resolve) => (come = resolve)))
    const controller = await read()
    expect(sent()).toEqual([1, 2, 4, 5])
    controller.turnOff("off")
    come({ base64: "3", width: 800, height: PAGE_HEIGHT })
    scrollTo(2)
    await vi.advanceTimersByTimeAsync(2_000)
    expect(sent()).toEqual([1, 2, 4, 5])
    expect(fetched()).toEqual([3, 4, 5])
  })

  it("is asked for no more once the allowance ran out", async () => {
    const controller = await read()
    const data = {
      plan: "free",
      limitPages: 20,
      remainingPages: 0,
      pages: 1,
      resetAt: null,
    } as const
    answer({ type: "failure", id: jobOfPage(2), failure: { kind: "quota", data } })
    expect(controller.getSnapshot().enabled).toBe(false)
    putIn(3)
    arrive(3)
    await vi.advanceTimersByTimeAsync(250)
    scrollTo(3)
    await vi.advanceTimersByTimeAsync(6_000)
    expect(fetched()).toEqual([3, 4, 5])
  })

  it("goes on with what is under way for it as the site takes it out again", async () => {
    const controller = await read()
    answer({ type: "working", id: jobOfPage(3) })
    putIn(3)
    arrive(3)
    await vi.advanceTimersByTimeAsync(250)
    const job = jobOfPage(3)
    pages()[2]!.setAttribute("src", PLACEHOLDER)
    await vi.advanceTimersByTimeAsync(1_000)
    expect(posted).not.toContainEqual(expect.objectContaining({ type: "cancel", id: job }))
    answer({ type: "result", id: job, result: PAGE_RESULT })

    putIn(3)
    arrive(3)
    expect(statuses(controller).at(-1)).toBe("done")
    await vi.advanceTimersByTimeAsync(1_000)
    expect(sent()).toEqual([1, 2, 3, 4, 5])
  })

  it("isn't asked for again as the reader turns back and the site has taken it out", async () => {
    await read()
    for (const index of [1, 2, 3, 4, 5]) {
      answer({ type: "result", id: jobOfPage(index), result: PAGE_RESULT })
    }
    putIn(3)
    arrive(3)
    await vi.advanceTimersByTimeAsync(250)
    scrollTo(3)
    await vi.advanceTimersByTimeAsync(1_000)
    expect(fetched()).toEqual([3, 4, 5, 6, 7])
    pages()[2]!.setAttribute("src", PLACEHOLDER)
    await vi.advanceTimersByTimeAsync(250)
    scrollTo(2)
    await vi.advanceTimersByTimeAsync(1_000)
    expect(fetched()).toEqual([3, 4, 5, 6, 7])
  })
})

// manwa.me: the file is of no use before the site has decrypted it, which its lazy loader starts.
describe("a page whose picture only the site can put in, as the reader comes near", () => {
  const PLACEHOLDER = "https://manga.example/loading.jpg"
  /** The pages whose loader was told that the reader is near. */
  let told: number[]

  /** The site puts the picture of page `index` in, which it made itself. */
  function putIn(index: number) {
    const page = pages()[index - 1]!
    page.setAttribute("src", `blob:https://manga.example/${index}.jpg`)
    page.dispatchEvent(new Event("load"))
  }

  beforeEach(() => {
    ignoreSources = ["loading.jpg"]
    told = []
    for (const [position, page] of pages().entries()) {
      page.setAttribute("data-src", `https://manga.example/sealed/${position + 1}.jpg`)
      page.setAttribute("src", PLACEHOLDER)
      page.addEventListener("appear", () => told.push(position + 1))
    }
    for (const index of [1, 2]) putIn(index)
  })

  async function read() {
    const controller = await load()
    scrollTo(1)
    await controller.turnOn("button")
    await vi.advanceTimersByTimeAsync(1_000)
    return controller
  }

  it("has the site's loader put in those of the next four, each asked for once", async () => {
    await read()
    expect(told).toEqual([3, 4, 5])
    expect(sentPages()).toEqual([1, 2])
    for (const index of [3, 4, 5]) putIn(index)
    await vi.advanceTimersByTimeAsync(1_000)
    expect(sentPages()).toEqual([1, 2, 3, 4, 5])
    scrollTo(2)
    await vi.advanceTimersByTimeAsync(1_000)
    expect(told).toEqual([3, 4, 5, 6])
  })

  it.each([
    ["there", false],
    ["still to load", true],
  ])("has it told of them where the browser is to load them late too, with %s", async (_, late) => {
    for (const page of pages().slice(2)) {
      // jsdom has no `loading`.
      Object.assign(page, { loading: "lazy" })
      page.toggleAttribute("data-loading", late)
    }
    await read()
    expect(told).toEqual([3, 4, 5])
  })

  it("has no more of them put in where the first ones turn out to be no pages", async () => {
    await read()
    const covers = pages().slice(2)
    const small = { width: 120, height: 180 }
    measuringOwn((image, size) => (covers.includes(image) ? small : size))
    measuring((element, rect) =>
      covers.includes(element) ? new DOMRect(rect.x, rect.y, small.width, small.height) : rect,
    )
    for (const index of [3, 4, 5]) putIn(index)
    await vi.advanceTimersByTimeAsync(3_000)
    expect(told).toEqual([3, 4, 5])
  })

  it("counts one that is still to come as long as the page before it", async () => {
    vi.spyOn(HTMLImageElement.prototype, "naturalHeight", "get").mockReturnValue(STRIP_HEIGHT)
    await read()
    expect(told).toEqual([])
    scrollTo(2)
    await vi.advanceTimersByTimeAsync(1_000)
    expect(told).toEqual([3])
  })

  it("doesn't go by the size of what is there till then", async () => {
    vi.spyOn(HTMLImageElement.prototype, "naturalHeight", "get").mockImplementation(function (
      this: HTMLImageElement,
    ) {
      return this.src === PLACEHOLDER ? STRIP_HEIGHT : PAGE_HEIGHT
    })
    await read()
    expect(told).toEqual([3, 4, 5])
  })

  it("asks for none while manga translation is off, nor before a page shows its picture", async () => {
    const controller = await load()
    scrollTo(1)
    await vi.advanceTimersByTimeAsync(1_000)
    expect(told).toEqual([])

    for (const page of pages()) page.setAttribute("src", PLACEHOLDER)
    await vi.advanceTimersByTimeAsync(250)
    await controller.turnOn("button")
    await vi.advanceTimersByTimeAsync(6_000)
    expect(told).toEqual([])
  })

  it("asks for none that tells where its picture is, known to be got by that or not", async () => {
    for (const index of [1, 2]) {
      pages()[index - 1]!.setAttribute("src", `https://manga.example/sealed/${index}.jpg`)
    }
    await read()
    expect(sentPages()).toEqual([1, 2])
    expect(told).toEqual([])
  })

  it("asks for none till a page is there to tell by what the others say", async () => {
    const [first, second] = pages()
    first!.setAttribute("src", "https://manga.example/sealed/1.jpg")
    first!.setAttribute("data-loading", "")
    second!.setAttribute("src", PLACEHOLDER)
    await read()
    first!.removeAttribute("data-loading")
    first!.dispatchEvent(new Event("load"))
    await vi.advanceTimersByTimeAsync(1_000)
    expect(sentPages()).toEqual([1])
    expect(told).toEqual([])
  })

  it("asks for no cover or advert, which leads elsewhere", async () => {
    const link = document.createElement("a")
    link.href = "https://manga.example/other"
    pages()[2]!.replaceWith(link)
    const advert = document.createElement("img")
    advert.className = "page"
    advert.setAttribute("src", PLACEHOLDER)
    advert.addEventListener("appear", () => told.push(0))
    link.append(advert)
    await read()
    expect(told).toEqual([4, 5, 6])
  })
})

// Bilibili Manga draws the next two pages on canvases of their own, and mangaz has the next eight
// in an `<img>` each, all out of the document. The recorder hands them over.
describe("a reader that has the next pages ready out of the document", () => {
  const KINDS = ["canvas", "img"]
  /** The chapter's pages, those in the document too: each is ready once it has its `data-name`. */
  let made: HTMLElement[]
  /** What their names begin with. */
  let chapterName: string

  /** Those that were in the document: the recorder has them for no page to come from then on. */
  let shownBefore: WeakSet<HTMLElement>

  /** Answers for the recorder: with those of the next pages that are ready and weren't shown yet. */
  const reply = (event: Event) => {
    const count = Number((event as CustomEvent<string>).detail)
    const shown = made.indexOf(event.target as HTMLElement)
    const after = made.filter(
      (page, index) =>
        index > shown &&
        index <= shown + count &&
        !shownBefore.has(page) &&
        page.hasAttribute("data-name"),
    )
    for (const page of after) {
      document.dispatchEvent(new MouseEvent(MANGA_READY_PAGE_EVENT, { relatedTarget: page }))
    }
  }

  beforeEach(() => {
    isDrawn = true
    chapterName = "p"
    shownBefore = new WeakSet()
    document.addEventListener(MANGA_READY_PAGES_ASK_EVENT, reply, true)
    captureMock.mockImplementation(async (element) => ({
      kind: "source",
      method: "pixels",
      source: { kind: "bytes", base64: element.getAttribute("data-name") },
    }))
  })

  afterEach(() => document.removeEventListener(MANGA_READY_PAGES_ASK_EVENT, reply, true))

  /** A chapter of `count` pages, of which the first `done` are ready. */
  function make(kind: string, count: number, done = count) {
    made = Array.from({ length: count }, () => {
      const page = document.createElement(kind) as HTMLCanvasElement | HTMLImageElement
      page.className = "page"
      if (page instanceof HTMLCanvasElement) Object.assign(page, { width: 800, height: 1200 })
      return page
    })
    made.slice(0, done).forEach(finishPage)
  }

  /** Its reader is done with a page: an `<img>` shows a file made in the page. */
  function finishPage(page: HTMLElement) {
    const name = `${chapterName}${made.indexOf(page) + 1}`
    page.setAttribute("data-name", name)
    if (page instanceof HTMLImageElement) page.src = `blob:https://manga.example/${name}`
    else page.setAttribute("data-key", name)
  }

  /** The reader turns to these pages, which takes the last ones out. */
  async function turnTo(...numbers: number[]) {
    const shown = numbers.map((number) => made[number - 1]!)
    for (const page of shown) shownBefore.add(page)
    document.body.replaceChildren(...shown)
    // The browser tells of a change in the document at once, and of what is in the window soon after.
    await vi.advanceTimersByTimeAsync(0)
    seeOnly("all")
  }

  /** They come to a page that wasn't found before: it takes the next look at the document. */
  async function jumpTo(number: number) {
    await turnTo(number)
    await vi.advanceTimersByTimeAsync(250)
    seeOnly("all")
  }

  async function open(...numbers: number[]) {
    await turnTo(...numbers)
    const controller = await load()
    seeOnly("all")
    await controller.turnOn("button")
    await vi.advanceTimersByTimeAsync(0)
    return controller
  }

  function finish(...keys: string[]) {
    for (const key of keys) answer({ type: "result", id: jobOfKey(key), result: PAGE_RESULT })
  }

  it.each(KINDS)(
    "has the next four translated, each there as it is turned to: %s",
    async (kind) => {
      make(kind, 7)
      const controller = await open(1)
      expect(sentKeys()).toEqual(["p1", "p2", "p3", "p4", "p5"])
      finish("p1", "p2", "p3", "p4", "p5")
      expect(statuses(controller)).toEqual(["done"])

      await turnTo(2)
      expect(statuses(controller)).toEqual(["done"])
      await vi.advanceTimersByTimeAsync(500)
      await turnTo(3)
      expect(statuses(controller)).toEqual(["done"])
      await vi.advanceTimersByTimeAsync(500)
      expect(sentKeys()).toEqual(["p1", "p2", "p3", "p4", "p5", "p6", "p7"])
    },
  )

  it.each(KINDS)("sends one as soon as it is ready: %s", async (kind) => {
    make(kind, 3, 1)
    await open(1)
    expect(sentKeys()).toEqual(["p1"])
    finishPage(made[2]!)
    document.dispatchEvent(new Event(MANGA_PAGE_READIED_EVENT))
    await vi.advanceTimersByTimeAsync(0)
    expect(sentKeys()).toEqual(["p1", "p3"])
  })

  const ADDRESSES: [string, (number: number) => string][] = [
    ["one address for all pages", () => "/mc30124/595886"],
    ["an address for each page", (number) => `/view/444501/i:${number}`],
  ]

  it.each(
    KINDS.flatMap((kind) => ADDRESSES.map(([name, address]) => [kind, name, address] as const)),
  )("goes on with the same request as they turn on and back: %s, %s", async (kind, _, address) => {
    make(kind, 4)
    window.history.replaceState(null, "", address(1))
    const controller = await open(1)
    for (const key of ["p1", "p2", "p3", "p4"]) answer({ type: "working", id: jobOfKey(key) })
    for (const number of [2, 3, 2, 1]) {
      window.history.replaceState(null, "", address(number))
      await turnTo(number)
      await vi.advanceTimersByTimeAsync(600)
      expect(statuses(controller)).toEqual(["working"])
    }
    expect(sentKeys()).toEqual(["p1", "p2", "p3", "p4"])
    expect(posted).not.toContainEqual(expect.objectContaining({ type: "cancel", force: true }))
    finish("p2", "p1")
    expect(statuses(controller)).toEqual(["done"])
    await turnTo(2)
    expect(statuses(controller)).toEqual(["done"])
  })

  it("goes on with those under way as they turn back from the page it was turned on at", async () => {
    const address = ADDRESSES[1]![1]
    make("img", 12)
    window.history.replaceState(null, "", address(5))
    await open(5)
    for (const key of ["p5", "p6", "p7", "p8", "p9"]) answer({ type: "working", id: jobOfKey(key) })
    for (const number of [4, 3]) {
      window.history.replaceState(null, "", address(number))
      await jumpTo(number)
      await vi.advanceTimersByTimeAsync(1_000)
      answer({ type: "working", id: jobOfKey(`p${number}`) })
    }
    expect(sentKeys()).toEqual(["p5", "p6", "p7", "p8", "p9", "p4", "p3"])
    expect(posted).not.toContainEqual(expect.objectContaining({ type: "cancel", force: true }))
  })

  // mangaz lets go of a page that is two turns back, and makes another file of it for the next time.
  it("goes on with those under way as they turn back to a page that is made anew", async () => {
    const address = ADDRESSES[1]![1]
    make("img", 8)
    window.history.replaceState(null, "", address(1))
    await open(1)
    for (const number of [2, 3, 4]) {
      window.history.replaceState(null, "", address(number))
      await turnTo(number)
      await vi.advanceTimersByTimeAsync(600)
    }
    finish("p1", "p2", "p3", "p4")
    for (const key of ["p5", "p6", "p7", "p8"]) answer({ type: "working", id: jobOfKey(key) })
    posted = []
    made[1]!.setAttribute("src", "blob:https://manga.example/p2-again")
    window.history.replaceState(null, "", address(2))
    await jumpTo(2)
    await vi.advanceTimersByTimeAsync(1_000)
    expect(posted).not.toContainEqual(expect.objectContaining({ type: "cancel", force: true }))
  })

  it.each(KINDS)("ends those of a chapter that they leave for another: %s", async (kind) => {
    window.history.replaceState(null, "", "/mc30124/595886")
    make(kind, 4)
    await open(1)
    const requests = ["p1", "p2", "p3", "p4"].map(jobOfKey)
    for (const id of requests) answer({ type: "working", id })

    // The address changes only as the next chapter shows.
    document.body.replaceChildren()
    await vi.advanceTimersByTimeAsync(1_000)
    chapterName = "q"
    make(kind, 3)
    window.history.replaceState(null, "", "/mc30124/595899")
    await jumpTo(1)
    await vi.advanceTimersByTimeAsync(500)
    for (const id of requests) expect(posted).toContainEqual({ type: "cancel", id, force: true })
    expect(sentKeys().slice(4)).toEqual(["q1", "q2", "q3"])
  })

  it("ends those of a chapter that they leave for another where one `<img>` shows each page", async () => {
    window.history.replaceState(null, "", "/mc30124/595886")
    make("img", 4)
    await open(1)
    const requests = ["p1", "p2", "p3", "p4"].map(jobOfKey)
    for (const id of requests) answer({ type: "working", id })
    made.splice(1)
    chapterName = "q"
    window.history.replaceState(null, "", "/mc30124/595899")
    finishPage(made[0]!)
    await vi.advanceTimersByTimeAsync(1_000)
    for (const id of requests) expect(posted).toContainEqual({ type: "cancel", id, force: true })
  })

  it.each(KINDS)("goes on with those under way as they jump within a chapter: %s", async (kind) => {
    window.history.replaceState(null, "", "/mc30124/595886")
    make(kind, 30, 4)
    await open(1)
    for (const key of ["p1", "p2", "p3", "p4"]) answer({ type: "working", id: jobOfKey(key) })
    finishPage(made[19]!)
    await jumpTo(20)
    await vi.advanceTimersByTimeAsync(1_000)
    expect(sentKeys()).toEqual(["p1", "p2", "p3", "p4", "p20"])
    expect(posted).not.toContainEqual(expect.objectContaining({ type: "cancel", force: true }))
  })

  // mangaz numbers its pages: after the left one of two come more of them than after the right one.
  it.each([
    [1, 2],
    [2, 1],
  ])(
    "looks past the later of two pages side by side: %i, %i in the document",
    async (...turnedTo) => {
      make("img", 7)
      document.removeEventListener(MANGA_READY_PAGES_ASK_EVENT, reply, true)
      const within = (event: Event) => {
        const shown = made.indexOf(event.target as HTMLElement)
        const most = Number((event as CustomEvent<string>).detail)
        for (const page of made.slice(shown + 1, shown + 1 + most)) {
          if (page.isConnected) continue
          document.dispatchEvent(new MouseEvent(MANGA_READY_PAGE_EVENT, { relatedTarget: page }))
        }
      }
      document.addEventListener(MANGA_READY_PAGES_ASK_EVENT, within, true)
      await open(...turnedTo)
      document.removeEventListener(MANGA_READY_PAGES_ASK_EVENT, within, true)
      expect(sentKeys().slice(2)).toEqual(["p3", "p4", "p5", "p6"])
    },
  )

  // A reader may put the page it shows together on another canvas first.
  it("sends none that shows what a page does, nor what is too small for one", async () => {
    make("canvas", 4)
    made[1]!.setAttribute("data-key", "p1")
    Object.assign(made[2]!, { width: 80, height: 120 })
    await open(1)
    expect(sentKeys()).toEqual(["p1", "p4"])
  })

  it("asks for none where the site has no recorder", async () => {
    isDrawn = false
    make("canvas", 3)
    await open(1)
    expect(sentKeys()).toEqual(["p1"])
  })
})

// Lezhin has a box for each strip, and puts the picture in a window before it is seen.
describe("the empty boxes of the pages to come", () => {
  let told: Element[]
  const hear = (event: Event) => told.push(event.target as Element)

  beforeEach(() => {
    isDrawn = true
    told = []
    document.addEventListener(MANGA_PLACE_HURRY_EVENT, hear, true)
    const boxes = Array.from({ length: 8 }, () => document.createElement("div"))
    boxes[0]!.append(pages()[0]!)
    boxes[1]!.append(pages()[1]!)
    document.body.replaceChildren(...boxes)
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (
      this: HTMLElement,
    ) {
      const index = boxes.findIndex((box) => box.contains(this))
      return index === -1
        ? new DOMRect()
        : new DOMRect(0, index * PAGE_HEIGHT - scrollTop, 800, PAGE_HEIGHT)
    })
  })

  afterEach(() => document.removeEventListener(MANGA_PLACE_HURRY_EVENT, hear, true))

  it("are told to the site's reader, as far as the next four pages", async () => {
    const controller = await load()
    scrollTo(1)
    await vi.advanceTimersByTimeAsync(1_000)
    expect(told).toEqual([])
    await controller.turnOn("button")
    const boxes = [...document.body.children]
    expect(new Set(told)).toEqual(new Set(boxes.slice(2, 5)))
    scrollTo(2)
    await vi.advanceTimersByTimeAsync(1_000)
    expect(new Set(told)).toEqual(new Set(boxes.slice(2, 6)))
  })

  it("aren't where the site has no recorder that could tell it", async () => {
    isDrawn = false
    const controller = await load()
    scrollTo(1)
    await controller.turnOn("button")
    await vi.advanceTimersByTimeAsync(1_000)
    expect(told).toEqual([])
  })
})

describe("a canvas page", () => {
  it("is sent again when its reader drew the rest of it", async () => {
    canvasChapter(["half of a"])
    const controller = await load()
    scrollTo(1)
    await controller.turnOn("button")
    await vi.advanceTimersByTimeAsync(0)
    const half = jobOfKey("half of a")
    answer({ type: "working", id: half })

    drawOn(1, "a")
    await vi.advanceTimersByTimeAsync(500)
    expect(posted).toContainEqual({ type: "cancel", id: half, force: true })
    expect(sentKeys()).toEqual(["half of a", "a"])
  })

  it("is asked of its reader once it is one of the next four, and goes as it is drawn", async () => {
    const asked = new Set<number>()
    const onAsked = ({ target }: Event) => asked.add(pages().indexOf(target as HTMLElement) + 1)
    document.addEventListener(MANGA_CANVAS_HURRY_EVENT, onAsked, true)
    canvasChapter(["a", null, null, null, null, null, null])
    const controller = await load()
    scrollTo(1)
    await vi.advanceTimersByTimeAsync(1_000)
    expect([...asked]).toEqual([])

    await controller.turnOn("button")
    await vi.advanceTimersByTimeAsync(0)
    expect([...asked]).toEqual([2, 3, 4, 5])
    drawOn(3, "c")
    await vi.advanceTimersByTimeAsync(0)
    expect(sentKeys()).toEqual(["a", "c"])
    document.removeEventListener(MANGA_CANVAS_HURRY_EVENT, onAsked, true)
  })

  // Off and on again is how a reader looks at the original.
  it("never gets another page's translation as it turns on again", async () => {
    canvasChapter(["a", "b", "c", "d", "e", "f"])
    const controller = await load()
    scrollTo(1)
    await controller.turnOn("button")
    await vi.advanceTimersByTimeAsync(0)
    answer({ type: "result", id: jobOfKey("a"), result: PAGE_RESULT })

    controller.onButtonClick()
    await controller.turnOn("button")
    await vi.advanceTimersByTimeAsync(0)
    expect(statuses(controller)).toEqual(["done", "working", "working", "working", "working"])
  })
})

// One <img> or one canvas for the whole chapter: the reader puts the next page in it.
describe.each([
  [
    "<img>",
    {
      open: () => chapter(1),
      turnTo: (index: number) => {
        pages()[0]!.setAttribute("data-loading", "")
        pages()[0]!.setAttribute("src", `https://manga.example/c1/${index}.jpg`)
      },
      show: (index: number) => {
        pages()[0]!.removeAttribute("data-loading")
        pages()[0]!.setAttribute("src", `https://manga.example/c1/${index}.jpg`)
        pages()[0]!.dispatchEvent(new Event("load"))
      },
      job: jobOf,
    },
  ],
  [
    "canvas",
    {
      open: () => canvasChapter(["page 1"]),
      turnTo: () => {
        pages()[0]!.setAttribute("data-loading", "")
        pages()[0]!.dispatchEvent(new CustomEvent(MANGA_CANVAS_DRAWN_EVENT, { bubbles: true }))
      },
      show: (index: number) => drawOn(1, `page ${index}`),
      job: (index: number) => jobOfKey(`page ${index}`),
    },
  ],
] as const)("a reader that shows its pages in one %s", (_, reader) => {
  async function translated() {
    reader.open()
    const controller = await load()
    scrollTo(1)
    await controller.turnOn("button")
    await vi.advanceTimersByTimeAsync(0)
    answer({ type: "result", id: reader.job(1), result: PAGE_RESULT })
    expect(statuses(controller)).toEqual(["done"])
    return controller
  }

  it("has nothing of the last page over the next one, which goes once the reader stays", async () => {
    const controller = await translated()
    // It is loading.
    reader.turnTo(2)
    await vi.advanceTimersByTimeAsync(300)
    expect(statuses(controller)).toEqual([])
    reader.show(2)
    expect(translations()).toHaveLength(1)
    await vi.advanceTimersByTimeAsync(500)
    expect(statuses(controller)).toEqual(["working"])

    // The one after was ready.
    answer({ type: "result", id: reader.job(2), result: PAGE_RESULT })
    expect(statuses(controller)).toEqual(["done"])
    reader.show(3)
    expect(statuses(controller)).toEqual([])
  })

  // Where the recorder doesn't come, such as to a site of the reader's own rules.
  it("is found out to show another one when nothing tells, unless it never rests", async () => {
    canvasChapter(["print:a"])
    const controller = await load()
    scrollTo(1)
    await controller.turnOn("button")
    await vi.advanceTimersByTimeAsync(0)
    answer({ type: "result", id: jobOfKey("print:a"), result: PAGE_RESULT })

    const canvas = pages()[0]!
    for (let frame = 0; frame < 5; frame++) {
      canvas.setAttribute("data-key", `print:frame ${frame}`)
      await vi.advanceTimersByTimeAsync(1_000)
    }
    expect(statuses(controller)).toEqual(["done"])

    canvas.setAttribute("data-key", "print:b")
    await vi.advanceTimersByTimeAsync(3_000)
    expect(sentKeys()).toEqual(["print:a", "print:b"])
    expect(statuses(controller)).toEqual(["working"])
  })

  it("isn't charged for the pages the reader turns past", async () => {
    await translated()
    for (const index of [2, 3, 4, 5]) {
      reader.show(index)
      await vi.advanceTimersByTimeAsync(400)
    }
    await vi.advanceTimersByTimeAsync(100)
    expect(translations()).toHaveLength(2)
    expect(reader.job(5)).toBeTruthy()
  })

  it("shows a page's translation at once when the reader turns back to it", async () => {
    const controller = await translated()
    reader.show(2)
    expect(statuses(controller)).toEqual([])
    reader.show(1)
    expect(statuses(controller)).toEqual(["done"])
    await vi.advanceTimersByTimeAsync(1_000)
    expect(translations()).toHaveLength(1)
  })

  it("leaves a page the reader restored as it is, also as they turn back to it", async () => {
    const controller = await translated()
    controller.dismiss(controller.getSnapshot().pages[0]!.id)
    reader.show(1)
    await vi.advanceTimersByTimeAsync(1_000)
    expect(statuses(controller)).toEqual([])
    expect(translations()).toHaveLength(1)

    reader.show(2)
    await vi.advanceTimersByTimeAsync(1_000)
    expect(statuses(controller)).toEqual(["working"])
    reader.show(1)
    await vi.advanceTimersByTimeAsync(1_000)
    expect(statuses(controller)).toEqual([])
    expect(translations()).toHaveLength(2)

    // Turned off and on, it is translated like the others.
    controller.onButtonClick()
    await controller.turnOn("button")
    expect(statuses(controller)).toEqual(["done"])
  })

  // A reader that takes a page's element away as it turns, and makes a new one to turn back to it.
  it.each([
    ["shows a page's translation again", false, ["done"]],
    ["leaves a page the reader restored as it is", true, []],
  ])("%s on a new element, without a request", async (_case, restored, expected) => {
    const controller = await translated()
    if (restored) controller.dismiss(controller.getSnapshot().pages[0]!.id)
    pages()[0]!.remove()
    await vi.advanceTimersByTimeAsync(300)
    reader.open()
    await vi.advanceTimersByTimeAsync(300)
    scrollTo(1)
    await vi.advanceTimersByTimeAsync(1_000)
    expect(statuses(controller)).toEqual(expected)
    expect(translations()).toHaveLength(1)
  })

  it("shows the original of a page the reader turned back to it, also on a new element, until they want the translation", async () => {
    const controller = await translated()
    controller.keepOriginal(controller.getSnapshot().pages[0]!.id, true)
    expect(originals(controller)).toEqual([["kept"], [true]])

    pages()[0]!.remove()
    await vi.advanceTimersByTimeAsync(300)
    reader.open()
    await vi.advanceTimersByTimeAsync(300)
    scrollTo(1)
    await vi.advanceTimersByTimeAsync(1_000)
    expect(originals(controller)).toEqual([["kept"], [true]])

    controller.keepOriginal(controller.getSnapshot().pages[0]!.id, false)
    expect(originals(controller)).toEqual([[null], [false]])
    expect(translations()).toHaveLength(1)
  })

  it("shows every original while the shortcut is held, and then what was there before", async () => {
    const controller = await translated()
    controller.holdOriginals(true)
    expect(originals(controller)).toEqual([["held"], [true]])
    controller.holdOriginals(false)
    expect(originals(controller)).toEqual([[null], [false]])

    controller.keepOriginal(controller.getSnapshot().pages[0]!.id, true)
    controller.holdOriginals(true)
    controller.holdOriginals(false)
    expect(originals(controller)).toEqual([["kept"], [true]])
  })

  it("shows a translation that comes while the shortcut is held once that is let go", async () => {
    const controller = await translated()
    controller.holdOriginals(true)
    reader.show(2)
    await vi.advanceTimersByTimeAsync(1_000)
    answer({ type: "result", id: reader.job(2), result: PAGE_RESULT })
    await vi.advanceTimersByTimeAsync(100)
    expect(statuses(controller)).toEqual(["done"])
    expect(originals(controller)).toEqual([["held"], [true]])
    controller.holdOriginals(false)
    expect(originals(controller)).toEqual([[null], [false]])
  })

  it("shows nothing over the pages the reader turns to with manga translation off", async () => {
    const controller = await translated()
    controller.onButtonClick()
    reader.show(2)
    reader.show(1)
    await vi.advanceTimersByTimeAsync(1_000)
    expect(statuses(controller)).toEqual([])
    expect(translations()).toHaveLength(1)
  })
})

describe("the original of a page the reader turned back", () => {
  it("gives way to the translation as manga is turned on again after the pages ran out", async () => {
    chapter(1)
    const controller = await load()
    scrollTo(1)
    await controller.turnOn("button")
    await vi.advanceTimersByTimeAsync(0)
    answer({ type: "result", id: jobOf(1), result: PAGE_RESULT })
    controller.keepOriginal(controller.getSnapshot().pages[0]!.id, true)
    addPage(2)
    await vi.advanceTimersByTimeAsync(1_000)
    const data = { ...USAGE, remainingPages: 0, pages: 1 }
    answer({ type: "failure", id: jobOf(2), failure: { kind: "quota", data } })
    expect(controller.getSnapshot().enabled).toBe(false)
    expect(originals(controller)).toEqual([["kept"], [true, false]])

    await controller.turnOn("button")
    await vi.advanceTimersByTimeAsync(0)
    expect(originals(controller)).toEqual([
      [null, null],
      [false, false],
    ])
  })

  it("shows on every element with that page's picture, as their eyes say", async () => {
    canvasChapter(["a", "a"])
    const controller = await load()
    scrollTo(1)
    await controller.turnOn("button")
    await vi.advanceTimersByTimeAsync(0)
    answer({ type: "result", id: jobOfKey("a"), result: PAGE_RESULT })
    const [first, second] = controller.getSnapshot().pages
    controller.keepOriginal(first!.id, true)
    expect(originals(controller)).toEqual([
      ["kept", "kept"],
      [true, true],
    ])
    controller.keepOriginal(second!.id, false)
    expect(originals(controller)).toEqual([
      [null, null],
      [false, false],
    ])
  })
})

// The document holds the page on screen alone, or hides the others; the site has the next ones loaded.
describe("a reader that shows one page at a time", () => {
  /** The browser tells of these pages' pictures as loaded: asked for all at once, after the last ones. */
  let hearOf: (...addresses: string[]) => void = () => {}

  beforeEach(() => {
    vi.stubGlobal(
      "PerformanceObserver",
      class {
        constructor(callback: (list: { getEntries: () => unknown[] }) => void) {
          let startTime = 0
          hearOf = (...addresses) => {
            startTime++
            callback({
              getEntries: () =>
                addresses.map((name) => ({ name, initiatorType: "img", startTime })),
            })
          }
        }
        observe() {}
        disconnect() {}
      },
    )
    chapter(1)
    // jsdom loads no picture.
    vi.spyOn(HTMLImageElement.prototype, "complete", "get").mockReturnValue(true)
  })

  const file = (index: number) => `https://manga.example/c1/${index}.jpg`

  /** The site has the pictures of pages `first` to `last` loaded. */
  function preload(first: number, last: number, address = file) {
    hearOf(...Array.from({ length: last - first + 1 }, (_, index) => address(first + index)))
  }

  /** The page's own `<img>` shows another picture. */
  function show(index: number, address = file) {
    pages()[0]!.setAttribute("src", address(index))
    pages()[0]!.dispatchEvent(new Event("load"))
  }

  /** The reader takes the page's `<img>` out, and puts another in its place. */
  async function replace(index: number) {
    pages()[0]!.remove()
    addPage(index)
    await vi.advanceTimersByTimeAsync(250)
    scrollTo(1)
  }

  /** Every page is in the document, in this order, and only `index` is shown. */
  function showOnly(index: number) {
    for (const page of pages()) page.style.display = numberOf(page) === index ? "" : "none"
  }

  /** What is hidden has no size. */
  function measureHidden() {
    const rects = vi.spyOn(HTMLElement.prototype, "getBoundingClientRect")
    rects.mockImplementation(function (this: HTMLElement) {
      const isThere = pages().includes(this) && this.style.display !== "none"
      return isThere ? new DOMRect(0, 0, 800, PAGE_HEIGHT) : new DOMRect()
    })
  }

  /** A hidden page came on screen. */
  async function turnHidden(index: number) {
    showOnly(index)
    await vi.advanceTimersByTimeAsync(250)
    seeOnly(pages().indexOf(pageOf(index)) + 1)
  }

  async function open(ahead = 3) {
    const controller = await load()
    preload(1, 1 + ahead)
    scrollTo(1)
    await controller.turnOn("button")
    await vi.advanceTimersByTimeAsync(0)
    return controller
  }

  function working(...indexes: number[]) {
    for (const index of indexes) answer({ type: "working", id: jobOf(index) })
  }

  function finish(...indexes: number[]) {
    for (const index of indexes) {
      answer({ type: "result", id: jobOf(index), result: PAGE_RESULT })
    }
  }

  async function failTwice(index: number) {
    for (let time = 0; time < 2; time++) {
      answer({ type: "failure", id: jobOf(index), failure: { kind: "failed" } })
      await vi.advanceTimersByTimeAsync(0)
    }
  }

  it("has the next pages translated that the site has loaded, and shows them on the turn", async () => {
    const controller = await open()
    expect(translations().map(({ priority }) => priority)).toEqual([0, 2, 3, 4])
    expect(sentPages()).toEqual([1, 2, 3, 4])
    finish(1, 2, 3, 4)
    // They have no place on the page: no bar, that is.
    expect(statuses(controller)).toEqual(["done"])

    show(2)
    expect(statuses(controller)).toEqual(["done"])
    preload(5, 5)
    await vi.advanceTimersByTimeAsync(500)
    expect(sentPages()).toEqual([1, 2, 3, 4, 5])
  })

  it.each([
    ["done", finish],
    ["under way", working],
  ])(
    "goes on ahead once a page they turn to is there, however late, where it is %s",
    async (_, be) => {
      await open(4)
      be(1, 2, 3, 4, 5)
      preload(6, 6)
      pages()[0]!.setAttribute("data-loading", "")
      pages()[0]!.setAttribute("src", file(2))
      await vi.advanceTimersByTimeAsync(3_000)
      expect(sentPages()).toEqual([1, 2, 3, 4, 5])
      pages()[0]!.removeAttribute("data-loading")
      pages()[0]!.dispatchEvent(new Event("load"))
      await vi.advanceTimersByTimeAsync(1_000)
      expect(sentPages()).toEqual([1, 2, 3, 4, 5, 6])
    },
  )

  it("keeps a page that they turn to in the line while its picture is slow to come", async () => {
    await open()
    const id = jobOf(2)
    answer({ type: "queued", id, startsAt: Date.now() + 60_000 })
    pages()[0]!.setAttribute("data-loading", "")
    pages()[0]!.setAttribute("src", file(2))
    await vi.advanceTimersByTimeAsync(3_000)
    expect(posted).not.toContainEqual(expect.objectContaining({ type: "cancel", id }))
  })

  it("shows them at once in one that has a new element for each page", async () => {
    const controller = await open()
    finish(1, 2, 3, 4)
    await replace(2)
    expect(statuses(controller)).toEqual(["done"])
    await vi.advanceTimersByTimeAsync(500)
    expect(sentPages()).toEqual([1, 2, 3, 4])
  })

  it("tells of them as looked ahead at, wherever the reader turns to them", async () => {
    await open()
    await vi.advanceTimersByTimeAsync(750)
    finish(1, 2)
    await vi.advanceTimersByTimeAsync(1000)
    show(2)
    await vi.advanceTimersByTimeAsync(1000)
    // On a new element too, with the background still at it.
    working(3)
    await replace(3)
    await vi.advanceTimersByTimeAsync(2000)
    finish(3)
    await vi.advanceTimersByTimeAsync(1000)
    // The site had nothing of it before.
    show(9)
    await vi.advanceTimersByTimeAsync(3000)
    finish(9)
    await vi.advanceTimersByTimeAsync(1000)
    expect(toldReads()).toEqual([
      ["opening", 1, "translated"],
      ["ready", 0, "translated"],
      ["working", 2, "translated"],
      ["late", 3, "translated"],
    ])
  })

  it("tells of one that is ready as that, also while it is drawn", async () => {
    await open()
    await vi.advanceTimersByTimeAsync(750)
    finish(1, 2)
    await vi.advanceTimersByTimeAsync(1000)
    drawing.ms = 300
    show(2)
    await vi.advanceTimersByTimeAsync(2000)
    expect(toldReads()).toEqual([
      ["opening", 1, "translated"],
      ["ready", 0, "translated"],
    ])
  })

  it("tells of one as asked for late where nothing came of looking ahead", async () => {
    await open()
    await vi.advanceTimersByTimeAsync(750)
    finish(1)
    answer({ type: "failure", id: jobOf(2), failure: REFUSED })
    await vi.advanceTimersByTimeAsync(1000)
    show(2)
    await vi.advanceTimersByTimeAsync(3000)
    finish(2)
    await vi.advanceTimersByTimeAsync(1000)
    expect(toldReads()).toEqual([
      ["opening", 1, "translated"],
      ["late", 3, "translated"],
    ])
  })

  it("tells of one as looked ahead at that is tried once more before the reader", async () => {
    await open()
    await vi.advanceTimersByTimeAsync(750)
    finish(1)
    await vi.advanceTimersByTimeAsync(1000)
    show(2)
    await vi.advanceTimersByTimeAsync(1000)
    answer({ type: "failure", id: jobOf(2), failure: { kind: "failed" } })
    await vi.advanceTimersByTimeAsync(2000)
    finish(2)
    await vi.advanceTimersByTimeAsync(1000)
    expect(toldReads()).toEqual([
      ["opening", 1, "translated"],
      ["working", 3, "translated"],
    ])
  })

  it.each([
    ["the same element", async (index: number) => show(index)],
    ["another element", replace],
  ])(
    "tells of one as looked ahead at that was done while turned away from, in %s",
    async (_, turnTo) => {
      await open()
      await vi.advanceTimersByTimeAsync(750)
      finish(1)
      await vi.advanceTimersByTimeAsync(1000)
      await turnTo(2)
      await vi.advanceTimersByTimeAsync(2000)
      await turnTo(1)
      await vi.advanceTimersByTimeAsync(500)
      finish(2)
      await vi.advanceTimersByTimeAsync(500)
      await turnTo(2)
      await vi.advanceTimersByTimeAsync(1000)
      expect(toldReads()).toEqual([
        ["opening", 1, "translated"],
        ["working", 2, "translated"],
      ])
    },
  )

  it("tells of both that come on screen together as asked for late, where they were", async () => {
    addPage(2)
    const controller = await load()
    scrollTo(1)
    seeOnly("all")
    // The end of one, and the start of the other.
    scrollTop = 800
    await controller.turnOn("button")
    await vi.advanceTimersByTimeAsync(1000)
    for (const [at, index] of [11, 12].entries()) {
      pages()[at]!.setAttribute("src", file(index))
      pages()[at]!.dispatchEvent(new Event("load"))
    }
    await vi.advanceTimersByTimeAsync(3000)
    finish(11, 12)
    await vi.advanceTimersByTimeAsync(1000)
    expect(toldReads()).toEqual([
      ["late", 3, "translated"],
      ["late", 3, "translated"],
    ])
  })

  it("has no more than four ahead, and only one of long strips", async () => {
    await open(8)
    expect(sentPages()).toEqual([1, 2, 3, 4, 5])
  })

  it("has only the next of long strips", async () => {
    chapter(1, STRIP_HEIGHT)
    await open()
    expect(sentPages()).toEqual([1, 2])
  })

  it("hears of a picture that loads later", async () => {
    await open(0)
    expect(sentPages()).toEqual([1])
    preload(2, 2)
    await vi.advanceTimersByTimeAsync(0)
    expect(sentPages()).toEqual([1, 2])
  })

  it("asks twice at most for a page that fails, and says so once the reader is there", async () => {
    const controller = await open()
    finish(1, 3, 4)
    await failTwice(2)
    preload(5, 5)
    await vi.advanceTimersByTimeAsync(5_000)
    expect(sentPages().filter((page) => page === 2)).toHaveLength(2)
    show(2)
    expect(statuses(controller)).toEqual(["failed"])
    await vi.advanceTimersByTimeAsync(1_000)
    // And no more when they turn back, and it is ahead again.
    show(1)
    await vi.advanceTimersByTimeAsync(1_000)
    expect(sentPages().filter((page) => page === 2)).toHaveLength(2)

    show(2)
    controller.retry(controller.getSnapshot().pages[0]!.id)
    await vi.advanceTimersByTimeAsync(0)
    expect(statuses(controller)).toEqual(["working"])
    expect(sentPages().filter((page) => page === 2)).toHaveLength(3)
  })

  // The background can't have it by its address: that is one of the ways a page has.
  it("leaves a picture it can't have to the page, and says nothing of it", async () => {
    const controller = await open()
    const id = jobOf(2)
    for (const index of [2, 3, 4]) {
      answer({ type: "failure", id: jobOf(index), failure: REFUSED })
    }
    await vi.advanceTimersByTimeAsync(5_000)
    expect(posted).toContainEqual({ type: "cancel", id, force: true })
    expect(sentPages()).toEqual([1, 2, 3, 4])
    expect(controller.getSnapshot().enabled).toBe(true)
    expect(toastAddMock).not.toHaveBeenCalled()
    // What the page is let read, the site's scripts can read too: nothing that doesn't show yet.
    expect(captureMock.mock.calls.every(([, after]) => after === null)).toBe(true)

    show(2)
    await vi.advanceTimersByTimeAsync(500)
    expect(sentPages()).toEqual([1, 2, 3, 4, 2])
    captureMock.mockResolvedValueOnce({
      kind: "source",
      method: "file",
      source: { kind: "bytes", base64: "AAAA" },
    })
    answer({ type: "failure", id: jobOf(2), failure: REFUSED })
    await vi.advanceTimersByTimeAsync(0)
    expect(captureMock).toHaveBeenLastCalledWith(pages()[0], "address", true)
    expect(translations().at(-1)!.source).toEqual({ kind: "bytes", base64: "AAAA" })
  })

  it("finds out as ever that a site keeps its pictures, whatever is still under way ahead", async () => {
    const controller = await open()
    captureMock.mockResolvedValue(UNREADABLE)
    answer({ type: "failure", id: jobOf(1), failure: REFUSED })
    await vi.advanceTimersByTimeAsync(0)
    expect(controller.getSnapshot().enabled).toBe(false)
    expect(toastAddMock).toHaveBeenCalledWith(expect.objectContaining({ id: "manga-blocked" }))
  })

  it.each([
    ["the pages ran out", { kind: "quota", data: { ...USAGE, remainingPages: 0, pages: 1 } }],
    ["the credit ran out", { kind: "credit", resetAt: null }],
    ["the session ended", { kind: "signedOut" }],
    ["the account isn't let in", { kind: "restricted" }],
  ] as const)("sends nothing more once %s", async (_, failure) => {
    const controller = await open()
    finish(1)
    const waiting = [3, 4].map(jobOf)
    answer({ type: "failure", id: jobOf(2), failure })
    for (const id of waiting) {
      expect(posted).toContainEqual(expect.objectContaining({ type: "cancel", id }))
    }
    for (const index of [2, 3, 4]) {
      show(index)
      preload(index + 3, index + 3)
      await vi.advanceTimersByTimeAsync(1_000)
    }
    expect(controller.getSnapshot().enabled).toBe(false)
    expect(sentPages()).toEqual([1, 2, 3, 4])
  })

  it.each([
    ["as the reader came back", false],
    ["as a page was sent", true],
  ])("goes on once an account that was refused %s is let in again", async (_, wasSent) => {
    let allowed = true
    answerAccess(() => allowed)
    const comeBack = async () => {
      look("hidden")
      look("visible")
      await vi.advanceTimersByTimeAsync(0)
    }
    const controller = await open()
    finish(1)
    allowed = false
    if (wasSent) answer({ type: "failure", id: jobOf(2), failure: { kind: "restricted" } })
    else await comeBack()
    expect(controller.getSnapshot()).toMatchObject({ available: false, enabled: false })

    // Nothing watches the pages now, and the site goes on loading pictures.
    show(2)
    preload(5, 5)
    await vi.advanceTimersByTimeAsync(1_000)
    allowed = true
    await comeBack()
    expect(controller.getSnapshot().available).toBe(true)
    posted = []
    seeOnly(1)
    await controller.turnOn("button")
    await vi.advanceTimersByTimeAsync(0)
    expect(sentPages()).toEqual([2, 3, 4, 5])
  })

  it("has them sent again when the background is gone, and keeps it awake for them alone", async () => {
    const controller = await open()
    finish(1)
    await vi.advanceTimersByTimeAsync(20_000)
    expect(posted).toContainEqual({ type: "ping" })

    disconnectPort!()
    await vi.advanceTimersByTimeAsync(0)
    expect(sentPages()).toEqual([1, 2, 3, 4, 2, 3, 4])
    show(2)
    await vi.advanceTimersByTimeAsync(500)
    finish(2)
    expect(statuses(controller)).toEqual(["done"])
  })

  it("knows a picture by its file where every address has a token of its own", async () => {
    let token = 0
    const address = (index: number) => `${file(index)}?cid=77&key=${`${token++}`.padStart(32, "0")}`
    pages()[0]!.setAttribute("src", address(1))
    const controller = await load()
    preload(2, 4, address)
    scrollTo(1)
    await controller.turnOn("button")
    await vi.advanceTimersByTimeAsync(0)
    expect(translations()).toHaveLength(4)
    for (const { id } of translations()) answer({ type: "result", id, result: PAGE_RESULT })

    for (const index of [2, 3, 2, 1]) {
      show(index, address)
      expect(statuses(controller)).toEqual(["done"])
      preload(index, 4, address)
      await vi.advanceTimersByTimeAsync(1_000)
    }
    expect(translations()).toHaveLength(4)
  })

  it("takes no page for one of another chapter that only a long number tells apart", async () => {
    const inChapter = (id: string) => (index: number) =>
      `https://manga.example/${index}.jpg?chapter=${id}`
    const one = inChapter("65a1f0c2b7d94e3f8a6b1c2d")
    const two = inChapter("65a1f0c2b7d94e3f8a6b1c2e")
    pages()[0]!.setAttribute("src", one(1))
    const controller = await load()
    preload(1, 4, one)
    scrollTo(1)
    await controller.turnOn("button")
    await vi.advanceTimersByTimeAsync(0)
    for (const { id } of translations()) answer({ type: "result", id, result: PAGE_RESULT })

    show(1, two)
    expect(statuses(controller)).toEqual([])
    preload(1, 4, two)
    await vi.advanceTimersByTimeAsync(500)
    expect(translations().map(({ source }) => source.kind === "url" && source.url)).toEqual(
      [one, two].flatMap((address) => [1, 2, 3, 4].map(address)),
    )
  })

  it("counts from the later of two pages side by side, whichever is first in the document", async () => {
    pages()[0]!.setAttribute("src", file(2))
    addPage(1)
    const controller = await load()
    preload(1, 6)
    seeOnly("all")
    await controller.turnOn("button")
    await vi.advanceTimersByTimeAsync(0)
    expect(sentPages()).toEqual([2, 1, 3, 4, 5, 6])
  })

  it("goes on with both of two pages side by side as the reader turns", async () => {
    addPage(2)
    const controller = await load()
    preload(1, 6)
    seeOnly("all")
    await controller.turnOn("button")
    await vi.advanceTimersByTimeAsync(0)
    working(1, 2)
    const requests = [1, 2].map(jobOf)
    const turnTo = async (...indexes: number[]) => {
      for (const [at, index] of indexes.entries()) {
        pages()[at]!.setAttribute("src", file(index))
        pages()[at]!.dispatchEvent(new Event("load"))
      }
      await vi.advanceTimersByTimeAsync(600)
    }
    await turnTo(3, 4)
    for (const id of requests) {
      expect(posted).not.toContainEqual({ type: "cancel", id, force: true })
    }
    await turnTo(1, 2)
    expect(statuses(controller)).toEqual(["working", "working"])
    expect(sentPages().filter((page) => page! <= 2)).toEqual([1, 2])
  })

  // GlobalComix: each file is in a folder of its own, named with a hash, and loaded with others at once.
  describe("under names that only the site's list puts in order", () => {
    const FOLDERS = ["", "c7f", "0ab", "e41", "9d5", "3bc", "71a", "f08", "5e2"]
    const LIST = "https://api.example/pages/1"
    const named = (index: number) => `https://manga.example/p/${FOLDERS[index]}/page.jpg`
    const sent = () =>
      translations().map(({ source }) =>
        source.kind === "url" ? FOLDERS.findIndex((_, index) => named(index) === source.url) : null,
      )
    const job = (index: number) => translations()[sent().lastIndexOf(index)]!.id

    beforeEach(() => {
      pageList = "api.example/pages/"
      vi.stubGlobal("fetch", async () => new Response(JSON.stringify({ keys: FOLDERS })))
    })

    /** The reader opens the chapter at a page; `loaded` is what the site has loaded by then. */
    async function openAt(index: number, loaded: number[]) {
      show(index, named)
      const controller = await load()
      hearOf(LIST)
      hearOf(...loaded.map(named))
      scrollTo(1)
      await controller.turnOn("button")
      await vi.advanceTimersByTimeAsync(0)
      return controller
    }

    it("has the next four translated, each there as it is turned to", async () => {
      const controller = await openAt(1, [1, 4, 2, 6, 5, 3])
      expect(sent()).toEqual([1, 2, 3, 4, 5])
      for (const index of [1, 2]) {
        answer({ type: "result", id: job(index), result: PAGE_RESULT })
      }
      show(2, named)
      expect(statuses(controller)).toEqual(["done"])
      await vi.advanceTimersByTimeAsync(500)
      expect(sent()).toEqual([1, 2, 3, 4, 5, 6])
    })

    it("has none translated that come before the page that the chapter is opened at", async () => {
      await openAt(3, [3, 1, 2, 6, 4, 5, 8, 7])
      expect(sent()).toEqual([3, 4, 5, 6, 7])
    })

    it("goes on with the same request as the reader turns past a page and back", async () => {
      const controller = await openAt(1, [1, 2, 3, 4, 5])
      for (const index of sent()) answer({ type: "working", id: job(index!) })
      for (const index of [2, 3, 2, 1]) {
        show(index, named)
        await vi.advanceTimersByTimeAsync(600)
        expect(statuses(controller)).toEqual(["working"])
      }
      expect(sent()).toEqual([1, 2, 3, 4, 5])
      expect(posted).not.toContainEqual(expect.objectContaining({ type: "cancel", force: true }))
    })

    it("ends those of a chapter that the reader leaves for another", async () => {
      await openAt(1, [1, 2, 3, 4, 5])
      const requests = sent().map((index) => job(index!))
      for (const id of requests) answer({ type: "working", id })
      show(1, () => "https://manga.example/two/2d8/page.jpg")
      await vi.advanceTimersByTimeAsync(500)
      expect(requests).toHaveLength(5)
      for (const id of requests) expect(posted).toContainEqual({ type: "cancel", id, force: true })
    })
  })

  describe("and keeps the others hidden", () => {
    async function openHidden(index = 1) {
      measureHidden()
      showOnly(index)
      const controller = await load()
      seeOnly(pages().indexOf(pageOf(index)) + 1)
      await controller.turnOn("button")
      await vi.advanceTimersByTimeAsync(0)
      return controller
    }

    it("has those translated that are loaded, and shows them on the turn", async () => {
      chapter(6)
      for (const index of [4, 5, 6]) pageOf(index).setAttribute("data-loading", "")
      const controller = await openHidden()
      expect(sentPages()).toEqual([1, 2, 3])
      finish(1, 2, 3)
      await turnHidden(2)
      expect(statuses(controller)).toEqual(["done"])

      pageOf(4).removeAttribute("data-loading")
      await vi.advanceTimersByTimeAsync(500)
      expect(sentPages()).toEqual([1, 2, 3, 4])
      // Hidden, the page before is none.
      expect(controller.getSnapshot().pages).toHaveLength(1)
    })

    it.each([
      ["with the last page first in the document", null],
      ["where the site's rule goes by how the pages lie", "body"],
    ])("goes by the numbers in their names %s", async (_, rule) => {
      rightToLeft = rule
      chapter(8)
      for (const page of pages()) document.body.prepend(page)
      await openHidden(3)
      expect(sentPages()).toEqual([3, 4, 5, 6, 7])
    })

    it("sends no page twice that is twice in the document", async () => {
      chapter(4)
      addPage(1)
      await openHidden(2)
      expect(sentPages()).toEqual([2, 3, 4])
    })

    it("goes by the document's order without numbers, as far as it is loaded", async () => {
      chapter(5)
      for (const page of pages()) {
        page.setAttribute("src", `https://manga.example/${"abcde"[numberOf(page) - 1]}.jpg`)
      }
      const [first, , , fourth] = pages()
      fourth!.setAttribute("data-loading", "")
      measureHidden()
      for (const page of pages()) page.style.display = page === first ? "" : "none"
      const controller = await load()
      seeOnly(1)
      await controller.turnOn("button")
      await vi.advanceTimersByTimeAsync(0)
      expect(
        translations().map(({ source }) => source.kind === "url" && source.url.at(-5)),
      ).toEqual(["a", "b", "c"])
    })

    describe.each([
      [
        "hashes",
        (index: number) => `https://manga.example/c1/${"kafbd"[index - 1]}38-${index}.jpg`,
      ],
      ["a folder of its own", (index: number) => `https://manga.example/${index}f3a/${index}.jpg`],
    ])("under names that can't be compared: %s", (_, address) => {
      /** The site has a page's picture in two sizes, which its key names both. */
      function addSizes(page: HTMLElement) {
        const source = page.getAttribute("src")!
        const sizes = `${source} 1x, ${source}?size=2 2x`
        page.setAttribute("srcset", sizes)
        page.setAttribute("data-key", `img:${source} ${sizes}`)
      }

      /** Pages 1 to 5, and the `copies` of some of them behind. */
      async function openNamed(
        copies: number[] = [],
        addMore: (page: HTMLElement) => void = () => {},
      ) {
        chapter(5)
        copies.forEach(addPage)
        for (const page of pages()) {
          page.setAttribute("src", address(numberOf(page)))
          addMore(page)
        }
        measureHidden()
        for (const [at, page] of pages().entries()) page.style.display = at === 0 ? "" : "none"
        const controller = await load()
        seeOnly(1)
        await controller.turnOn("button")
        await vi.advanceTimersByTimeAsync(0)
        return controller
      }

      it("goes on with the same requests as the reader turns past them, and back", async () => {
        const controller = await openNamed()
        expect(sentPages()).toEqual([1, 2, 3, 4, 5])
        working(1, 2, 3, 4, 5)
        for (const index of [2, 1, 5, 1]) {
          await turnHidden(index)
          await vi.advanceTimersByTimeAsync(1_000)
        }
        expect(statuses(controller)).toEqual(["working"])
        expect(sentPages()).toEqual([1, 2, 3, 4, 5])
        expect(posted).not.toContainEqual(expect.objectContaining({ type: "cancel", force: true }))
      })

      it("asks twice at most for a page that fails, however often they come back", async () => {
        const controller = await openNamed()
        finish(1, 3, 4, 5)
        await failTwice(2)
        for (const index of [2, 3, 2, 3, 2]) {
          await turnHidden(index)
          await vi.advanceTimersByTimeAsync(1_000)
        }
        expect(statuses(controller)).toEqual(["failed"])
        expect(sentPages().filter((page) => page === 2)).toHaveLength(2)
      })

      it("doesn't ask again for pictures ahead that are no pages", async () => {
        await openNamed()
        for (let time = 0; time < 20; time++) {
          for (const index of [2, 3]) {
            const failure = { kind: "skipped", isLayer: false } as const
            answer({ type: "failure", id: jobOf(index), failure })
          }
          await vi.advanceTimersByTimeAsync(100)
        }
        expect(sentPages()).toEqual([1, 2, 3, 4, 5])
      })

      it("looks for the next ones past a copy of the page on screen", async () => {
        await openNamed([1])
        expect(sentPages()).toEqual([1, 2, 3, 4, 5])
      })

      it.each([
        ["one size", () => {}],
        ["two sizes", addSizes],
      ])(
        "ends those of a chapter that the site takes out of the document: %s",
        async (_sizes, addMore) => {
          await openNamed([], addMore)
          working(1, 2)
          const requests = [1, 2].map(jobOf)
          await turnHidden(2)
          for (const page of pages()) {
            page.setAttribute("src", address(numberOf(page)).replace(".example/", ".example/two/"))
            addMore(page)
          }
          await vi.advanceTimersByTimeAsync(1_000)
          for (const id of requests) {
            expect(posted).toContainEqual({ type: "cancel", id, force: true })
          }
        },
      )
    })

    // As batcave.biz does: only the pages around the one on screen have an address.
    it("goes on with a page whose address the site takes off as the reader goes on", async () => {
      const address = (index: number) =>
        `https://manga.example/c1/${"kafbd"[index - 1]}38-${index}.jpg`
      chapter(5)
      for (const page of pages()) page.setAttribute("src", address(numberOf(page)))
      const [first] = pages()
      const controller = await openHidden()
      working(1, 2, 3, 4, 5)
      await turnHidden(2)
      await turnHidden(3)
      first!.removeAttribute("src")
      await vi.advanceTimersByTimeAsync(1_000)
      expect(posted).not.toContainEqual(expect.objectContaining({ type: "cancel", force: true }))

      first!.setAttribute("src", address(1))
      await turnHidden(1)
      expect(statuses(controller)).toEqual(["working"])
      expect(sentPages()).toEqual([1, 2, 3, 4, 5])
    })

    it("has none without numbers where pages are read as they lie", async () => {
      rightToLeft = "body"
      chapter(2)
      const [first, second] = pages()
      first!.setAttribute("src", "https://manga.example/a.jpg")
      second!.setAttribute("src", "https://manga.example/b.jpg")
      measureHidden()
      second!.style.display = "none"
      const controller = await load()
      seeOnly(1)
      await controller.turnOn("button")
      await vi.advanceTimersByTimeAsync(0)
      expect(translations()).toHaveLength(1)
    })

    it("takes no cover for a page, which leads elsewhere", async () => {
      chapter(3)
      for (const page of pages()) {
        page.setAttribute("src", `https://manga.example/${"abc"[numberOf(page) - 1]}.jpg`)
      }
      const [first, second, third] = pages()
      for (const cover of [second!, third!]) {
        const link = document.createElement("a")
        link.href = `/series/${cover.getAttribute("src")!.at(-5)}`
        cover.replaceWith(link)
        link.append(cover)
      }
      measureHidden()
      for (const page of pages()) page.style.display = page === first ? "" : "none"
      const controller = await load()
      seeOnly(1)
      await controller.turnOn("button")
      await vi.advanceTimersByTimeAsync(0)
      expect(translations()).toHaveLength(1)
    })
  })

  it("takes neither thumbnails nor banners for pages, nor what the site shows small", async () => {
    // The page's own, page 2's thumbnail, page 3, a banner.
    const sizes: Record<string, [number, number]> = { "/2.jpg": [100, 150], "/4.jpg": [728, 90] }
    const sizeOf = (image: HTMLImageElement) =>
      Object.entries(sizes).find(([end]) => image.src.endsWith(end))?.[1] ?? [800, PAGE_HEIGHT]
    vi.spyOn(HTMLImageElement.prototype, "naturalWidth", "get").mockImplementation(function (
      this: HTMLImageElement,
    ) {
      return sizeOf(this)[0]
    })
    vi.spyOn(HTMLImageElement.prototype, "naturalHeight", "get").mockImplementation(function (
      this: HTMLImageElement,
    ) {
      return sizeOf(this)[1]
    })
    addPage(5)
    const measure = vi
      .spyOn(HTMLElement.prototype, "getBoundingClientRect")
      .getMockImplementation()!
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (
      this: HTMLElement,
    ) {
      return this === pages()[1] ? new DOMRect(0, 1200, 100, 140) : measure.call(this)
    })
    await open(4)
    expect(sentPages()).toEqual([1, 3])
  })

  it("leaves the next pages alone that the document has, and that are still to load", async () => {
    addPage(2)
    addPage(3)
    pageOf(2).setAttribute("data-loading", "")
    const measure = vi
      .spyOn(HTMLElement.prototype, "getBoundingClientRect")
      .getMockImplementation()!
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (
      this: HTMLElement,
    ) {
      return this.hasAttribute("data-loading") ? new DOMRect() : measure.call(this)
    })
    pages()[2]!.remove()
    await open(3)
    expect(sentPages()).toEqual([1])
  })

  it("sends nothing for the pages the reader turns past", async () => {
    await open()
    finish(1, 2, 3, 4)
    for (let index = 2; index <= 9; index++) {
      show(index)
      preload(index + 1, index + 3)
      await vi.advanceTimersByTimeAsync(400)
    }
    expect(sentPages()).toEqual([1, 2, 3, 4])
    await vi.advanceTimersByTimeAsync(100)
    expect(sentPages()).toEqual([1, 2, 3, 4, 9, 10, 11, 12])
  })

  it("goes on with the same request as the reader turns to a page, on, and back", async () => {
    const controller = await open()
    working(1, 2, 3, 4)
    const requests = [1, 2, 3, 4].map(jobOf)
    posted = []
    for (const index of [2, 3, 2, 1, 2]) {
      show(index)
      expect(statuses(controller)).toEqual(["working"])
      await vi.advanceTimersByTimeAsync(600)
    }
    expect(translations()).toEqual([])
    expect(posted).not.toContainEqual(expect.objectContaining({ type: "cancel", force: true }))
    // The page on screen is the first in the line.
    expect(posted.filter(({ type }) => type === "priority").at(-1)).toBeTruthy()
    expect(posted).toContainEqual({ type: "priority", id: requests[1], priority: 0 })
    answer({ type: "result", id: requests[1]!, result: PAGE_RESULT })
    expect(statuses(controller)).toEqual(["done"])
    answer({ type: "result", id: requests[0]!, result: PAGE_RESULT })
    show(1)
    expect(statuses(controller)).toEqual(["done"])
  })

  it("goes on with the same request on a new element, whatever loads between the two", async () => {
    const controller = await open()
    working(1)
    answer({ type: "queued", id: jobOf(2), startsAt: Date.now() + 5_000 })
    posted = []
    pages()[0]!.remove()
    addPage(2)
    preload(5, 5)
    await vi.advanceTimersByTimeAsync(250)
    scrollTo(1)
    expect(statuses(controller)).toEqual(["queued"])
    await replace(1)
    await vi.advanceTimersByTimeAsync(500)
    expect(statuses(controller)).toEqual(["working"])
    expect(sentPages()).not.toContain(1)
  })

  it("keeps the place in the line of a page that comes in beside the one before", async () => {
    const controller = await open()
    working(1)
    answer({ type: "queued", id: jobOf(2), startsAt: Date.now() + 5_000 })
    posted = []
    addPage(2)
    pages()[1]!.dispatchEvent(new Event("load"))
    await vi.advanceTimersByTimeAsync(100)
    expect(posted).toEqual([])
    expect(statuses(controller)).toEqual(["working", "queued"])
    scrollTo(2)
    await vi.advanceTimersByTimeAsync(1_000)
    expect(statuses(controller)).toEqual(["working", "queued"])
    expect(sentPages()).not.toContain(2)
  })

  it("lets a page that waits go as soon as the reader turns past it", async () => {
    await open()
    working(1)
    answer({ type: "queued", id: jobOf(2), startsAt: Date.now() + 5_000 })
    show(2)
    expect(posted).not.toContainEqual(expect.objectContaining({ type: "cancel" }))
    show(3)
    expect(posted.at(-1)).toEqual({ type: "cancel", id: jobOf(2), force: true })
  })

  it.each([
    ["at its first page", 1],
    ["at one whose file has the same name", 2],
  ])("ends those of another chapter, which the reader won't see: %s", async (_, page) => {
    await open()
    working(1, 2)
    const second = jobOf(2)
    show(page, (index) => `https://manga.example/c2/${index}.jpg`)
    await vi.advanceTimersByTimeAsync(500)
    expect(posted).toContainEqual({ type: "cancel", id: second, force: true })
  })

  it("lets those go that wait as the reader goes elsewhere, and sends the page on screen first", async () => {
    await open()
    working(1, 2)
    answer({ type: "queued", id: jobOf(3), startsAt: Date.now() + 5_000 })
    answer({ type: "queued", id: jobOf(4), startsAt: Date.now() + 10_000 })
    const requests = [1, 2, 3, 4].map(jobOf)
    posted = []
    show(20)
    preload(21, 22)
    await vi.advanceTimersByTimeAsync(500)
    const cancels = posted.filter((message) => message.type === "cancel")
    expect(new Set(cancels)).toEqual(
      // Those that were sent go on.
      new Set(requests.map((id) => ({ type: "cancel", id, force: false }))),
    )
    expect(translations().map(({ priority }) => priority)).toEqual([0, 2, 3])
    expect(sentPages()).toEqual([20, 21, 22])
  })

  // Each one that came had another loaded again, without an end, and the tab froze.
  it.each([25, 300])(
    "tries few of %i small files that have the next page's number",
    async (count) => {
      const inPart = (part: number) => (index: number) =>
        `https://manga.example/c1/${part}-${index}.jpg`
      const there = new WeakSet<HTMLImageElement>()
      let made = 0
      vi.spyOn(HTMLImageElement.prototype, "src", "set").mockImplementation(function (
        this: HTMLImageElement,
        address,
      ) {
        this.setAttribute("src", address)
        // Far more than it may be, or the test would have no end either.
        if (++made > 1_000) return
        setTimeout(() => {
          there.add(this)
          this.dispatchEvent(new Event("load"))
        })
      })
      vi.spyOn(HTMLImageElement.prototype, "complete", "get").mockImplementation(function (
        this: HTMLImageElement,
      ) {
        return this.isConnected || there.has(this)
      })
      vi.spyOn(HTMLImageElement.prototype, "naturalWidth", "get").mockImplementation(function (
        this: HTMLImageElement,
      ) {
        return this.src.includes("/2-") ? 100 : 800
      })
      const controller = await load()
      show(7, inPart(1))
      preload(0, count - 1, inPart(2))
      scrollTo(1)
      await controller.turnOn("button")
      await vi.advanceTimersByTimeAsync(5_000)
      expect(made).toBe(24)
      expect(sentPages()).toHaveLength(1)
      preload(8, 8, inPart(1))
      await vi.advanceTimersByTimeAsync(1_000)
      expect(made).toBe(25)
      expect(translations().map(({ source }) => source)).toMatchObject([
        { url: inPart(1)(7) },
        { url: inPart(1)(8) },
      ])
    },
  )

  it("sends none ahead before the page on screen is on its way", async () => {
    let read: (() => void) | undefined
    const capture = captureMock.getMockImplementation()!
    captureMock.mockImplementationOnce(async (...args) => {
      await new Promise<void>((resolve) => {
        read = resolve
      })
      return await capture(...args)
    })
    await open()
    await vi.advanceTimersByTimeAsync(1_000)
    expect(sentPages()).toEqual([])
    read!()
    await vi.advanceTimersByTimeAsync(0)
    expect(sentPages()).toEqual([1, 2, 3, 4])
  })

  it("looks past a page that is none for the next ones", async () => {
    await open(0)
    answer({ type: "failure", id: jobOf(1), failure: { kind: "skipped", isLayer: false } })
    preload(2, 3)
    await vi.advanceTimersByTimeAsync(0)
    expect(sentPages()).toEqual([1, 2, 3])
  })

  it("doesn't ask again for a picture ahead that is no page", async () => {
    await open()
    answer({ type: "failure", id: jobOf(2), failure: { kind: "skipped", isLayer: false } })
    preload(5, 5)
    await vi.advanceTimersByTimeAsync(1_000)
    expect(sentPages()).toEqual([1, 2, 3, 4, 5])
  })

  // Without its size, nothing tells a page from a thumbnail.
  it("looks for none while the page on screen has no picture", async () => {
    pages()[0]!.setAttribute("data-loading", "")
    await open()
    await vi.advanceTimersByTimeAsync(10_000)
    expect(sentPages()).toEqual([])
  })

  it("ends them all once the reader has left the chapter for a while", async () => {
    await open()
    working(1, 2)
    const under = [1, 2].map(jobOf)
    pages()[0]!.remove()
    await vi.advanceTimersByTimeAsync(1_000)
    expect(posted).not.toContainEqual({ type: "cancel", id: under[1], force: true })
    await vi.advanceTimersByTimeAsync(6_000)
    for (const id of under) expect(posted).toContainEqual({ type: "cancel", id, force: true })
  })

  it("ends them at once where the reader goes to a page that is none to read", async () => {
    await open()
    working(1, 2)
    window.history.pushState(null, "", "/title")
    window.dispatchEvent(new Event("extension:URLChange"))
    expect(posted).toContainEqual({ type: "cancel", id: jobOf(2), force: true })
  })

  it("sends nothing after Back before it is known whether it is still on", async () => {
    const controller = await open()
    working(1, 2)
    window.dispatchEvent(new Event("pagehide"))
    posted = []
    inTab("off")
    const other = sendMessageMock.getMockImplementation()!
    sendMessageMock.mockImplementation(async (type, data) => {
      if (type === "getMangaTabMemory") await new Promise((resolve) => setTimeout(resolve, 3_000))
      return await other(type, data)
    })
    window.dispatchEvent(Object.assign(new Event("pageshow"), { persisted: true }))
    show(2)
    preload(5, 5)
    await vi.advanceTimersByTimeAsync(2_500)
    expect(sentPages()).toEqual([])
    await vi.advanceTimersByTimeAsync(2_000)
    expect(controller.getSnapshot().enabled).toBe(false)
    expect(sentPages()).toEqual([])
  })

  // The browser gives no answer to what was asked for one before it was left.
  it("sends one after Back whose picture was being read", async () => {
    const capture = captureMock.getMockImplementation()!
    captureMock.mockImplementation(async (element, after) =>
      (element as HTMLImageElement).src === file(2) && captureMock.mock.calls.length < 3
        ? await new Promise(() => {})
        : await capture(element, after),
    )
    await open(1)
    expect(sentPages()).toEqual([1])
    inTab("on")
    window.dispatchEvent(new Event("pagehide"))
    window.dispatchEvent(Object.assign(new Event("pageshow"), { persisted: true }))
    await vi.advanceTimersByTimeAsync(1_000)
    expect(sentPages()).toEqual([1, 1, 2])
  })

  it("sends nothing after Back once the month's pages are gone", async () => {
    await open()
    window.dispatchEvent(new Event("pagehide"))
    posted = []
    const other = sendMessageMock.getMockImplementation()!
    sendMessageMock.mockImplementation(async (type, data) =>
      type === "fetchMangaUsage"
        ? { kind: "ok", usage: { ...USAGE, remainingPages: 0 } }
        : await other(type, data),
    )
    window.dispatchEvent(Object.assign(new Event("pageshow"), { persisted: true }))
    await vi.advanceTimersByTimeAsync(1_000)
    show(2)
    preload(5, 5)
    await vi.advanceTimersByTimeAsync(1_000)
    expect(sentPages()).toEqual([])
  })

  it("lets go of them as it is turned off, and keeps what still comes", async () => {
    const controller = await open()
    working(1, 2)
    const [second, third] = [jobOf(2), jobOf(3)]
    controller.onButtonClick()
    expect(posted).toContainEqual({ type: "cancel", id: second, force: false })
    expect(posted).toContainEqual({ type: "cancel", id: third, force: true })
    answer({ type: "result", id: second, result: PAGE_RESULT })
    show(2)
    preload(5, 5)
    await vi.advanceTimersByTimeAsync(1_000)
    expect(statuses(controller)).toEqual([])
    expect(sentPages()).toEqual([1, 2, 3, 4])

    await controller.turnOn("button")
    expect(statuses(controller)).toEqual(["done"])
  })

  describe("on the reader's list of those translated as they open", () => {
    async function comeBy() {
      listedAs = () => LISTED
      const controller = await load()
      preload(1, 4)
      scrollTo(1)
      return controller
    }

    it("sends none ahead either in a tab that the reader only goes past", async () => {
      const controller = await comeBy()
      await vi.advanceTimersByTimeAsync(400)
      expect(controller.getSnapshot().enabled).toBe(true)
      look("hidden")
      preload(5, 5)
      await vi.advanceTimersByTimeAsync(5_000)
      expect(sentPages()).toEqual([])
      look("visible")
      await vi.advanceTimersByTimeAsync(500)
      expect(sentPages()).toEqual([1, 2, 3, 4, 5])
    })

    it("counts as on in the tab once a page is translated, be it one ahead", async () => {
      await comeBy()
      await vi.advanceTimersByTimeAsync(500)
      const withoutText = { ...PAGE_RESULT, patches: [], blocks: [] }
      answer({ type: "result", id: jobOf(1), result: withoutText })
      expect(tabMemory).toEqual(EMPTY_MANGA_TAB_MEMORY)
      finish(2)
      expect(tabMemory).toEqual(ON_HERE)
    })
  })

  it("begins anew in another language", async () => {
    const controller = await open()
    working(1, 2)
    const second = jobOf(2)
    controller.setConfig({ ...CONFIG, language: { ...CONFIG.language, targetCode: "fr" } })
    await vi.advanceTimersByTimeAsync(500)
    expect(posted).toContainEqual({ type: "cancel", id: second, force: true })
    expect(sentPages()).toEqual([1, 2, 3, 4, 1, 2, 3, 4])
    expect(translations().at(-1)!.targetLanguage).toBe("fr")
  })

  it("leaves a page alone that the reader closed, also once it is ahead again", async () => {
    const controller = await open()
    finish(1)
    working(2)
    show(2)
    await vi.advanceTimersByTimeAsync(500)
    const second = jobOf(2)
    controller.dismiss(controller.getSnapshot().pages[0]!.id)
    expect(posted).toContainEqual({ type: "cancel", id: second, force: true })
    for (const index of [1, 2]) {
      show(index)
      await vi.advanceTimersByTimeAsync(1_000)
    }
    expect(statuses(controller)).toEqual([])
    expect(sentPages().filter((page) => page === 2)).toHaveLength(1)
  })
})

describe("a reader that has an address for each page, and loads none of the next ones", () => {
  /** The pages the site was asked for ahead of the reader. */
  let asked: number[] = []
  /** Part of a picture's address, which the site changes every few minutes. */
  let stamp = ""
  /** Where the site has a page's picture. */
  let pictureOf: (index: number) => string
  /** The browser tells of a picture that the page has loaded. */
  let hearOf: (name: string) => void
  /** The last page, which links to itself. */
  let last = 0

  const markup = (index: number) =>
    `<a id="next" href="/s/${Math.min(index + 1, last)}"></a>
    <img class="page" src="${pictureOf(index)}">`

  beforeEach(() => {
    nextPage = "#next"
    asked = []
    stamp = "found"
    pictureOf = (index) => `https://n${index}.files.example/h${index}/${stamp}/${index}.jpg`
    last = 100
    vi.stubGlobal(
      "PerformanceObserver",
      class {
        constructor(callback: (list: { getEntries: () => unknown[] }) => void) {
          hearOf = (name) => callback({ getEntries: () => [{ name, initiatorType: "img" }] })
        }
        observe() {}
        disconnect() {}
      },
    )
    vi.stubGlobal("fetch", async (address: string) => {
      const index = Number(address.split("/").at(-1))
      asked.push(index)
      // The controller has the picture loaded then. Safari tells of that as of the site's own.
      setTimeout(() => hearOf(pictureOf(index)), 10)
      return new Response(markup(index))
    })
    chapter(1)
    document.body.innerHTML = markup(1)
    // jsdom loads no picture.
    vi.spyOn(HTMLImageElement.prototype, "complete", "get").mockReturnValue(true)
  })

  /** The site puts another page's picture and link in the place of the last one's. */
  async function turnTo(index: number, picture: "there" | "coming" = "there") {
    document.body.innerHTML = markup(index)
    if (picture === "coming") pages()[0]!.setAttribute("data-loading", "")
    await vi.advanceTimersByTimeAsync(250)
    scrollTo(1)
  }

  function finish(...indexes: number[]) {
    for (const index of indexes) answer({ type: "result", id: jobOf(index), result: PAGE_RESULT })
  }

  /** On page 1, with page 2 sent ahead. */
  async function open() {
    const controller = await load()
    scrollTo(1)
    await controller.turnOn("button")
    await vi.advanceTimersByTimeAsync(1_000)
    return controller
  }

  /** On page 2, with the next four sent ahead: they are asked for a second apart. */
  async function openOnTwo() {
    const controller = await open()
    finish(1, 2)
    await turnTo(2)
    await vi.advanceTimersByTimeAsync(5_000)
    return controller
  }

  it("has the site asked for them, and shows each at once on the turn", async () => {
    const controller = await open()
    expect(asked).toEqual([2])
    expect(sentPages()).toEqual([1, 2])
    finish(1, 2)

    await turnTo(2)
    expect(statuses(controller)).toEqual(["done"])
    await vi.advanceTimersByTimeAsync(5_000)
    expect(asked).toEqual([2, 3, 4, 5, 6])
    expect(sentPages()).toEqual([1, 2, 3, 4, 5, 6])
    finish(3, 4, 5, 6)

    await turnTo(3)
    expect(statuses(controller)).toEqual(["done"])
    await vi.advanceTimersByTimeAsync(5_000)
    expect(asked).toEqual([2, 3, 4, 5, 6, 7])
  })

  it("says of each page read that the site has an address for it", async () => {
    await open()
    await vi.advanceTimersByTimeAsync(750)
    finish(1)
    await vi.advanceTimersByTimeAsync(1000)
    expect(sendMessageMock).toHaveBeenCalledWith("reportMangaPageRead", {
      ruleId: "manga-test",
      adapted: false,
      pagePerAddress: true,
      why: "opening",
      seconds: 2,
      end: "translated",
      cached: false,
    })
  })

  it("asks for none before it is on, once it is off, or while the reader only turns past", async () => {
    const controller = await load()
    scrollTo(1)
    await vi.advanceTimersByTimeAsync(5_000)
    expect(asked).toEqual([])

    await controller.turnOn("button")
    await vi.advanceTimersByTimeAsync(1_000)
    for (const index of [2, 3, 4]) await turnTo(index)
    expect(asked).toEqual([2])

    controller.turnOff("off")
    await vi.advanceTimersByTimeAsync(5_000)
    expect(asked).toEqual([2])
  })

  it("asks for as many where the files are numbered in one folder", async () => {
    pictureOf = (index) => `https://files.example/c1/${index}.jpg`
    await openOnTwo()
    expect(asked).toEqual([2, 3, 4, 5, 6])
    expect(sentPages()).toEqual([1, 2, 3, 4, 5, 6])
  })

  it("sends neither the site's signs in a page's place, nor what is too small for one", async () => {
    ignoreSources = ["/limit.gif"]
    const ordinary = pictureOf
    pictureOf = (index) => (index === 3 ? "https://files.example/limit.gif" : ordinary(index))
    for (const [side, small, large] of [
      ["naturalWidth", 100, 800],
      ["naturalHeight", 150, PAGE_HEIGHT],
    ] as const) {
      vi.spyOn(HTMLImageElement.prototype, side, "get").mockImplementation(function (
        this: HTMLImageElement,
      ) {
        return this.src.endsWith("/4.jpg") ? small : large
      })
    }
    await openOnTwo()
    expect(asked).toEqual([2, 3, 4, 5, 6])
    expect(sentPages()).toEqual([1, 2, 5, 6])
  })

  it("sends a page once its picture is there, and those after it meanwhile", async () => {
    const source = Object.getOwnPropertyDescriptor(HTMLImageElement.prototype, "src")!
    const setter = vi.spyOn(HTMLImageElement.prototype, "src", "set")
    setter.mockImplementation(function (this: HTMLImageElement, address: string) {
      source.set!.call(this, address)
      this.toggleAttribute("data-loading", address.endsWith("/3.jpg"))
    })
    await openOnTwo()
    expect(sentPages()).toEqual([1, 2, 4, 5, 6])

    const pictures = setter.mock.contexts as HTMLImageElement[]
    const third = pictures.find(({ src }) => src.endsWith("/3.jpg"))!
    third.removeAttribute("data-loading")
    third.dispatchEvent(new Event("load"))
    await vi.advanceTimersByTimeAsync(0)
    expect(sentPages()).toEqual([1, 2, 4, 5, 6, 3])
  })

  it("asks for none where its rule doesn't say so", async () => {
    nextPage = null
    await open()
    await vi.advanceTimersByTimeAsync(5_000)
    expect(asked).toEqual([])
    expect(sentPages()).toEqual([1])
  })

  describe("and gives a picture another address by the time the reader gets there", () => {
    const timesSent = (page: number) => sentPages().filter((index) => index === page).length

    it("shows it at once", async () => {
      const controller = await openOnTwo()
      finish(3)
      stamp = "given-again"
      await turnTo(3)
      expect(statuses(controller)).toEqual(["done"])
      await vi.advanceTimersByTimeAsync(1_000)
      expect(timesSent(3)).toBe(1)
    })

    it("shows it as soon as its picture is there", async () => {
      const controller = await openOnTwo()
      finish(3)
      stamp = "given-again"
      await turnTo(3, "coming")
      expect(statuses(controller)).toEqual([])
      pages()[0]!.removeAttribute("data-loading")
      pages()[0]!.dispatchEvent(new Event("load"))
      expect(statuses(controller)).toEqual(["done"])
      await vi.advanceTimersByTimeAsync(1_000)
      expect(timesSent(3)).toBe(1)
    })

    it("doesn't send it again where it is looked at before the browser tells it is there", async () => {
      const controller = await openOnTwo()
      finish(3)
      stamp = "given-again"
      await turnTo(3, "coming")
      await vi.advanceTimersByTimeAsync(500)
      pages()[0]!.removeAttribute("data-loading")
      await vi.advanceTimersByTimeAsync(1_000)
      expect(statuses(controller)).toEqual(["done"])
      expect(timesSent(3)).toBe(1)
    })

    it("goes on with the request that is under way", async () => {
      const controller = await openOnTwo()
      stamp = "given-again"
      await turnTo(3)
      await vi.advanceTimersByTimeAsync(5_000)
      expect(statuses(controller)).toEqual(["working"])
      expect(timesSent(3)).toBe(1)
      finish(3)
      expect(statuses(controller)).toEqual(["done"])
    })

    it("doesn't take the last page for the one after it", async () => {
      last = 3
      const controller = await openOnTwo()
      expect(asked).toEqual([2, 3])
      stamp = "given-again"
      await turnTo(3)
      await vi.advanceTimersByTimeAsync(5_000)
      expect(timesSent(3)).toBe(1)
      finish(3)
      expect(statuses(controller)).toEqual(["done"])
    })

    it("tells of one wait for it, where our own copy of it is there only meanwhile", async () => {
      const there = new Set<number>()
      vi.spyOn(HTMLImageElement.prototype, "naturalWidth", "get").mockImplementation(function (
        this: HTMLImageElement,
      ) {
        return this.isConnected || there.has(numberOf(this)) ? 800 : 0
      })
      await open()
      finish(1)
      await vi.advanceTimersByTimeAsync(500)
      stamp = "given-again"
      await turnTo(2)
      await vi.advanceTimersByTimeAsync(2000)
      there.add(2)
      hearOf(pictureOf(2))
      await vi.advanceTimersByTimeAsync(2000)
      finish(2)
      await vi.advanceTimersByTimeAsync(6000)
      expect(toldReads()).toEqual([
        ["opening", 1.3, "translated"],
        ["late", 4, "translated"],
      ])
    })

    it.each(["was there", "comes as it loads"])(
      "is told of as ready that is looked at before its `load`, and whose translation %s",
      async (translation) => {
        await openOnTwo()
        if (translation === "was there") finish(3)
        stamp = "given-again"
        await turnTo(3, "coming")
        await vi.advanceTimersByTimeAsync(50)
        pages()[0]!.removeAttribute("data-loading")
        await vi.advanceTimersByTimeAsync(250)
        pages()[0]!.dispatchEvent(new Event("load"))
        if (translation === "comes as it loads") finish(3)
        await vi.advanceTimersByTimeAsync(1000)
        expect(toldReads().at(-1)).toEqual(["ready", 0, "translated"])
      },
    )

    it("leaves a page as it is that the reader closed", async () => {
      const controller = await openOnTwo()
      finish(3)
      await turnTo(3)
      controller.dismiss(controller.getSnapshot().pages[0]!.id)
      await turnTo(4)
      stamp = "given-again"
      await turnTo(3)
      await vi.advanceTimersByTimeAsync(5_000)
      expect(statuses(controller)).toEqual([])
      expect(timesSent(3)).toBe(1)
    })
  })

  it("goes on with a page the reader turned past, and shows it as they turn back", async () => {
    const controller = await openOnTwo()
    answer({ type: "working", id: jobOf(3) })
    await turnTo(3)
    await turnTo(4)
    await vi.advanceTimersByTimeAsync(5_000)
    expect(posted.filter((message) => message.type === "cancel" && message.force)).toEqual([])
    finish(3)
    await turnTo(3)
    expect(statuses(controller)).toEqual(["done"])
  })
})

describe("what is told of the pages read", () => {
  it("has one that is still in the line as it comes on screen, and one that fails", async () => {
    const controller = await load()
    scrollTo(1)
    await controller.turnOn("button")
    await vi.advanceTimersByTimeAsync(750)
    for (const index of [1, 2]) {
      answer({ type: "result", id: jobOf(index), result: PAGE_RESULT })
    }
    answer({ type: "queued", id: jobOf(3), startsAt: Date.now() + 9_000 })
    await vi.advanceTimersByTimeAsync(1000)
    scrollTo(3)
    await vi.advanceTimersByTimeAsync(2000)
    answer({ type: "working", id: jobOf(3) })
    await vi.advanceTimersByTimeAsync(1000)
    answer({ type: "result", id: jobOf(3), result: PAGE_RESULT })
    await vi.advanceTimersByTimeAsync(1000)
    scrollTo(4)
    answer({ type: "failure", id: jobOf(4), failure: { kind: "rejected" } })
    await vi.advanceTimersByTimeAsync(1000)
    expect(toldReads()).toEqual([
      ["opening", 1, "translated"],
      ["queued", 3, "translated"],
      ["ready", 0, "failed"],
    ])
  })

  it("has one as asked for late that was let go as the reader went on, and that they come back to", async () => {
    chapter(20)
    const controller = await load()
    scrollTo(1)
    await controller.turnOn("button")
    await vi.advanceTimersByTimeAsync(1000)
    scrollTo(15)
    await vi.advanceTimersByTimeAsync(1000)
    scrollTo(3)
    await vi.advanceTimersByTimeAsync(3000)
    answer({ type: "result", id: jobOf(3), result: PAGE_RESULT })
    await vi.advanceTimersByTimeAsync(1000)
    expect(toldReads()).toContainEqual(["late", 3, "translated"])
  })

  it("has one as ready that the reader went past before it was asked for, and reads later", async () => {
    chapter(20)
    const controller = await load()
    scrollTo(1)
    await controller.turnOn("button")
    await vi.advanceTimersByTimeAsync(1000)
    scrollTo(9)
    await vi.advanceTimersByTimeAsync(250)
    expect(sentPages()).not.toContain(9)
    scrollTo(6)
    await vi.advanceTimersByTimeAsync(2000)
    answer({ type: "result", id: jobOf(9), result: PAGE_RESULT })
    await vi.advanceTimersByTimeAsync(4000)
    scrollTo(9)
    await vi.advanceTimersByTimeAsync(1000)
    expect(toldReads().filter(([, , end]) => end === "translated")).toEqual([
      ["ready", 0, "translated"],
    ])
  })

  // `complete` is true a moment before `load`, with which the page shows what there is of it.
  it("has one as ready that is looked at before the `load` of its picture", async () => {
    const controller = await load()
    scrollTo(1)
    await controller.turnOn("button")
    await vi.advanceTimersByTimeAsync(1000)
    answer({ type: "result", id: jobOf(5), result: PAGE_RESULT })
    // Some sites make each page anew as the reader comes to it.
    const anew = pages()[4]!.cloneNode() as HTMLElement
    anew.setAttribute("data-loading", "")
    pages()[4]!.replaceWith(anew)
    await vi.advanceTimersByTimeAsync(250)
    scrollTo(5)
    await vi.advanceTimersByTimeAsync(50)
    anew.removeAttribute("data-loading")
    await vi.advanceTimersByTimeAsync(250)
    anew.dispatchEvent(new Event("load"))
    await vi.advanceTimersByTimeAsync(1000)
    expect(toldReads().filter(([, , end]) => end === "translated")).toEqual([
      ["ready", 0, "translated"],
    ])
  })

  it("has a page left that the reader closed, and none with manga translation off", async () => {
    const controller = await load()
    scrollTo(1)
    await vi.advanceTimersByTimeAsync(2000)
    await controller.turnOn("button")
    await vi.advanceTimersByTimeAsync(1000)
    controller.dismiss(controller.getSnapshot().pages[0]!.id)
    await vi.advanceTimersByTimeAsync(10_000)
    controller.turnOff("off")
    scrollTo(2)
    await vi.advanceTimersByTimeAsync(10_000)
    expect(toldReads()).toEqual([["opening", 1.3, "left"]])
  })
})

describe("a page without text", () => {
  it.each([
    ["the server found none", { ...PAGE_RESULT, patches: [], blocks: [] }],
    ["none of it could be translated", { ...PAGE_RESULT, blocks: [{ ...BLOCK, text: null }] }],
  ])("has no bar when %s, and isn't sent again", async (_, result) => {
    const controller = await load()
    scrollTo(1)
    await controller.turnOn("button")
    await vi.advanceTimersByTimeAsync(0)
    answer({ type: "result", id: jobOf(1), result })
    expect(statuses(controller)).toEqual(["working", "working", "working", "working"])

    scrollTo(2)
    scrollTo(1)
    await vi.advanceTimersByTimeAsync(1_000)
    expect(translations()).toHaveLength(5)
  })
})

describe("a finished page's bar", () => {
  it.each([
    ["stays out", "on the page", 400, true],
    ["goes", "beside it", 1000, false],
  ])("%s after its first seconds with the pointer %s", async (_, __, clientX, barOut) => {
    const controller = await load()
    const bar = () => controller.getSnapshot().pages[0]
    scrollTo(1)
    await controller.turnOn("button")
    await vi.advanceTimersByTimeAsync(0)
    answer({ type: "result", id: jobOf(1), result: PAGE_RESULT })
    document.dispatchEvent(new PointerEvent("pointermove", { clientX, clientY: 400 }))
    await vi.advanceTimersByTimeAsync(1_500)
    expect(bar()).toMatchObject({ status: "done", barOut: true, justDone: true })

    // The pointer doesn't move again: only the clock tells that the time is up.
    await vi.advanceTimersByTimeAsync(1_500)
    expect(bar()).toMatchObject({ status: "done", barOut, justDone: false })
  })
})

// Slides turned by a CSS transform: no scroll, no resize, no event as they go.
describe("a page that moves by itself", () => {
  it("is followed frame by frame until it is still", async () => {
    const controller = await load()
    scrollTo(1)
    await controller.turnOn("button")
    await vi.advanceTimersByTimeAsync(2_000)
    trailMock.mockClear()

    let moving = true
    trailMock.mockImplementation(() => moving)
    pages()[0]!.dispatchEvent(new Event("transitionrun", { bubbles: true }))
    await vi.advanceTimersByTimeAsync(400)
    const frames = trailMock.mock.calls.length
    expect(frames).toBeGreaterThan(20)

    moving = false
    await vi.advanceTimersByTimeAsync(400)
    trailMock.mockClear()
    await vi.advanceTimersByTimeAsync(400)
    expect(trailMock).not.toHaveBeenCalled()
  })
})

describe("turning off", () => {
  it("sends nothing more, and shows the kept translations again without asking", async () => {
    const controller = await load()
    scrollTo(1)
    await controller.turnOn("button")
    await vi.advanceTimersByTimeAsync(0)
    answer({ type: "working", id: jobOf(1) })
    answer({ type: "result", id: jobOf(1), result: PAGE_RESULT })

    controller.onButtonClick()
    expect(posted.filter((message) => message.type === "cancel").map((message) => message)).toEqual(
      [
        { type: "cancel", id: jobOf(2), force: false },
        { type: "cancel", id: jobOf(3), force: false },
        { type: "cancel", id: jobOf(4), force: false },
        { type: "cancel", id: jobOf(5), force: false },
      ],
    )
    expect(statuses(controller)).toEqual([])
    expect(tabMemory).toEqual(EMPTY_MANGA_TAB_MEMORY)

    const sent = translations().length
    await controller.turnOn("button")
    await vi.advanceTimersByTimeAsync(0)
    expect(statuses(controller)[0]).toBe("done")
    // Pages 2 to 5 again, not page 1.
    expect(translations()).toHaveLength(sent + 4)
  })

  // The server goes on with a page it has; what it says of it comes to a reader who turned it off.
  it("shows nothing of a page still under way, and shows it working when turned on again", async () => {
    const controller = await load()
    scrollTo(1)
    await controller.turnOn("button")
    await vi.advanceTimersByTimeAsync(0)
    for (const index of [1, 2, 3]) answer({ type: "working", id: jobOf(index) })
    controller.onButtonClick()

    answer({ type: "working", id: jobOf(1) })
    answer({ type: "failure", id: jobOf(2), failure: { kind: "failed" } })
    answer({ type: "failure", id: jobOf(3), failure: { kind: "signedOut" } })
    await vi.advanceTimersByTimeAsync(0)
    expect(statuses(controller)).toEqual([])
    expect(controller.getSnapshot().dialog).toBeNull()

    const job = jobOf(1)
    await controller.turnOn("button")
    await vi.advanceTimersByTimeAsync(0)
    expect(statuses(controller)).toEqual(["working", "working", "working", "working", "working"])
    // Pages 2 to 5: page 1 is on its way.
    expect(jobOf(1)).toBe(job)
    answer({ type: "result", id: job, result: PAGE_RESULT })
    expect(statuses(controller)[0]).toBe("done")
  })

  it("tells the background of the pages it was told are being sent, too", async () => {
    const controller = await load()
    scrollTo(1)
    await controller.turnOn("button")
    await vi.advanceTimersByTimeAsync(0)
    answer({ type: "working", id: jobOf(1) })
    controller.onButtonClick()
    expect(posted).toContainEqual({ type: "cancel", id: jobOf(1), force: false })

    // Their pictures hadn't gone. It says so of the page at any time, also with manga on again.
    const job = jobOf(1)
    await controller.turnOn("button")
    await vi.advanceTimersByTimeAsync(0)
    answer({ type: "failure", id: job, failure: { kind: "dropped" } })
    await vi.advanceTimersByTimeAsync(0)
    expect(jobOf(1)).not.toBe(job)
    expect(statuses(controller)).toEqual(["working", "working", "working", "working", "working"])
  })
})

// The server had no room for a page it was sent: another device on the account, a busy GPU.
describe("a page sent back to the line", () => {
  it("leaves it when the reader has gone on", async () => {
    const controller = await load()
    scrollTo(1)
    await controller.turnOn("button")
    await vi.advanceTimersByTimeAsync(0)
    answer({ type: "working", id: jobOf(1) })
    answer({ type: "working", id: jobOf(2) })
    answer({ type: "queued", id: jobOf(2), startsAt: Date.now() + 8_000 })

    scrollTo(7)
    await vi.advanceTimersByTimeAsync(500)
    expect(posted).toContainEqual({ type: "cancel", id: jobOf(2), force: false })
    expect(statuses(controller)[0]).toBe("working")

    // Page 1 comes back to the line only now.
    posted = posted.filter((message) => message.type === "translate")
    answer({ type: "queued", id: jobOf(1), startsAt: Date.now() + 8_000 })
    expect(posted).toContainEqual({ type: "cancel", id: jobOf(1), force: false })
  })

  it("leaves it when manga translation went off", async () => {
    const controller = await load()
    scrollTo(1)
    await controller.turnOn("button")
    await vi.advanceTimersByTimeAsync(0)
    answer({ type: "working", id: jobOf(1) })
    controller.onButtonClick()
    posted = posted.filter((message) => message.type === "translate")
    answer({ type: "queued", id: jobOf(1), startsAt: Date.now() + 8_000 })
    expect(posted).toContainEqual({ type: "cancel", id: jobOf(1), force: false })
    expect(statuses(controller)).toEqual([])
  })
})

describe("failures", () => {
  it("tries a failed page once more, then shows it failed", async () => {
    const controller = await load()
    scrollTo(1)
    await controller.turnOn("button")
    await vi.advanceTimersByTimeAsync(0)

    answer({ type: "failure", id: jobOf(1), failure: { kind: "failed" } })
    await vi.advanceTimersByTimeAsync(0)
    expect(translations()).toHaveLength(6)
    expect(statuses(controller)[0]).toBe("working")

    answer({ type: "failure", id: jobOf(1), failure: { kind: "failed" } })
    await vi.advanceTimersByTimeAsync(0)
    expect(translations()).toHaveLength(6)
    expect(statuses(controller)[0]).toBe("failed")
  })

  it("turns off after three pages in a row failed", async () => {
    const controller = await load()
    scrollTo(1)
    await controller.turnOn("button")
    await vi.advanceTimersByTimeAsync(0)

    const failTwice = async (index: number) => {
      answer({ type: "failure", id: jobOf(index), failure: { kind: "failed" } })
      await vi.advanceTimersByTimeAsync(0)
      answer({ type: "failure", id: jobOf(index), failure: { kind: "busy" } })
      await vi.advanceTimersByTimeAsync(0)
    }
    await failTwice(1)
    await failTwice(2)
    expect(controller.getSnapshot().enabled).toBe(true)
    await failTwice(3)

    expect(controller.getSnapshot().enabled).toBe(false)
    expect(toastAddMock).toHaveBeenCalledWith(expect.objectContaining({ id: "manga-unavailable" }))
    // The tab keeps its site: the next chapter starts with it on, when the server may be back.
    expect(tabMemory).toEqual(ON_HERE)
  })

  it("counts failures in a row only: a page that worked starts the count again", async () => {
    const controller = await load()
    scrollTo(1)
    await controller.turnOn("button")
    await vi.advanceTimersByTimeAsync(0)

    for (const index of [1, 2]) {
      answer({ type: "failure", id: jobOf(index), failure: { kind: "failed" } })
      await vi.advanceTimersByTimeAsync(0)
      answer({ type: "failure", id: jobOf(index), failure: { kind: "failed" } })
      await vi.advanceTimersByTimeAsync(0)
    }
    answer({ type: "result", id: jobOf(3), result: PAGE_RESULT })
    answer({ type: "failure", id: jobOf(4), failure: { kind: "failed" } })
    await vi.advanceTimersByTimeAsync(0)
    answer({ type: "failure", id: jobOf(4), failure: { kind: "failed" } })
    await vi.advanceTimersByTimeAsync(0)

    expect(controller.getSnapshot().enabled).toBe(true)
  })

  it("asks for a sign-in when the session ended, and turns off", async () => {
    const controller = await load()
    scrollTo(1)
    await controller.turnOn("button")
    await vi.advanceTimersByTimeAsync(0)

    answer({ type: "failure", id: jobOf(1), failure: { kind: "signedOut" } })

    expect(controller.getSnapshot().dialog).toEqual({ kind: "login" })
    expect(controller.getSnapshot()).toMatchObject({ available: true, enabled: false })
  })

  // The background can't fetch some sites' pictures; the page may still read them.
  it("reads a picture on the page when the background couldn't", async () => {
    const controller = await load()
    scrollTo(1)
    await controller.turnOn("button")
    await vi.advanceTimersByTimeAsync(0)
    captureMock.mockResolvedValueOnce({
      kind: "source",
      method: "file",
      source: { kind: "bytes", base64: "AAAA" },
    })

    answer({ type: "failure", id: jobOf(1), failure: REFUSED })
    await vi.advanceTimersByTimeAsync(0)
    expect(captureMock).toHaveBeenLastCalledWith(pages()[0], "address", true)
    // Under the same id, or it would have lost its place in the line.
    expect(translations().at(-1)).toMatchObject({
      id: jobOf(1),
      source: { kind: "bytes", base64: "AAAA" },
    })
    expect(statuses(controller)[0]).toBe("working")
  })

  it.each([
    ["the page can't read it either", UNREADABLE, () => {}],
    ["the reader went on meanwhile", null, () => scrollTo(6)],
  ])("gives up the place kept for a picture when %s", async (_, capture, act) => {
    const controller = await load()
    scrollTo(1)
    await controller.turnOn("button")
    await vi.advanceTimersByTimeAsync(0)
    captureMock.mockReturnValueOnce(
      new Promise((resolve) => {
        if (capture) setTimeout(resolve, 1_000, capture)
      }),
    )
    const id = jobOf(1)
    answer({ type: "failure", id, failure: REFUSED })
    act()
    await vi.advanceTimersByTimeAsync(1_000)
    expect(posted).toContainEqual(expect.objectContaining({ type: "cancel", id }))
    expect(translations().filter((message) => message.id === id)).toHaveLength(1)
  })

  it("gives up on a site that keeps every picture from us", async () => {
    chapter(2)
    const controller = await load()
    scrollTo(1)
    await controller.turnOn("button")
    await vi.advanceTimersByTimeAsync(0)
    captureMock.mockResolvedValue(UNREADABLE)

    answer({ type: "failure", id: jobOf(1), failure: REFUSED })
    await vi.advanceTimersByTimeAsync(0)
    // The other page may still come through.
    expect(controller.getSnapshot().enabled).toBe(true)
    answer({ type: "failure", id: jobOf(2), failure: REFUSED })
    await vi.advanceTimersByTimeAsync(0)

    expect(controller.getSnapshot().enabled).toBe(false)
    expect(toastAddMock).toHaveBeenCalledWith(expect.objectContaining({ id: "manga-blocked" }))
    expect(tabMemory).toEqual(EMPTY_MANGA_TAB_MEMORY)
    expect(sendMessageMock).toHaveBeenCalledWith("reportMangaBlocked", {
      ruleId: "manga-test",
      status: 403,
    })
  })

  it.each([
    ["its server refuses it", REFUSED],
    ["it is nothing the server reads", { kind: "unreadable", reason: "unusable", status: null }],
  ] as const)("fails only the page when %s and others could be read", async (_, failure) => {
    const controller = await load()
    scrollTo(1)
    await controller.turnOn("button")
    await vi.advanceTimersByTimeAsync(0)
    captureMock.mockResolvedValue(UNREADABLE)
    answer({ type: "failure", id: jobOf(2), failure })
    await vi.advanceTimersByTimeAsync(0)
    answer({ type: "result", id: jobOf(1), result: PAGE_RESULT })

    expect(controller.getSnapshot().enabled).toBe(true)
    expect(statuses(controller).slice(0, 2)).toEqual(["done", "failed"])
    expect(toastAddMock).not.toHaveBeenCalled()
    expect(sendMessageMock).not.toHaveBeenCalledWith("reportMangaBlocked", expect.anything())
  })

  it("tries again when a picture's server is in trouble, and never says it keeps its pictures", async () => {
    chapter(1)
    const controller = await load()
    scrollTo(1)
    await controller.turnOn("button")
    await vi.advanceTimersByTimeAsync(0)
    const trouble = { kind: "unreadable", reason: "unreachable", status: 503 } as const
    captureMock.mockImplementation(async (element, after) =>
      after === null
        ? {
            kind: "source",
            method: "address",
            source: { ...PICTURE_SOURCE, url: element.getAttribute("src") },
          }
        : UNREADABLE,
    )

    answer({ type: "failure", id: jobOf(1), failure: trouble })
    await vi.advanceTimersByTimeAsync(0)
    expect(translations()).toHaveLength(2)
    expect(statuses(controller)).toEqual(["working"])

    answer({ type: "failure", id: jobOf(1), failure: trouble })
    await vi.advanceTimersByTimeAsync(0)
    expect(statuses(controller)).toEqual(["failed"])
    expect(controller.getSnapshot().enabled).toBe(true)
    expect(toastAddMock).not.toHaveBeenCalled()
  })

  // A reader whose canvases can't be told or read back: found out page by page.
  it("gives up on a site none of whose first three canvases can be read", async () => {
    canvasChapter(["a", "b", "c", "d"])
    captureMock.mockResolvedValue(UNREADABLE)
    const controller = await load()
    scrollTo(1)
    await controller.turnOn("button")
    await vi.advanceTimersByTimeAsync(0)
    expect(controller.getSnapshot().enabled).toBe(false)
    expect(toastAddMock).toHaveBeenCalledWith(expect.objectContaining({ id: "manga-blocked" }))
  })

  describe("where the recorder came after the site had drawn its pages", () => {
    const reload = vi.fn<() => void>()

    beforeEach(() => {
      canvasChapter(["a", "b", "c", "d"])
      captureMock.mockResolvedValue({ kind: "missed" })
      reload.mockReset()
      const { href, hostname, origin } = window.location
      vi.stubGlobal("location", { href, hostname, origin, reload })
    })

    // The server has only just let the account in, on its first visit to a canvas site.
    it.each([
      ["all the pages", []],
      // A cover that is a picture, say.
      ["the pages after the one on screen", ["a"]],
    ])("loads the page again, once, for a reader who turns it on over %s", async (_, readable) => {
      captureMock.mockImplementation(async (element) =>
        readable.includes(element.getAttribute("data-key") ?? "")
          ? { kind: "source", method: "pixels", source: { kind: "bytes", base64: "AAAA" } }
          : { kind: "missed" },
      )
      const controller = await load()
      scrollTo(1)
      controller.onButtonClick()
      await vi.advanceTimersByTimeAsync(0)
      expect(reload).toHaveBeenCalledTimes(1)
      // As the page comes again, it turns on by itself.
      expect(tabMemory).toEqual(ON_HERE)

      await vi.advanceTimersByTimeAsync(3000)
      expect(reload).toHaveBeenCalledTimes(1)
      expect(toastAddMock).not.toHaveBeenCalled()
    })

    it("never loads it again by itself, nor takes the site for one that keeps its pictures", async () => {
      inTab("on")
      const other = sendMessageMock.getMockImplementation()!
      sendMessageMock.mockImplementation(async (type, data) => {
        if (type === "getMangaTabMemory") await new Promise((resolve) => setTimeout(resolve, 50))
        return await other(type, data)
      })
      const controller = await load()
      // By the time it turns on, the browser has told what is on screen.
      scrollTo(1)
      await vi.advanceTimersByTimeAsync(600)
      expect(reload).not.toHaveBeenCalled()
      expect(statuses(controller)).toEqual(["failed", "failed", "failed", "failed"])
      expect(controller.getSnapshot().pages.every((page) => page.needsReload)).toBe(true)
      expect(controller.getSnapshot().enabled).toBe(true)
      expect(toastAddMock).not.toHaveBeenCalled()
    })

    it("leaves a reader where they are once they have read on", async () => {
      captureMock.mockImplementation(async (element) =>
        element.getAttribute("data-key") === "a"
          ? { kind: "missed" }
          : { kind: "source", method: "pixels", source: { kind: "bytes", base64: "AAAA" } },
      )
      const controller = await load()
      // The reader is on the second page, drawn since, and goes back to the first.
      scrollTo(2)
      controller.onButtonClick()
      await vi.advanceTimersByTimeAsync(0)
      scrollTo(1)
      await vi.advanceTimersByTimeAsync(500)
      expect(statuses(controller)[0]).toBe("failed")
      expect(reload).not.toHaveBeenCalled()
    })
  })

  // Its canvas has no name to tell the next page by, only that it was drawn on again.
  it("finds out that a reader's one canvas can never be read", async () => {
    canvasChapter(["a"])
    lookMock.mockReturnValue({ key: null })
    captureMock.mockResolvedValue(UNREADABLE)
    const controller = await load()
    scrollTo(1)
    await controller.turnOn("button")
    await vi.advanceTimersByTimeAsync(0)
    for (let page = 1; page < 3; page++) {
      expect(statuses(controller)).toEqual(["failed"])
      drawOn(1, "the next")
      expect(statuses(controller)).toEqual([])
      await vi.advanceTimersByTimeAsync(500)
    }
    expect(controller.getSnapshot().enabled).toBe(false)
    expect(toastAddMock).toHaveBeenCalledWith(expect.objectContaining({ id: "manga-blocked" }))
  })

  // A placeholder without ".svg" in its address, on the pages ahead.
  it("doesn't count odd pictures against a site whose others can be had", async () => {
    const controller = await load()
    scrollTo(1)
    await controller.turnOn("button")
    await vi.advanceTimersByTimeAsync(0)
    answer({ type: "failure", id: jobOf(2), failure: { kind: "skipped", isLayer: true } })
    captureMock.mockResolvedValue(UNREADABLE)
    for (const index of [1, 3, 4]) {
      answer({ type: "failure", id: jobOf(index), failure: UNREADABLE })
      await vi.advanceTimersByTimeAsync(0)
    }
    expect(controller.getSnapshot().enabled).toBe(true)
    expect(toastAddMock).not.toHaveBeenCalled()
  })
})

// The design: the button goes back to off, the pages translated stay, and every later click asks.
describe("the allowance running out", () => {
  const QUOTA = {
    kind: "quota",
    data: { plan: "free", limitPages: 20, remainingPages: 0, pages: 1, resetAt: null },
  } as const
  const DIALOG = { kind: "quota", plan: "free", limitPages: 20, resetAt: null, short: null }

  /** Page 1 done, page 2 with the server, and page 3 the one it had no pages left for. */
  async function runOut() {
    const controller = await load()
    scrollTo(1)
    await controller.turnOn("button")
    await vi.advanceTimersByTimeAsync(0)
    answer({ type: "result", id: jobOf(1), result: PAGE_RESULT })
    answer({ type: "working", id: jobOf(2) })
    answer({ type: "working", id: jobOf(3) })
    answer({ type: "failure", id: jobOf(3), failure: QUOTA })
    return controller
  }

  it("turns off with the dialog, and leaves what was translated", async () => {
    const controller = await runOut()
    expect(controller.getSnapshot()).toMatchObject({ enabled: false, dialog: DIALOG })
    expect(posted.filter((message) => message.type === "cancel")).toEqual([
      { type: "cancel", id: jobOf(2), force: false },
      { type: "cancel", id: jobOf(4), force: false },
      { type: "cancel", id: jobOf(5), force: false },
    ])
    // Page 2 may still come, and be charged for. The others have no bar.
    expect(statuses(controller)).toEqual(["done", "working"])
    const withBar = [...document.images].filter((image) => controller.isAt(image))
    expect(withBar).toEqual([...document.images].slice(0, 2))
    answer({ type: "result", id: jobOf(2), result: PAGE_RESULT })
    expect(statuses(controller)).toEqual(["done", "done"])

    scrollTo(5)
    await vi.advanceTimersByTimeAsync(1_000)
    scrollTo(1)
    await vi.advanceTimersByTimeAsync(1_000)
    expect(translations()).toHaveLength(5)
    expect(statuses(controller)).toEqual(["done", "done"])
  })

  it("tells once while reading, and again on every click", async () => {
    const controller = await runOut()
    controller.closeDialog()
    answer({ type: "failure", id: jobOf(2), failure: QUOTA })
    expect(controller.getSnapshot().dialog).toBeNull()

    sendMessageMock.mockImplementation(async (type) =>
      type === "fetchMangaUsage"
        ? {
            kind: "ok",
            usage: { ...USAGE, ...QUOTA.data, usedPages: 20 },
          }
        : null,
    )
    for (let click = 0; click < 2; click++) {
      controller.onButtonClick()
      await vi.advanceTimersByTimeAsync(0)
      expect(controller.getSnapshot()).toMatchObject({ enabled: false, dialog: DIALOG })
      controller.closeDialog()
    }
    expect(statuses(controller)).toEqual(["done"])
  })

  // A strip of four pages, with three left: they aren't used up.
  it("says how many are left when a long strip counts more", async () => {
    const controller = await load()
    scrollTo(1)
    await controller.turnOn("button")
    await vi.advanceTimersByTimeAsync(0)
    const data = { ...QUOTA.data, remainingPages: 3, pages: 4 }
    answer({ type: "failure", id: jobOf(1), failure: { kind: "quota", data } })
    expect(controller.getSnapshot().dialog).toEqual({ ...DIALOG, short: { left: 3, needed: 4 } })
    // Or the next chapter would turn it on by itself, to be refused and open the dialog again.
    expect(tabMemory).toEqual(RAN_OUT)
  })

  describe("with given pages too", () => {
    const resetAt = "2027-01-01T00:00:00.000Z"
    const expiresAt = "2027-01-30T00:00:00.000Z"
    /** 500 given pages beside the plan's, `left` of them in all: the plan's go first. */
    const usageOf = (plan: "free" | "pro", left: number) => {
      const own = plan === "free" ? 20 : 500
      const count = (limitPages: number, remainingPages: number) => ({
        limitPages,
        usedPages: limitPages - remainingPages,
        remainingPages,
      })
      const planResetAt = plan === "free" ? null : resetAt
      return {
        ...USAGE,
        plan,
        ...count(own + 500, left),
        resetAt: planResetAt,
        pools: [
          { id: "plan", source: "plan", ...count(own, 0), resetAt: planResetAt, expiresAt: null },
          { id: "g1", source: "grant", ...count(500, left), resetAt: null, expiresAt },
        ] satisfies MangaUsage["pools"],
      }
    }

    it.each([
      ["free", DIALOG],
      ["pro", { ...DIALOG, plan: "pro", limitPages: 500, resetAt }],
    ] as const)("tells what %s has, and not the total, once all are used", async (plan, dialog) => {
      const usage = usageOf(plan, 0)
      const controller = await load()
      scrollTo(1)
      await controller.turnOn("button")
      await vi.advanceTimersByTimeAsync(0)
      answer({
        type: "failure",
        id: jobOf(1),
        failure: { kind: "quota", data: { ...usage, pages: 1 } },
      })
      expect(controller.getSnapshot().dialog).toEqual(dialog)

      controller.closeDialog()
      // The plan's pool isn't told by its place: a server may take given pages first.
      const givenFirst = { ...usage, pools: usage.pools.toReversed() }
      sendMessageMock.mockImplementation(async (type) =>
        type === "fetchMangaUsage" ? { kind: "ok", usage: givenFirst } : null,
      )
      controller.onButtonClick()
      await vi.advanceTimersByTimeAsync(0)
      expect(controller.getSnapshot()).toMatchObject({ enabled: false, dialog })
    })

    it("counts those left of every pool when a long strip counts more", async () => {
      const data = { ...usageOf("free", 3), pages: 4 }
      const controller = await load()
      scrollTo(1)
      await controller.turnOn("button")
      await vi.advanceTimersByTimeAsync(0)
      answer({ type: "failure", id: jobOf(1), failure: { kind: "quota", data } })
      expect(controller.getSnapshot().dialog).toEqual({ ...DIALOG, short: { left: 3, needed: 4 } })
    })
  })

  // It stays off there by itself, and starts translated again once there are pages.
  it("leaves it on for the tab's next chapters when none is left", async () => {
    await runOut()
    expect(tabMemory).toEqual(ON_HERE)
  })

  it("goes on with a click once the reader upgraded", async () => {
    const controller = await runOut()
    controller.closeDialog()
    controller.onButtonClick()
    await vi.advanceTimersByTimeAsync(0)
    expect(controller.getSnapshot()).toMatchObject({ enabled: true, dialog: null })
    expect(statuses(controller)).toEqual(["done", "working", "working", "working", "working"])
    // Pages 3 to 5: page 1 is there, page 2 on its way.
    expect(translations()).toHaveLength(8)
  })
})

// Built-in AI's, which a page's translation is paid from too: the allowance may be far from spent.
describe("the credit running out", () => {
  const RESET_AT = "2026-12-28T00:00:00.000Z"

  /** Page 1 done, page 2 with the server, and page 3 the one it had no credit left for. */
  async function runOut() {
    const controller = await load()
    scrollTo(1)
    await controller.turnOn("button")
    await vi.advanceTimersByTimeAsync(0)
    answer({ type: "result", id: jobOf(1), result: PAGE_RESULT })
    answer({ type: "working", id: jobOf(2) })
    answer({ type: "failure", id: jobOf(3), failure: { kind: "credit", resetAt: RESET_AT } })
    return controller
  }

  it.each([
    ["Free", { plan: "free" }, true, { plan: "free", creditPack: false }],
    ["Pro", { plan: "pro" }, true, { plan: "pro", creditPack: true }],
    ["Pro on a trial", { plan: "pro" }, false, { plan: "pro", creditPack: false }],
    ["Ultra", null, true, { plan: "ultra", creditPack: true }],
  ])("turns off, keeps what was translated, and offers %s what it may buy", async (...account) => {
    const [, plan, buyable, offer] = account
    planMock.mockResolvedValue(plan)
    buyableMock.mockResolvedValue(buyable)
    const controller = await runOut()
    expect(controller.getSnapshot().enabled).toBe(false)
    await vi.advanceTimersByTimeAsync(0)

    expect(controller.getSnapshot().dialog).toEqual({ kind: "credit", resetAt: RESET_AT, ...offer })
    expect(statuses(controller)).toEqual(["done", "working"])
    // The other pages under way are refused as well.
    controller.closeDialog()
    answer({ type: "failure", id: jobOf(2), failure: { kind: "credit", resetAt: RESET_AT } })
    await vi.advanceTimersByTimeAsync(1_000)
    expect(controller.getSnapshot().dialog).toBeNull()
    expect(translations()).toHaveLength(5)
  })

  // Pages are left, so nothing would tell before the dialog is there again.
  it("doesn't turn on by itself on the next chapter", async () => {
    planMock.mockResolvedValue({ plan: "free" })
    await runOut()
    expect(tabMemory).toEqual(RAN_OUT)
  })

  it("says nothing to a reader who turned it on again before the plan was known", async () => {
    let tellPlan: (plan: { plan: string }) => void = () => {}
    planMock.mockReturnValue(new Promise((resolve) => (tellPlan = resolve)))
    const controller = await runOut()
    controller.onButtonClick()
    await vi.advanceTimersByTimeAsync(0)
    tellPlan({ plan: "free" })
    await vi.advanceTimersByTimeAsync(0)
    expect(controller.getSnapshot()).toMatchObject({ enabled: true, dialog: null })
  })
})

// Chrome's speculation rules: a site may have the next chapter rendered as the pointer rests on it,
// hidden until the reader goes there.
describe("a page rendered before the reader goes to it", () => {
  it("asks for nothing and sends nothing until they do", async () => {
    visibility = "hidden"
    let answerUsage: (value: unknown) => void = () => {}
    sendMessageMock.mockImplementation(async (type: string) => {
      if (type === "getMangaTabMemory") return ON_HERE
      if (type === "getMangaAccess") return true
      return type === "fetchMangaUsage"
        ? await new Promise((resolve) => (answerUsage = resolve))
        : null
    })
    const controller = await load()
    scrollTo(1)
    // A picture that comes has it look again.
    addPage(11)
    await vi.advanceTimersByTimeAsync(5_000)
    expect(sendMessageMock).not.toHaveBeenCalled()
    expect(controller.getSnapshot().available).toBe(false)

    look("visible")
    await vi.advanceTimersByTimeAsync(0)
    scrollTo(1)
    answerUsage({ kind: "ok", usage: USAGE })
    await vi.advanceTimersByTimeAsync(0)
    expect(controller.getSnapshot()).toMatchObject({ available: true, enabled: true })
    expect(sentPages()).toEqual([1, 2, 3, 4, 5])
  })
})

describe("turning on", () => {
  // Someone the server let in before (background/manga/access.ts).
  it("opens the sign-in dialog without turning on for a reader whose session ended", async () => {
    sendMessageMock.mockImplementation(async (type: string) => {
      if (type === "fetchMangaUsage") return { kind: "signedOut" }
      if (type === "getMangaAccess") return true
      return null
    })
    const controller = await load()
    scrollTo(1)
    controller.onButtonClick()
    await vi.advanceTimersByTimeAsync(0)

    expect(controller.getSnapshot().dialog).toEqual({ kind: "login" })
    // The button is there for them to click again once they are logged in.
    expect(controller.getSnapshot()).toMatchObject({ available: true, enabled: false })
    expect(translations()).toEqual([])
  })

  it("shows the allowance dialog instead of turning on when none is left", async () => {
    sendMessageMock.mockImplementation(async (type: string) => {
      if (type === "fetchMangaUsage") {
        return {
          kind: "ok",
          usage: {
            ...USAGE,
            plan: "free",
            limitPages: 20,
            usedPages: 20,
            remainingPages: 0,
            resetAt: null,
          },
        }
      }
      if (type === "getMangaAccess") return true
      return null
    })
    const controller = await load()
    scrollTo(1)
    controller.onButtonClick()
    await vi.advanceTimersByTimeAsync(0)

    expect(controller.getSnapshot().dialog).toEqual({
      kind: "quota",
      plan: "free",
      limitPages: 20,
      resetAt: null,
      short: null,
    })
    expect(controller.getSnapshot().enabled).toBe(false)
    expect(translations()).toEqual([])
  })

  // A single-page site: the reader went back to the title page while the server was asked.
  it("stays off when the reader left the reading page before the allowance was known", async () => {
    let answerUsage: (value: unknown) => void = () => {}
    const usage = new Promise((resolve) => (answerUsage = resolve))
    sendMessageMock.mockImplementation(async (type: string) => {
      if (type === "getMangaAccess") return true
      return type === "fetchMangaUsage" ? await usage : null
    })
    const stopListening = setupUrlChangeListener()
    try {
      const controller = await load()
      controller.onButtonClick()
      window.history.pushState(null, "", "/title")
      answerUsage({ kind: "ok", usage: USAGE })
      await vi.advanceTimersByTimeAsync(4_000)
      expect(controller.getSnapshot()).toMatchObject({ enabled: false, starting: false })
      expect(toastAddMock).not.toHaveBeenCalled()
      expect(sendMessageMock).not.toHaveBeenCalledWith("changeMangaTabMemory", expect.anything())
    } finally {
      stopListening()
    }
  })

  it("doesn't look for pages where the reader went to after turning it on", async () => {
    const stopListening = setupUrlChangeListener()
    try {
      const controller = await load()
      await controller.turnOn("button")
      window.history.pushState(null, "", "/title")
      await vi.advanceTimersByTimeAsync(4_000)
      expect(toastAddMock).not.toHaveBeenCalled()
    } finally {
      stopListening()
    }
  })

  it.each([
    ["signed out", { kind: "signedOut" }, "login"],
    [
      "out of pages",
      { kind: "ok", usage: { ...USAGE, usedPages: 500, remainingPages: 0 } },
      "quota",
    ],
  ])(
    "tells a reader %s who clicks while the next chapter turns on by itself",
    async (_, prepared, dialog) => {
      inTab("on")
      let answerUsage: (value: unknown) => void = () => {}
      const other = sendMessageMock.getMockImplementation()!
      sendMessageMock.mockImplementation(async (type, data) =>
        type === "fetchMangaUsage"
          ? await new Promise((resolve) => (answerUsage = resolve))
          : await other(type, data),
      )
      const controller = await load()
      expect(controller.getSnapshot().starting).toBe(true)
      controller.onButtonClick()
      answerUsage(prepared)
      await vi.advanceTimersByTimeAsync(0)
      expect(controller.getSnapshot()).toMatchObject({ enabled: false, dialog: { kind: dialog } })
      expect(
        sendMessageMock.mock.calls.filter(([type]) => type === "fetchMangaUsage"),
      ).toHaveLength(1)
    },
  )

  // On in a tab stays on for its next chapter, without a dialog if it can't.
  it("turns on by itself on the next chapter in the same tab, silently", async () => {
    sendMessageMock.mockImplementation(async (type: string) => {
      if (type === "getMangaTabMemory") return ON_HERE
      if (type === "getMangaAccess") return true
      if (type === "fetchMangaUsage") return { kind: "signedOut" }
      return null
    })
    const controller = await load()
    await vi.advanceTimersByTimeAsync(0)

    expect(sendMessageMock).toHaveBeenCalledWith("fetchMangaUsage")
    expect(controller.getSnapshot().dialog).toBeNull()
    expect(controller.getSnapshot().enabled).toBe(false)
  })
})

describe("a site on the reader's list of those translated as they open", () => {
  const QUOTA = {
    kind: "quota",
    data: { plan: "pro", limitPages: 500, remainingPages: 0, pages: 1, resetAt: USAGE.resetAt },
  } as const

  function usageIs(prepared: unknown) {
    const other = sendMessageMock.getMockImplementation()!
    sendMessageMock.mockImplementation(async (type, data) =>
      type === "fetchMangaUsage" ? prepared : await other(type, data),
    )
  }

  beforeEach(() => {
    listedAs = () => LISTED
  })

  it("starts translated, the page on screen and the next four", async () => {
    const controller = await load()
    expect(controller.getSnapshot().enabled).toBe(true)
    scrollTo(1)
    await vi.advanceTimersByTimeAsync(600)
    expect(sentPages()).toEqual([1, 2, 3, 4, 5])
  })

  // They open chapters in tabs behind, and go past them with Ctrl+Tab: each would send five pages.
  it.each([
    ["at once", 0],
    ["as they have gone on", 1_000],
  ])(
    "sends nothing in a tab the reader only goes past, with the allowance known %s",
    async (_, ms) => {
      const other = sendMessageMock.getMockImplementation()!
      sendMessageMock.mockImplementation(async (type, data) => {
        if (type === "fetchMangaUsage") await new Promise((resolve) => setTimeout(resolve, ms))
        return await other(type, data)
      })
      visibility = "hidden"
      const controller = await load()
      for (const index of [11, 12, 13]) {
        look("visible")
        scrollTo(1)
        await vi.advanceTimersByTimeAsync(400)
        look("hidden")
        // The chapter goes on loading.
        addPage(index)
        pages()[1]!.dispatchEvent(new Event("load"))
        await vi.advanceTimersByTimeAsync(10_000)
      }
      expect(controller.getSnapshot().enabled).toBe(true)
      expect(sentPages()).toEqual([])

      look("visible")
      await vi.advanceTimersByTimeAsync(600)
      expect(sentPages()).toEqual([1, 2, 3, 4, 5])
    },
  )

  it("stays off in a tab where the reader turned it off, and not in another tab", async () => {
    const chapter1 = await load()
    scrollTo(1)
    await vi.advanceTimersByTimeAsync(600)
    answer({ type: "working", id: jobOf(1) })
    chapter1.onButtonClick()
    expect(chapter1.getSnapshot().enabled).toBe(false)
    // The server had it already.
    answer({ type: "result", id: jobOf(1), result: PAGE_RESULT })
    chapter1.dispose()

    const chapter2 = await load()
    expect(chapter2.getSnapshot()).toMatchObject({ available: true, enabled: false })
    chapter2.dispose()

    // Back from another site of the list.
    inTab("on", "a.example")
    const chapter3 = await load()
    expect(chapter3.getSnapshot()).toMatchObject({ available: true, enabled: false })
    chapter3.dispose()

    tabMemory = EMPTY_MANGA_TAB_MEMORY
    expect((await load()).getSnapshot().enabled).toBe(true)
  })

  it.each([
    ["starts though it was turned off on another site", "off", true],
    ["starts coming from a site it was on for", "on", true],
    ["stays off once the credit was spent in this tab", "ranOut", false],
  ] as const)("%s", async (_, change, enabled) => {
    inTab(change, "a.example")
    expect((await load()).getSnapshot().enabled).toBe(enabled)
  })

  // As one that is loaded anew would be.
  it.each<[string, string, boolean]>([
    ["stays on as Back brings it, though it was turned off on another site", "a.example", true],
    ["is off as Back brings it, once it was turned off on a later page", HERE, false],
  ])("%s", async (_, host, enabled) => {
    const controller = await load()
    window.dispatchEvent(new Event("pagehide"))
    inTab("off", host)
    inTab("on", "b.example")
    inTab("off", "b.example")
    window.dispatchEvent(Object.assign(new Event("pageshow"), { persisted: true }))
    await vi.advanceTimersByTimeAsync(0)
    expect(controller.getSnapshot().enabled).toBe(enabled)
  })

  it("stays off where the background can't say whether the reader turned it off", async () => {
    const other = sendMessageMock.getMockImplementation()!
    sendMessageMock.mockImplementation(async (type, data) => {
      if (type === "getMangaTabMemory") throw new Error("The background didn't answer")
      return await other(type, data)
    })
    expect((await load()).getSnapshot().enabled).toBe(false)
  })

  it.each([
    ["a reader who is logged out", { kind: "signedOut" }],
    ["one with no page left", { kind: "ok", usage: { ...USAGE, remainingPages: 0 } }],
  ])("stays off without a word for %s, until they click", async (_, prepared) => {
    usageIs(prepared)
    const controller = await load()
    expect(controller.getSnapshot()).toMatchObject({ enabled: false, dialog: null })
    controller.onButtonClick()
    await vi.advanceTimersByTimeAsync(0)
    expect(controller.getSnapshot().dialog).not.toBeNull()
  })

  it.each([
    ["the credit is spent", { kind: "credit", resetAt: null }],
    ["no page is left", QUOTA],
    [
      "fewer pages are left than a strip counts",
      { ...QUOTA, data: { ...QUOTA.data, remainingPages: 2, pages: 4 } },
    ],
    ["the session ended", { kind: "signedOut" }],
  ] as const)("goes off without a word where the first page finds that %s", async (_, failure) => {
    // The reader may have loaded the page again, or gone on, before the server had answered.
    for (const again of [false, true]) {
      tabMemory = EMPTY_MANGA_TAB_MEMORY
      const first = await load()
      scrollTo(1)
      await vi.advanceTimersByTimeAsync(600)
      if (again) first.dispose()
      const controller = again ? await load() : first
      scrollTo(1)
      await vi.advanceTimersByTimeAsync(600)
      answer({ type: "failure", id: jobOf(1), failure })
      await vi.advanceTimersByTimeAsync(0)
      expect(controller.getSnapshot()).toMatchObject({ enabled: false, dialog: null })
      expect(statuses(controller)).not.toContain("failed")
      controller.dispose()
    }
  })

  // They were reading along, and it stopped. A page without text shows nothing of it.
  it.each([
    ["tells the reader why it stops once a page is translated", PAGE_RESULT, "quota", ON_HERE],
    [
      "goes off without a word after a page that has no text",
      { ...PAGE_RESULT, patches: [], blocks: [] },
      undefined,
      EMPTY_MANGA_TAB_MEMORY,
    ],
  ])("%s", async (_, result, dialog, memory) => {
    const controller = await load()
    scrollTo(1)
    await vi.advanceTimersByTimeAsync(600)
    expect(tabMemory).toEqual(EMPTY_MANGA_TAB_MEMORY)
    answer({ type: "result", id: jobOf(1), result })
    expect(tabMemory).toEqual(memory)
    answer({ type: "failure", id: jobOf(2), failure: QUOTA })
    expect(controller.getSnapshot().enabled).toBe(false)
    expect(controller.getSnapshot().dialog?.kind).toBe(dialog)
  })

  /** The server refuses at once what there is no page left for, and takes its time for the others. */
  async function runOutEarly(failure: typeof QUOTA | { kind: "credit"; resetAt: null }) {
    const controller = await load()
    scrollTo(1)
    await vi.advanceTimersByTimeAsync(600)
    answer({ type: "working", id: jobOf(1) })
    answer({ type: "failure", id: jobOf(3), failure })
    await vi.advanceTimersByTimeAsync(0)
    return controller
  }

  it.each([
    ["pages", QUOTA],
    ["credit", { kind: "credit", resetAt: null }],
  ] as const)(
    "tells the reader that the %s ran out once a page shows that was still to come",
    async (_, failure) => {
      planMock.mockResolvedValue({ plan: "ultra" })
      const controller = await runOutEarly(failure)
      expect(controller.getSnapshot()).toMatchObject({ enabled: false, dialog: null })
      answer({ type: "result", id: jobOf(1), result: PAGE_RESULT })
      await vi.advanceTimersByTimeAsync(0)
      expect(statuses(controller)).toEqual(["done"])
      expect(controller.getSnapshot().dialog?.kind).toBe(failure.kind)
      expect(tabMemory.on).toBeNull()
    },
  )

  it("tells them no second time where they click before that page shows", async () => {
    const controller = await runOutEarly(QUOTA)
    usageIs({ kind: "ok", usage: { ...USAGE, remainingPages: 0 } })
    controller.onButtonClick()
    await vi.advanceTimersByTimeAsync(0)
    expect(controller.getSnapshot().dialog?.kind).toBe("quota")
    controller.closeDialog()
    answer({ type: "result", id: jobOf(1), result: PAGE_RESULT })
    expect(controller.getSnapshot().dialog).toBeNull()
  })

  it("is on for the tab once the reader has a page tried again", async () => {
    const controller = await load()
    scrollTo(1)
    await vi.advanceTimersByTimeAsync(600)
    answer({ type: "failure", id: jobOf(1), failure: { kind: "rejected" } })
    expect(tabMemory).toEqual(EMPTY_MANGA_TAB_MEMORY)
    controller.retry(controller.getSnapshot().pages[0]!.id)
    expect(tabMemory).toEqual(ON_HERE)
  })

  // It may be open in many tabs, and each would send five pages.
  it("starts nothing in a chapter that was open as its site came on the list", async () => {
    listedAs = () => []
    const controller = await load()
    listedAs = () => LISTED
    controller.setConfig({ ...CONFIG })
    addPage(11)
    await vi.advanceTimersByTimeAsync(5_000)
    expect(controller.getSnapshot()).toMatchObject({ available: true, enabled: false })
  })

  // Readers that turn their pages in place write each one in the address.
  it("asks for the allowance once where it can't start, not again with each page", async () => {
    const stopListening = setupUrlChangeListener()
    try {
      usageIs({ kind: "signedOut" })
      await load()
      for (const page of [2, 3]) {
        window.history.pushState(null, "", `?page=${page}`)
        await vi.advanceTimersByTimeAsync(300)
        addPage(10 + page)
        await vi.advanceTimersByTimeAsync(1_000)
      }
      const asked = sendMessageMock.mock.calls.filter(([type]) => type === "fetchMangaUsage")
      expect(asked).toHaveLength(1)
    } finally {
      stopListening()
    }
  })

  it.each([
    ["as they came to it", true],
    ["as they read it", false],
  ])("stays off where failures stopped it, on a site listed %s", async (_, before) => {
    const stopListening = setupUrlChangeListener()
    try {
      listedAs = () => (before ? LISTED : [])
      const controller = await load()
      if (!before) {
        await controller.setEnabledFromPopup(true)
        listedAs = () => LISTED
        controller.setConfig({ ...CONFIG })
      }
      expect(controller.getSnapshot().enabled).toBe(true)
      scrollTo(1)
      await vi.advanceTimersByTimeAsync(600)
      for (const index of [1, 2, 3]) {
        for (let attempt = 1; attempt <= 2; attempt++) {
          answer({ type: "failure", id: jobOf(index), failure: { kind: "failed" } })
          await vi.advanceTimersByTimeAsync(0)
        }
      }
      expect(controller.getSnapshot().enabled).toBe(false)

      window.history.pushState(null, "", "?page=2")
      await vi.advanceTimersByTimeAsync(300)
      addPage(11)
      await vi.advanceTimersByTimeAsync(5_000)
      expect(controller.getSnapshot()).toMatchObject({ available: true, enabled: false })
    } finally {
      stopListening()
    }
  })

  it("starts in the next chapter of a single-page app, and leaves the one after a click alone", async () => {
    const stopListening = setupUrlChangeListener()
    const goTo = async (path: string) => {
      window.history.pushState(null, "", path)
      document.body.replaceChildren()
      await vi.advanceTimersByTimeAsync(300)
      for (let index = 1; index <= 3; index++) addPage(index)
      await vi.advanceTimersByTimeAsync(300)
    }
    try {
      // The reader's list has a part of the site only.
      listedAs = (url) => (url.includes("/manga/") ? LISTED : [])
      window.history.replaceState(null, "", "/novel/1")
      const controller = await load()
      expect(controller.getSnapshot()).toMatchObject({ available: true, enabled: false })

      await goTo("/manga/1")
      expect(controller.getSnapshot().enabled).toBe(true)

      controller.onButtonClick()
      await goTo("/novel/2")
      await goTo("/manga/2")
      expect(controller.getSnapshot()).toMatchObject({ available: true, enabled: false })
    } finally {
      stopListening()
    }
  })
})
