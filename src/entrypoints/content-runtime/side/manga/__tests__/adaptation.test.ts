// @vitest-environment jsdom
import type { MangaUsage } from "@read-frog/api-contract"
import type { MangaPageElement } from "../page-geometry"
import type { Config } from "@/types/config/config"
import type {
  MangaPageResult,
  MangaPortRequest,
  MangaPortResponse,
  MangaTabMemory,
} from "@/utils/manga/protocol"
import type { MangaSite } from "@/utils/manga/site"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { fakeBrowser } from "wxt/testing/fake-browser"
import { storage } from "#imports"
import { DEFAULT_CONFIG } from "@/utils/constants/config"
import { storeMangaAccess } from "@/utils/manga/access"
import { ADAPTED_SITES_KEY } from "@/utils/manga/adapted-sites"
import { EMPTY_MANGA_TAB_MEMORY } from "@/utils/manga/tab-memory"
import { setupUrlChangeListener } from "../../../host/listen"

interface Question {
  id: string
  title: string
  description: string
  actionProps?: { onClick: () => void }
  data?: { secondaryActions: { onClick: () => void }[] }
  onClose?: () => void
}

const { sendMessageMock, toasts, siteMock, captureMock, framed } = vi.hoisted(() => ({
  sendMessageMock: vi.fn<(type: string, data?: unknown) => Promise<unknown>>(),
  /** The toasts that are open, by their id. */
  toasts: new Map<string, unknown>(),
  siteMock: vi.fn<(url: string) => unknown>(),
  captureMock: vi.fn<(element: Element) => Promise<unknown>>(),
  framed: new Set<Element>(),
}))

vi.mock("@/utils/message", () => ({ sendMessage: sendMessageMock }))
vi.mock("@/utils/hosted-ai/upgrade-plan", () => ({ getBuiltInAiUpgradePlan: async () => null }))
vi.mock("@/utils/credit-packs", () => ({ canBuyCreditPack: async () => false }))
vi.mock("@/components/ui/base-ui/toast", () => ({
  toastManager: {
    add: (toast: Question) => toasts.set(toast.id, toast),
    close: (id: string) => {
      const toast = toasts.get(id) as Question | undefined
      toasts.delete(id)
      toast?.onClose?.()
    },
  },
}))
vi.mock("@/utils/manga/site", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/utils/manga/site")>()),
  getMangaSite: (_config: unknown, url: string) => siteMock(url),
}))
vi.mock("../capture", async (importOriginal) => {
  const original = await importOriginal<typeof import("../capture")>()
  const isLoaded = (element: Element) =>
    !element.hasAttribute("data-loading") &&
    (!(element instanceof HTMLImageElement) || element.hasAttribute("src"))
  return {
    ...original,
    isLoaded,
    lookAtPage: (element: MangaPageElement) =>
      !isLoaded(element) || element.hasAttribute("data-blank")
        ? null
        : { key: element instanceof HTMLCanvasElement ? null : original.pageKey(element) },
    captureMangaPage: captureMock,
  }
})
vi.mock("../overlay", () => ({
  MangaPageOverlay: class {
    readonly barSlot = document.createElement("div")
    hasResult = false
    constructor(readonly element: Element) {}
    get screenRect() {
      return null
    }
    setFramed(on: boolean) {
      if (on) framed.add(this.element)
      else framed.delete(this.element)
    }
    setResult(prepared: unknown) {
      this.hasResult = prepared !== null
    }
    destroy() {
      framed.delete(this.element)
    }
    trail = () => false
    leavePicture = () => false
    align() {}
    followScroll() {}
    setBar() {}
    setCovered() {}
    setNear() {}
    showOriginal() {}
  },
}))
vi.mock("../render", async (importOriginal) => ({
  drawsAnything: (await importOriginal<typeof import("../render")>()).drawsAnything,
  prepareMangaPage: async () => ({ width: 1, height: 1, patches: [], texts: [] }),
  releaseMangaPage: () => {},
}))

const USAGE: MangaUsage = {
  plan: "free",
  limitPages: 20,
  usedPages: 0,
  remainingPages: 20,
  resetAt: null,
  rate: { burst: 4, refillMs: 5_000 },
}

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
  blocks: [
    {
      id: 0,
      box: [100, 100, 200, 160],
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

/** A built-in rule whose pictures its site has no more. */
const BROKEN_RULE: MangaSite = {
  ruleIds: ["manga-old-reader"],
  imageSelector: ".old-reader img",
  canvas: false,
  strips: false,
  rightToLeft: null,
  holder: null,
  curtain: null,
  nextPage: null,
  loadsInOrder: false,
  ignoreSources: [],
}

const CHAPTER = "/read/some-title/12"
const SHAPE = `${window.location.host}/read/*/*`

// ------------------------------------------------------------------ the page

class FakeObserver {
  observe() {}
  unobserve() {}
  disconnect() {}
}
let seen: IntersectionObserverCallback | null = null
class FakeIntersectionObserver extends FakeObserver {
  constructor(callback: IntersectionObserverCallback, options?: IntersectionObserverInit) {
    super()
    if (options?.threshold) seen = callback
  }
}

const boxOf = (element: Element) =>
  (element.getAttribute("data-box") ?? "0x0").split("x").map(Number) as [number, number]

function picture(name: string, box = "800x1200") {
  const image = document.createElement("img")
  image.setAttribute("src", `/p/${name}`)
  image.setAttribute("data-box", box)
  return image
}

function canvas(...marks: string[]) {
  const element = document.createElement("canvas")
  Object.assign(element, { width: 800, height: 1200 }).setAttribute("data-box", "800x1200")
  for (const mark of marks) element.setAttribute(mark, "")
  return element
}

/** A chapter's pages in their reader. */
function chapter(...names: string[]) {
  const reader = document.createElement("div")
  reader.append(...names.map((name) => picture(name)))
  document.body.replaceChildren(reader)
  return reader
}

const nameOf = (element: Element) => element.getAttribute("src")!.split("/").at(-1)!

/** The browser says which pictures are in the window: the first alone, but for the ones named. */
function look(...names: string[]) {
  const entries = [...document.querySelectorAll("img")].map((target, index) => {
    const isSeen = names.length > 0 ? names.includes(nameOf(target)) : index === 0
    const size = isSeen ? 800 : 0
    return { target, isIntersecting: isSeen, intersectionRect: { width: size, height: size } }
  })
  seen?.(entries as never, {} as IntersectionObserver)
}

let posted: MangaPortRequest[] = []
let toPage: (message: MangaPortResponse) => void = () => {}

const sent = () => posted.filter((message) => message.type === "translate")
const sentNames = () => captureMock.mock.calls.map(([element]) => nameOf(element))

/** The background's answer to the page that was sent first, each time. */
function answer(result: MangaPageResult) {
  toPage({ type: "result", id: sent()[0]!.id, result })
}

// ------------------------------------------------------------------ the background

/** The reader's settings, but for manga translation's, the default ones. */
const settings = (manga: Partial<Config["manga"]> = {}): Config => ({
  ...DEFAULT_CONFIG,
  manga: { ...DEFAULT_CONFIG.manga, ...manga },
})
let config = settings()
let allowed = true
let tabMemory: MangaTabMemory = EMPTY_MANGA_TAB_MEMORY

const messages = (type: string) =>
  sendMessageMock.mock.calls.filter(([name]) => name === type).map(([, data]) => data)
const reported = () =>
  messages("reportMangaAdaptation").map((data) => (data as { result: string }).result)
const question = () => toasts.get("manga-adapt") as Question | undefined

const controllers: { dispose: () => void }[] = []

type Controller = Awaited<ReturnType<typeof load>>

async function load() {
  const { MangaController } = await import("../controller")
  const controller = new MangaController()
  controllers.push(controller)
  controller.setConfig(config)
  await vi.advanceTimersByTimeAsync(0)
  return controller
}

/** The reader clicks Translate manga in the popup. */
async function ask() {
  const controller = await load()
  await controller.setEnabledFromPopup(true)
  return controller
}

/** … and says that the framed pictures are the pages. */
async function adapt() {
  const controller = await ask()
  question()!.actionProps!.onClick()
  look()
  await vi.advanceTimersByTimeAsync(600)
  return controller
}

beforeEach(async () => {
  vi.useFakeTimers()
  vi.resetModules()
  fakeBrowser.reset()
  window.history.replaceState(null, "", CHAPTER)
  config = settings()
  allowed = true
  tabMemory = EMPTY_MANGA_TAB_MEMORY
  posted = []
  seen = null
  toasts.clear()
  framed.clear()
  siteMock.mockReset()
  siteMock.mockReturnValue(null)
  captureMock.mockReset()
  captureMock.mockImplementation(async (element) => ({
    kind: "source",
    method: "address",
    source: { kind: "bytes", base64: nameOf(element) },
  }))
  sendMessageMock.mockReset()
  sendMessageMock.mockImplementation(async (type) => {
    if (type === "getMangaAccess") return allowed
    if (type === "getMangaTabMemory") return tabMemory
    if (type === "fetchMangaUsage") return { kind: "ok", usage: USAGE }
    return undefined
  })
  await storeMangaAccess({ allowed: true, session: null, askedAt: 0 })
  vi.stubGlobal("IntersectionObserver", FakeIntersectionObserver)
  vi.stubGlobal("ResizeObserver", FakeObserver)
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (
    this: HTMLElement,
  ) {
    // One laid over the picture before it is in its place.
    const lying = this.hasAttribute("data-over") ? this.previousElementSibling! : this
    const shown = [...document.querySelectorAll("[data-box]:not([data-over])")]
    const before = shown.slice(0, Math.max(0, shown.indexOf(lying)))
    const top = before.reduce((sum, element) => sum + boxOf(element)[1], 0)
    return new DOMRect(0, top, ...boxOf(this))
  })
  const whenLoaded = (axis: 0 | 1) =>
    function (this: HTMLImageElement) {
      return this.hasAttribute("data-loading") ? 0 : boxOf(this)[axis]
    }
  vi.spyOn(HTMLImageElement.prototype, "naturalWidth", "get").mockImplementation(whenLoaded(0))
  vi.spyOn(HTMLImageElement.prototype, "naturalHeight", "get").mockImplementation(whenLoaded(1))
  vi.spyOn(HTMLImageElement.prototype, "complete", "get").mockImplementation(function (
    this: HTMLImageElement,
  ) {
    return !this.hasAttribute("data-loading")
  })
  vi.spyOn(fakeBrowser.runtime, "connect").mockReturnValue({
    postMessage: (message: MangaPortRequest) => posted.push(message),
    onMessage: { addListener: (listener: typeof toPage) => (toPage = listener) },
    onDisconnect: { addListener: () => {} },
    disconnect: () => {},
  } as never)
  document.elementsFromPoint = () => []
  chapter("1.jpg", "2.jpg", "3.jpg", "4.jpg", "5.jpg", "6.jpg", "7.jpg")
})

afterEach(() => {
  for (const controller of controllers.splice(0)) controller.dispose()
  window.history.replaceState(null, "", "/")
  vi.useRealTimers()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  document.body.replaceChildren()
  Reflect.deleteProperty(document, "elementsFromPoint")
})

// ------------------------------------------------------------------

describe("the popup on a page no rule names", () => {
  it("offers manga translation where it looks like a chapter, and the page shows nothing of it", async () => {
    const controller = await load()
    await expect(controller.tabState()).resolves.toEqual({
      available: true,
      enabled: false,
      startsByItself: false,
      adapted: false,
    })
    await vi.advanceTimersByTimeAsync(10_000)
    expect(controller.getSnapshot().available).toBe(false)
    expect(sendMessageMock).not.toHaveBeenCalled()
    expect(framed.size).toBe(0)
  })

  it("asks the server for the next time where it never said whether the account may", async () => {
    await storage.removeItem("local:mangaAccess")
    const controller = await load()
    await expect(controller.tabState()).resolves.toMatchObject({ available: false })
    expect(messages("getMangaAccess")).toEqual([{}])
  })

  it.each([
    ["on a page that isn't a chapter", () => window.history.replaceState(null, "", "/holidays")],
    // Its pages are to come, or can't be picked at all.
    [
      "where a rule says that the pages are drawn",
      () => siteMock.mockReturnValue({ ...BROKEN_RULE, canvas: true }),
    ],
    [
      "where a rule says that the pages are in strips",
      () => siteMock.mockReturnValue({ ...BROKEN_RULE, strips: true }),
    ],
  ])("offers nothing %s", async (_, change) => {
    change()
    const controller = await load()
    await expect(controller.tabState()).resolves.toMatchObject({ available: false })
    expect(sendMessageMock).not.toHaveBeenCalledWith("reportMangaAdaptation", expect.anything())
  })
})

describe("the question", () => {
  it("frames the pages, and sends nothing until the reader says yes", async () => {
    const controller = await ask()
    await vi.advanceTimersByTimeAsync(10_000)
    expect([...framed].map(nameOf)).toEqual([
      "1.jpg",
      "2.jpg",
      "3.jpg",
      "4.jpg",
      "5.jpg",
      "6.jpg",
      "7.jpg",
    ])
    expect(controller.getSnapshot()).toMatchObject({ available: false, asking: true })
    expect([...document.images].filter((image) => controller.isAt(image))).toEqual([...framed])
    expect(sent()).toEqual([])
    expect(messages("fetchMangaUsage")).toEqual([])
    expect(messages("keepAdaptedMangaSite")).toEqual([])
  })

  describe("where manga translation is on in the tab", () => {
    beforeEach(() => {
      tabMemory = { ...EMPTY_MANGA_TAB_MEMORY, on: window.location.hostname }
    })

    const readOn = async () => {
      look()
      await vi.advanceTimersByTimeAsync(20_000)
    }

    it("sends nothing until the reader says yes either, nor when asked again after a no", async () => {
      const controller = await ask()
      await readOn()
      expect(question()!.title).toBe("manga.adapt.question")
      expect(sent()).toEqual([])
      question()!.data!.secondaryActions[0]!.onClick()
      await controller.setEnabledFromPopup(true)
      await readOn()
      expect(question()!.title).toBe("manga.adapt.question")
      expect(sent()).toEqual([])
      question()!.actionProps!.onClick()
      await readOn()
      expect(sentNames()).toEqual(["1.jpg", "2.jpg", "3.jpg", "4.jpg", "5.jpg"])
    })

    it("sends nothing of a chapter that a single-page app went on to", async () => {
      setupUrlChangeListener()
      const controller = await adapt()
      const before = sent().length
      window.history.pushState(null, "", "/viewer?id=7")
      chapter("71.jpg", "72.jpg")
      await vi.advanceTimersByTimeAsync(6000)
      await controller.setEnabledFromPopup(true)
      await readOn()
      expect(question()!.title).toBe("manga.adapt.question")
      expect(sent()).toHaveLength(before)
      question()!.actionProps!.onClick()
      await readOn()
      expect(sentNames().slice(before)).toEqual(["71.jpg", "72.jpg"])
    })

    it("tells of no framed picture as a page read", async () => {
      setupUrlChangeListener()
      const controller = await adapt()
      window.history.pushState(null, "", "/viewer?id=7")
      chapter("71.jpg", "72.jpg")
      await vi.advanceTimersByTimeAsync(6000)
      sendMessageMock.mockClear()
      await controller.setEnabledFromPopup(true)
      await readOn()
      question()!.data!.secondaryActions[0]!.onClick()
      await vi.advanceTimersByTimeAsync(6000)
      expect(messages("reportMangaPageRead")).toEqual([])
      expect(reported()).toEqual(["declined"])
    })
  })

  it("stays as it is where the reader clicks again before the next picture is there", async () => {
    const controller = await ask()
    const asked = question()
    const next = picture("8.jpg")
    next.setAttribute("data-loading", "")
    document.querySelector("div")!.replaceChildren(next)
    await vi.advanceTimersByTimeAsync(1000)
    await controller.setEnabledFromPopup(true)
    expect([...toasts.values()]).toEqual([asked])
  })

  it("starts with the page on screen and the next four on yes", async () => {
    const controller = await adapt()
    expect(sentNames()).toEqual(["1.jpg", "2.jpg", "3.jpg", "4.jpg", "5.jpg"])
    expect(framed.size).toBe(0)
    expect(controller.getSnapshot()).toMatchObject({ available: true, enabled: true })
    expect(reported()).toEqual(["started"])
  })

  it.each([
    ["no", () => question()!.data!.secondaryActions[0]!.onClick()],
    ["nothing, and closes it", () => question()!.onClose!()],
  ])("leaves the page alone where the reader says %s", async (_, click) => {
    const controller = await ask()
    click()
    look()
    await vi.advanceTimersByTimeAsync(10_000)
    expect(question()).toBeUndefined()
    expect(framed.size).toBe(0)
    expect(controller.getSnapshot()).toMatchObject({ available: false, asking: false })
    expect(sent()).toEqual([])
    expect(messages("keepAdaptedMangaSite")).toEqual([])
    expect(reported()).toEqual(["declined"])
  })

  it("frames the pages that load while it is asked", async () => {
    const late = picture("8.jpg")
    late.setAttribute("data-loading", "")
    document.querySelector("div")!.append(late)
    await ask()
    expect(framed.has(late)).toBe(false)
    late.removeAttribute("data-loading")
    late.dispatchEvent(new Event("load"))
    await vi.advanceTimersByTimeAsync(300)
    expect(framed.has(late)).toBe(true)
  })

  it("sends nothing of the framed pages either as a single-page app leaves them behind", async () => {
    setupUrlChangeListener()
    siteMock.mockReturnValue(BROKEN_RULE)
    tabMemory = { ...EMPTY_MANGA_TAB_MEMORY, on: window.location.hostname }
    const controller = await ask()
    await vi.advanceTimersByTimeAsync(5000)
    look()
    await vi.advanceTimersByTimeAsync(300)
    window.history.pushState(null, "", "/title/some-title")
    expect(controller.getSnapshot()).toMatchObject({ available: false, asking: false })
    await vi.advanceTimersByTimeAsync(5000)
    expect(sent()).toEqual([])
  })

  it("goes as the reader leaves the chapter in a single-page app", async () => {
    setupUrlChangeListener()
    const controller = await ask()
    window.history.pushState(null, "", "/title/some-title")
    await vi.advanceTimersByTimeAsync(0)
    expect(question()).toBeUndefined()
    expect(framed.size).toBe(0)
    expect(controller.getSnapshot().asking).toBe(false)
    expect(reported()).toEqual([])
  })

  it("is about the address that a single-page app went on to unheard", async () => {
    window.history.replaceState(null, "", "/viewer?id=7")
    const controller = await load()
    window.history.pushState(null, "", "/viewer?id=7&volume=2")
    await expect(controller.tabState()).resolves.toMatchObject({ available: true })
    window.history.pushState(null, "", "/viewer?id=7&volume=2&part=1")
    await controller.setEnabledFromPopup(true)
    expect(question()!.title).toBe("manga.adapt.question")
    expect(framed.size).toBe(7)
  })

  it("isn't asked where the server doesn't let the account in any more", async () => {
    allowed = false
    await ask()
    expect(question()).toBeUndefined()
    expect(framed.size).toBe(0)
  })

  it("tells the reader where the pages can't be read, and frames nothing", async () => {
    const reader = document.createElement("div")
    // The last ones are drawn as the reader comes to them.
    reader.append(canvas(), canvas("data-blank"), canvas("data-blank"))
    document.body.replaceChildren(reader)
    await ask()
    expect(question()!.title).toBe("manga.adapt.unreadable.title")
    expect(framed.size).toBe(0)
    expect(reported()).toEqual(["canvas"])
    question()!.actionProps!.onClick()
    // The site isn't in the link: the reader says which one it is, if they like.
    expect(messages("openPage")).toEqual([
      { url: expect.not.stringContaining(window.location.host), active: true },
    ])
  })

  it("says it of pages that are cut into strips too, and reports those apart", async () => {
    const reader = chapter("1a.jpg", "1b.jpg", "1c.jpg")
    for (const strip of reader.children) {
      strip.setAttribute("data-box", "800x380")
      strip.setAttribute("style", "position: absolute")
    }
    await ask()
    expect(question()!.title).toBe("manga.adapt.unreadable.title")
    expect(reported()).toEqual(["strips"])
  })

  it("says so only on the page where they can't", async () => {
    setupUrlChangeListener()
    document.body.replaceChildren(canvas())
    await ask()
    expect(question()!.title).toBe("manga.adapt.unreadable.title")
    window.history.pushState(null, "", "/title/some-title")
    await vi.advanceTimersByTimeAsync(0)
    expect(question()).toBeUndefined()
  })
})

describe("keeping a site", () => {
  it("keeps it once a page is translated", async () => {
    await adapt()
    expect(messages("keepAdaptedMangaSite")).toEqual([])
    answer(TRANSLATED)
    expect(messages("keepAdaptedMangaSite")).toEqual([{ shapes: [SHAPE] }])
    expect(messages("reportMangaAdaptation")).toEqual([
      { result: "started", ruleId: null },
      { result: "translated", ruleId: null },
    ])
  })

  it("tells of the pages read there as ones that no rule found", async () => {
    await adapt()
    await vi.advanceTimersByTimeAsync(1000)
    window.dispatchEvent(new Event("pagehide"))
    const read = { ruleId: null, adapted: true, pagePerAddress: false, end: "left" }
    expect(messages("reportMangaPageRead")).toMatchObject([read])
  })

  it("keeps the chapter too where the reader said so at a later page of it", async () => {
    setupUrlChangeListener()
    window.history.replaceState(null, "", "/read/some-title/12/2")
    const controller = await adapt()
    answer(TRANSLATED)
    expect(messages("keepAdaptedMangaSite")).toEqual([{ shapes: [`${SHAPE}/*`, SHAPE] }])
    for (const address of ["/read/some-title/12", "/read/some-title/13"]) {
      window.history.pushState(null, "", address)
      look()
      await vi.advanceTimersByTimeAsync(1000)
      expect(controller.getSnapshot()).toMatchObject({ available: true, enabled: true })
    }
  })

  it("doesn't for a page without text", async () => {
    await adapt()
    answer(TEXTLESS)
    expect(messages("keepAdaptedMangaSite")).toEqual([])
  })

  it("forgets it where the site keeps its pictures from us", async () => {
    await storage.setItem(ADAPTED_SITES_KEY, [SHAPE])
    captureMock.mockResolvedValue({ kind: "unreadable", reason: "refused", status: 403 })
    const controller = await ask()
    await vi.advanceTimersByTimeAsync(3000)
    look()
    await vi.advanceTimersByTimeAsync(1000)
    expect(toasts.has("manga-blocked")).toBe(true)
    expect(messages("forgetAdaptedMangaSite")).toEqual([{ shape: SHAPE }])
    // Its report says which site it was.
    expect(messages("reportMangaBlocked")).toEqual([])
    expect(controller.getSnapshot().available).toBe(false)
  })

  it("forgets it at the reader's word, and the page is as it was", async () => {
    const controller = await adapt()
    answer(TRANSLATED)
    await expect(controller.tabState()).resolves.toMatchObject({ adapted: true })
    controller.undoAdaptationFromPopup()
    expect(messages("forgetAdaptedMangaSite")).toEqual([{ shape: SHAPE }])
    expect(controller.getSnapshot()).toMatchObject({ available: false, enabled: false, pages: [] })
  })

  it("forgets all of it, by whatever address it was kept", async () => {
    setupUrlChangeListener()
    await storage.setItem(ADAPTED_SITES_KEY, [SHAPE, `${window.location.host}/viewer?id`])
    const controller = await load()
    await vi.advanceTimersByTimeAsync(3000)
    controller.undoAdaptationFromPopup()
    window.history.pushState(null, "", "/viewer?id=7")
    await vi.advanceTimersByTimeAsync(3000)
    expect(controller.getSnapshot().available).toBe(false)
  })

  it("keeps it again where the chapter was translated before the reader forgot it", async () => {
    chapter("1.jpg")
    const controller = await adapt()
    answer(TRANSLATED)
    controller.undoAdaptationFromPopup()
    await controller.setEnabledFromPopup(true)
    question()!.actionProps!.onClick()
    look()
    await vi.advanceTimersByTimeAsync(600)
    expect(sent()).toHaveLength(1)
    expect(messages("keepAdaptedMangaSite")).toEqual([{ shapes: [SHAPE] }, { shapes: [SHAPE] }])
  })
})

describe("on a site that was kept", () => {
  beforeEach(async () => {
    await storage.setItem(ADAPTED_SITES_KEY, [SHAPE])
  })

  it("has the button at once on another chapter, and is only on by itself in the same tab", async () => {
    window.history.replaceState(null, "", "/read/another-title/3")
    const controller = await load()
    await vi.advanceTimersByTimeAsync(3000)
    look()
    await vi.advanceTimersByTimeAsync(3000)
    expect(controller.getSnapshot()).toMatchObject({ available: true, enabled: false })
    expect(sent()).toEqual([])

    controller.dispose()
    tabMemory = { ...EMPTY_MANGA_TAB_MEMORY, on: window.location.hostname }
    const next = await load()
    await vi.advanceTimersByTimeAsync(3000)
    look()
    await vi.advanceTimersByTimeAsync(1000)
    expect(next.getSnapshot().enabled).toBe(true)
    expect(sentNames()[0]).toBe("1.jpg")
    expect(question()).toBeUndefined()
  })

  it("goes on as the reader turns the pages, which the address says", async () => {
    setupUrlChangeListener()
    tabMemory = { ...EMPTY_MANGA_TAB_MEMORY, on: window.location.hostname }
    const controller = await load()
    await vi.advanceTimersByTimeAsync(3000)
    for (const address of ["/read/some-title/12/2", "/read/some-title/12?page=3"]) {
      window.history.pushState(null, "", address)
      look()
      await vi.advanceTimersByTimeAsync(1000)
      expect(controller.getSnapshot()).toMatchObject({ available: true, enabled: true })
      expect(controller.getSnapshot().pages).not.toEqual([])
    }
  })

  it("isn't asked about again where the reader clicks before its pages have settled", async () => {
    const readyState = vi.spyOn(document, "readyState", "get").mockReturnValue("interactive")
    const controller = await load()
    await expect(controller.setEnabledFromPopup(true)).resolves.toMatchObject({ enabled: true })
    look()
    await vi.advanceTimersByTimeAsync(15_000)
    expect([...toasts.keys()]).toEqual([])
    expect(sent()).toEqual([])
    readyState.mockReturnValue("complete")
    await vi.advanceTimersByTimeAsync(2000)
    look()
    await vi.advanceTimersByTimeAsync(1000)
    expect(sentNames()[0]).toBe("1.jpg")
  })

  it("does nothing on the site's other pages", async () => {
    tabMemory = { ...EMPTY_MANGA_TAB_MEMORY, on: window.location.hostname }
    window.history.replaceState(null, "", "/manga/some-title")
    const controller = await load()
    await vi.advanceTimersByTimeAsync(5000)
    expect(controller.getSnapshot().available).toBe(false)
    expect(sent()).toEqual([])
  })

  // demonicscans.org, nyraxmanga.com: the advert above the chapter is there seconds before it.
  it("doesn't take the advert that comes before the chapter for it", async () => {
    tabMemory = { ...EMPTY_MANGA_TAB_MEMORY, on: window.location.hostname }
    const readyState = vi.spyOn(document, "readyState", "get").mockReturnValue("interactive")
    const advert = document.createElement("section")
    advert.append(picture("advert.jpg", "600x600"))
    document.body.replaceChildren(advert)
    const controller = await load()
    await vi.advanceTimersByTimeAsync(4000)
    look()
    await vi.advanceTimersByTimeAsync(1000)
    expect(controller.getSnapshot().available).toBe(false)

    const reader = document.createElement("div")
    reader.append(picture("1.jpg"), picture("2.jpg"))
    advert.after(reader)
    readyState.mockReturnValue("complete")
    await vi.advanceTimersByTimeAsync(3000)
    look("1.jpg")
    await vi.advanceTimersByTimeAsync(1000)
    expect(controller.getSnapshot().enabled).toBe(true)
    expect(sentNames()).toEqual(["1.jpg", "2.jpg"])
  })

  it("doesn't take one either that is there just before it on a page that has loaded", async () => {
    tabMemory = { ...EMPTY_MANGA_TAB_MEMORY, on: window.location.hostname }
    const advert = document.createElement("section")
    advert.append(picture("advert.jpg", "600x600"))
    document.body.replaceChildren(advert)
    const controller = await load()
    await vi.advanceTimersByTimeAsync(600)
    look()
    expect(controller.getSnapshot().available).toBe(false)
    const reader = document.createElement("div")
    reader.append(picture("1.jpg"), picture("2.jpg"))
    advert.after(reader)
    await vi.advanceTimersByTimeAsync(3000)
    look("1.jpg")
    await vi.advanceTimersByTimeAsync(1000)
    expect(sentNames()).toEqual(["1.jpg", "2.jpg"])
  })

  it("shows no introduction, whose event would name the site", async () => {
    const controller = await load()
    controller.setButtonMounted(true)
    await vi.advanceTimersByTimeAsync(10_000)
    expect(controller.getSnapshot().available).toBe(true)
    expect(messages("claimSiteIntro")).toEqual([])
  })

  it("shows none either on a chapter that a single-page app has opened, before its pages are there", async () => {
    setupUrlChangeListener()
    const controller = await load()
    await vi.advanceTimersByTimeAsync(3000)
    document.body.append(document.createElement("p"))
    await vi.advanceTimersByTimeAsync(500)
    window.history.pushState(null, "", "/title/some-title")
    document.body.replaceChildren()
    controller.setButtonMounted(true)
    await vi.advanceTimersByTimeAsync(1000)
    window.history.pushState(null, "", "/read/some-title/13")
    chapter("1.jpg", "2.jpg")
    await vi.advanceTimersByTimeAsync(1400)
    // The site adds something, and the pages are found to have settled.
    document.body.append(document.createElement("p"))
    await vi.advanceTimersByTimeAsync(10_000)
    expect(controller.getSnapshot().available).toBe(true)
    expect(messages("claimSiteIntro")).toEqual([])
  })
})

describe("in the other tabs that are open", () => {
  it("has the button once a site is kept in one of them, and no more once it is forgotten", async () => {
    const controller = await load()
    await storage.setItem(ADAPTED_SITES_KEY, [SHAPE])
    await vi.advanceTimersByTimeAsync(3000)
    expect(controller.getSnapshot().available).toBe(true)
    await storage.setItem(ADAPTED_SITES_KEY, [])
    await vi.advanceTimersByTimeAsync(0)
    expect(controller.getSnapshot().available).toBe(false)
  })

  it("has it no more either where a rule names the site, and finds nothing", async () => {
    siteMock.mockReturnValue(BROKEN_RULE)
    await storage.setItem(ADAPTED_SITES_KEY, [SHAPE])
    const controller = await load()
    await vi.advanceTimersByTimeAsync(3000)
    expect(controller.getSnapshot().available).toBe(true)
    await storage.setItem(ADAPTED_SITES_KEY, [])
    await vi.advanceTimersByTimeAsync(0)
    expect(controller.getSnapshot()).toMatchObject({ available: false, pages: [] })
  })

  it("learns of it as the browser brings a page back, which heard nothing meanwhile", async () => {
    const controller = await load()
    fakeBrowser.storage.local.onChanged.removeAllListeners()
    fakeBrowser.storage.onChanged.removeAllListeners()
    await storage.setItem(ADAPTED_SITES_KEY, [SHAPE])
    await vi.advanceTimersByTimeAsync(3000)
    expect(controller.getSnapshot().available).toBe(false)
    window.dispatchEvent(new PageTransitionEvent("pageshow", { persisted: true }))
    await vi.advanceTimersByTimeAsync(3000)
    expect(controller.getSnapshot().available).toBe(true)
  })

  it("leaves a tab its own yes till a page is translated", async () => {
    const controller = await adapt()
    await storage.setItem(ADAPTED_SITES_KEY, ["other.example/*"])
    await vi.advanceTimersByTimeAsync(0)
    expect(controller.getSnapshot()).toMatchObject({ available: true, enabled: true })
  })
})

describe("a no, where another tab of the site says yes", () => {
  const no = () => question()!.data!.secondaryActions[0]!.onClick()
  const otherTabSaysYes = async () => {
    await storage.setItem(ADAPTED_SITES_KEY, [SHAPE])
    await vi.advanceTimersByTimeAsync(0)
  }
  const readOn = async () => {
    for (let i = 0; i < 4; i++) {
      look()
      await vi.advanceTimersByTimeAsync(3000)
    }
  }
  const show = (visibilityState: DocumentVisibilityState) => {
    vi.spyOn(document, "visibilityState", "get").mockReturnValue(visibilityState)
    document.dispatchEvent(new Event("visibilitychange"))
  }

  describe.each([
    [
      "on a site of the reader's list",
      () => (config = settings({ autoTranslatePatterns: [window.location.hostname] })),
    ],
    [
      "where manga translation is on in the tab",
      () => (tabMemory = { ...EMPTY_MANGA_TAB_MEMORY, on: window.location.hostname }),
    ],
  ])("%s", (_, setUp) => {
    beforeEach(() => {
      setUp()
      setupUrlChangeListener()
    })

    /**
     * The reader is asked for a while, says no, and another tab says yes, before that or after.
     * They are at that tab meanwhile, and come back.
     */
    async function sayNo(order: string) {
      const controller = await ask()
      await readOn()
      if (order === "before") await otherTabSaysYes()
      no()
      await readOn()
      show("hidden")
      if (order === "after") await otherTabSaysYes()
      await readOn()
      expect(sent()).toEqual([])
      show("visible")
      await readOn()
      return controller
    }

    it.each(["before", "after"])("sends nothing, with the yes %s the no", async (order) => {
      const controller = await sayNo(order)
      expect(sent()).toEqual([])
      expect(controller.getSnapshot()).toMatchObject({ available: false, pages: [] })
      expect(question()).toBeUndefined()
    })

    it.each(["before", "after"])(
      "asks again at the reader's click, with the yes %s the no",
      async (order) => {
        const controller = await sayNo(order)
        await controller.setEnabledFromPopup(true)
        await readOn()
        expect(question()!.title).toBe("manga.adapt.question")
        expect(sent()).toEqual([])
        question()!.actionProps!.onClick()
        await readOn()
        expect(sentNames()).toEqual(["1.jpg", "2.jpg", "3.jpg", "4.jpg", "5.jpg"])
        // The site adds something, and the pages are looked for anew.
        document.body.append(document.createElement("p"))
        await readOn()
        expect(controller.getSnapshot()).toMatchObject({ available: true, enabled: true })
      },
    )

    it.each(["before", "after"])(
      "starts by itself on the next chapter, with the yes %s the no",
      async (order) => {
        await sayNo(order)
        window.history.pushState(null, "", "/read/some-title/13")
        chapter("131.jpg", "132.jpg")
        await readOn()
        expect(sentNames()).toEqual(["131.jpg", "132.jpg"])

        const before = sent().length
        window.history.back()
        await vi.advanceTimersByTimeAsync(100)
        chapter("1.jpg", "2.jpg")
        await readOn()
        expect(window.location.pathname).toBe(CHAPTER)
        expect(sent()).toHaveLength(before)
      },
    )

    it.each(["/read/some-title/12?page=2", "/read/some-title/12/2", "/read/some-title/12#3"])(
      "sends nothing either once the reader has turned the page, to %s",
      async (address) => {
        await sayNo("neither")
        window.history.pushState(null, "", address)
        await otherTabSaysYes()
        await readOn()
        expect(sent()).toEqual([])
      },
    )
  })

  it("starts the next chapter of a listed site only as the reader looks at it", async () => {
    config = settings({ autoTranslatePatterns: [window.location.hostname] })
    setupUrlChangeListener()
    await ask()
    await readOn()
    no()
    show("hidden")
    await otherTabSaysYes()
    window.history.pushState(null, "", "/read/some-title/13")
    chapter("131.jpg", "132.jpg")
    await readOn()
    expect(sent()).toEqual([])
    show("visible")
    await readOn()
    expect(sentNames()).toEqual(["131.jpg", "132.jpg"])
  })

  it("holds at the address that a single-page app went on to unheard", async () => {
    tabMemory = { ...EMPTY_MANGA_TAB_MEMORY, on: window.location.hostname }
    window.history.replaceState(null, "", "/viewer?id=7")
    await ask()
    window.history.pushState(null, "", "/viewer?id=8")
    no()
    await storage.setItem(ADAPTED_SITES_KEY, [`${window.location.host}/viewer?id`])
    await readOn()
    expect(sent()).toEqual([])
  })

  it("sends nothing where it was on already as a single-page app came to the address", async () => {
    setupUrlChangeListener()
    const controller = await adapt()
    const before = sent().length
    window.history.pushState(null, "", "/viewer?id=7")
    chapter("71.jpg", "72.jpg")
    await controller.setEnabledFromPopup(true)
    await readOn()
    no()
    await storage.setItem(ADAPTED_SITES_KEY, [`${window.location.host}/viewer?id`])
    await readOn()
    expect(sent()).toHaveLength(before)

    // Only the parameters change, which no event tells of.
    window.history.pushState(null, "", "/viewer?id=8")
    chapter("81.jpg", "82.jpg")
    await readOn()
    expect(sentNames().slice(before)).toEqual(["81.jpg", "82.jpg"])
  })
})

describe("once it is on", () => {
  it("takes more pictures like the pages, and none of another kind", async () => {
    await adapt()
    const reader = document.querySelector("div")!
    // The site's own, larger than all of the pages: by itself it would be picked instead.
    const poster = document.createElement("section")
    poster.append(picture("poster.jpg", "1200x9000"), picture("poster-2.jpg", "1200x9000"))
    reader.append(picture("8.jpg"))
    reader.after(poster)
    await vi.advanceTimersByTimeAsync(1000)
    look("7.jpg", "8.jpg", "poster.jpg")
    await vi.advanceTimersByTimeAsync(1000)
    expect(sentNames()).toContain("8.jpg")
    expect(sentNames().some((name) => name.startsWith("poster"))).toBe(false)
  })

  it("has the next ones fetched that the site's own script is still to put in", async () => {
    const reader = chapter("1.jpg", "2.jpg", "3.jpg", "4.jpg")
    for (const [index, image] of [...reader.children].entries()) {
      image.setAttribute("data-src", image.getAttribute("src")!)
      if (index >= 2) image.removeAttribute("src")
    }
    await adapt()
    expect(sentNames()).toEqual(["1.jpg", "2.jpg"])
    toPage({ type: "working", id: sent()[0]!.id })
    await vi.advanceTimersByTimeAsync(0)
    const fetched = messages("fetchMangaImageBytes").map((data) => (data as { url: string }).url)
    expect(fetched).toEqual(["3.jpg", "4.jpg"].map((name) => `${window.location.origin}/p/${name}`))
  })
})

describe("a reader that draws a canvas over each picture, and hides that", () => {
  it("has each page sent once", async () => {
    await storage.setItem(ADAPTED_SITES_KEY, [SHAPE])
    tabMemory = { ...EMPTY_MANGA_TAB_MEMORY, on: window.location.hostname }
    chapter("1.jpg", "2.jpg")
    await load()
    await vi.advanceTimersByTimeAsync(3000)
    for (const image of document.querySelectorAll("img")) {
      const box = document.createElement("div")
      image.replaceWith(box)
      box.append(image, canvas("data-over"))
      image.style.opacity = "0"
    }
    await vi.advanceTimersByTimeAsync(1000)
    const [first] = document.querySelectorAll("canvas")
    const rect = { width: 800, height: 800 }
    seen?.(
      [{ target: first, isIntersecting: true, intersectionRect: rect }] as never,
      {} as IntersectionObserver,
    )
    captureMock.mockResolvedValue({ kind: "missed" })
    await vi.advanceTimersByTimeAsync(1000)
    expect(captureMock.mock.calls.map(([element]) => element.localName)).toEqual([
      "canvas",
      "canvas",
    ])
  })
})

// The site has the next pages loaded, which only the browser's list of what it has loaded tells of.
describe("a reader that shows one page at a time", () => {
  beforeEach(() => {
    const address = (name: string) => new URL(`/p/${name}`, window.location.href).href
    const entries = ["1.jpg", "2.jpg", "3.jpg"].map((name) => ({
      name: address(name),
      initiatorType: "img",
    }))
    vi.stubGlobal(
      "PerformanceObserver",
      class {
        constructor(private readonly tell: (list: object) => void) {}
        observe() {
          this.tell({ getEntries: () => entries })
        }
        disconnect() {}
      },
    )
    // Those out of the document have no box here.
    const natural = (axis: 0 | 1) =>
      function (this: HTMLImageElement) {
        return this.isConnected ? boxOf(this)[axis] : [800, 1200][axis]!
      }
    vi.spyOn(HTMLImageElement.prototype, "naturalWidth", "get").mockImplementation(natural(0))
    vi.spyOn(HTMLImageElement.prototype, "naturalHeight", "get").mockImplementation(natural(1))
    chapter("1.jpg")
  })

  const readOn = async () => {
    look()
    await vi.advanceTimersByTimeAsync(6000)
  }

  it("has the next pages sent once the reader says yes, and not before", async () => {
    tabMemory = { ...EMPTY_MANGA_TAB_MEMORY, on: window.location.hostname }
    await ask()
    await readOn()
    expect(captureMock).not.toHaveBeenCalled()
    question()!.actionProps!.onClick()
    await readOn()
    expect(sentNames()).toEqual(["1.jpg", "2.jpg", "3.jpg"])
  })

  // Its first pages may be a cover and a title, and each page a load of its own.
  it("keeps the site once a page ahead of the reader is translated", async () => {
    await adapt()
    await readOn()
    answer(TEXTLESS)
    expect(messages("keepAdaptedMangaSite")).toEqual([])
    toPage({ type: "result", id: sent()[1]!.id, result: TRANSLATED })
    expect(messages("keepAdaptedMangaSite")).toEqual([{ shapes: [SHAPE] }])
  })

  it.each([
    ["no rule names the site", null],
    ["a rule names it, and finds nothing", BROKEN_RULE],
  ])("ends the pages ahead as the reader takes it back, where %s", async (_, rule) => {
    siteMock.mockReturnValue(rule)
    const controller = await adapt()
    await readOn()
    const ids = sent().map(({ id }) => id)
    for (const id of ids) toPage({ type: "working", id })
    controller.undoAdaptationFromPopup()
    await vi.advanceTimersByTimeAsync(2000)
    const ended = posted.flatMap((message) =>
      message.type === "cancel" && message.force ? message.id : [],
    )
    expect(ids).toHaveLength(3)
    expect(ended.toSorted()).toEqual(ids.toSorted())
  })

  it("shows no translation it has of a page while the reader is asked", async () => {
    setupUrlChangeListener()
    const controller = await adapt()
    answer(TRANSLATED)
    window.history.pushState(null, "", "/viewer?id=7")
    document.body.replaceChildren()
    await vi.advanceTimersByTimeAsync(6000)
    chapter("1.jpg")
    await controller.setEnabledFromPopup(true)
    await readOn()
    expect(question()!.title).toBe("manga.adapt.question")
    expect(controller.getSnapshot().pages).toEqual([])
    question()!.actionProps!.onClick()
    await readOn()
    expect(controller.getSnapshot().pages.map((page) => page.status)).toEqual(["done"])
  })
})

describe("on a site of the reader's list, whose manga starts by itself", () => {
  beforeEach(() => {
    config = settings({ autoTranslatePatterns: [window.location.hostname] })
  })

  const readOn = async () => {
    look()
    await vi.advanceTimersByTimeAsync(20_000)
  }

  it("does nothing by itself, and sends nothing until the reader says yes", async () => {
    const controller = await load()
    await readOn()
    expect(controller.getSnapshot().available).toBe(false)
    expect(question()).toBeUndefined()

    const listed = { available: true, enabled: false, startsByItself: true }
    await expect(controller.tabState()).resolves.toMatchObject(listed)
    await controller.setEnabledFromPopup(true)
    await readOn()
    expect(question()!.title).toBe("manga.adapt.question")
    expect(sent()).toEqual([])
    question()!.actionProps!.onClick()
    await readOn()
    expect(sentNames()).toEqual(["1.jpg", "2.jpg", "3.jpg", "4.jpg", "5.jpg"])
  })

  it("starts by itself on a chapter once the site is kept", async () => {
    await storage.setItem(ADAPTED_SITES_KEY, [SHAPE])
    const controller = await load()
    await vi.advanceTimersByTimeAsync(3000)
    await readOn()
    expect(controller.getSnapshot().enabled).toBe(true)
    expect(sentNames()).toEqual(["1.jpg", "2.jpg", "3.jpg", "4.jpg", "5.jpg"])
  })
})

describe("with manga translation switched off", () => {
  const off = settings({ enabled: false })

  it("offers nothing, and has no button on a site that was kept", async () => {
    config = off
    const controller = await load()
    await expect(controller.tabState()).resolves.toMatchObject({ available: false })
    await storage.setItem(ADAPTED_SITES_KEY, [SHAPE])
    await vi.advanceTimersByTimeAsync(3000)
    expect(controller.getSnapshot().available).toBe(false)
  })

  it("asks no more once that comes while it asks", async () => {
    const controller = await ask()
    controller.setConfig(off)
    expect(question()).toBeUndefined()
    expect(framed.size).toBe(0)
    expect(reported()).toEqual([])
  })
})

describe("where a rule finds nothing any more", () => {
  beforeEach(() => {
    siteMock.mockReturnValue(BROKEN_RULE)
  })

  it("asks as on a site without one, and says which rule it was", async () => {
    await adapt()
    answer(TRANSLATED)
    expect(messages("reportMangaAdaptation")).toEqual([
      { result: "started", ruleId: "manga-old-reader" },
      { result: "translated", ruleId: "manga-old-reader" },
    ])
    expect(messages("keepAdaptedMangaSite")).toEqual([{ shapes: [SHAPE] }])
  })

  // The site was kept before it had such a rule.
  it.each(["canvas", "strips"])(
    "picks nothing while a reader of %s has drawn none",
    async (kind) => {
      await storage.setItem(ADAPTED_SITES_KEY, [SHAPE])
      siteMock.mockReturnValue({ ...BROKEN_RULE, [kind]: true })
      const controller = await load()
      await vi.advanceTimersByTimeAsync(5000)
      expect(controller.getSnapshot().available).toBe(false)
    },
  )

  it.each([
    [
      "a no",
      (controller: Controller) => controller && question()!.data!.secondaryActions[0]!.onClick(),
    ],
    ["an undo", (controller: Controller) => controller.undoAdaptationFromPopup()],
  ])("has no button left after %s", async (what, act) => {
    const controller = what === "a no" ? await ask() : await adapt()
    act(controller)
    expect(controller.getSnapshot()).toMatchObject({ available: false, pages: [] })
  })

  it("goes by the rule again once that finds the pages", async () => {
    await storage.setItem(ADAPTED_SITES_KEY, [SHAPE])
    chapter("1.jpg", "2.jpg").className = "old-reader"
    document.body.append(picture("poster.jpg", "1200x9000"))
    const controller = await load()
    await vi.advanceTimersByTimeAsync(0)
    expect(controller.getSnapshot().available).toBe(true)
    await expect(controller.tabState()).resolves.toMatchObject({ adapted: false })
    await controller.setEnabledFromPopup(true)
    look("1.jpg")
    await vi.advanceTimersByTimeAsync(1000)
    expect(question()).toBeUndefined()
    expect(sentNames()).toEqual(["1.jpg", "2.jpg"])
  })
})

describe("where a rule finds the pages", () => {
  beforeEach(() => {
    siteMock.mockReturnValue(BROKEN_RULE)
  })

  it("turns it on where the reader clicks before the server let the page know", async () => {
    chapter("1.jpg", "2.jpg").className = "old-reader"
    let answerAccess: (allowed: boolean) => void = () => {}
    const send = sendMessageMock.getMockImplementation()!
    sendMessageMock.mockImplementation(async (type, data) =>
      type === "getMangaAccess"
        ? new Promise((resolve) => (answerAccess = resolve))
        : send(type, data),
    )
    const controller = await load()
    const click = controller.setEnabledFromPopup(true)
    answerAccess(true)
    await expect(click).resolves.toMatchObject({ enabled: true, adapted: false })
    expect(question()).toBeUndefined()
  })

  it("turns it on where they come while the reader is asked", async () => {
    const controller = await ask()
    expect(question()!.title).toBe("manga.adapt.question")
    chapter("1.jpg", "2.jpg").className = "old-reader"
    await vi.advanceTimersByTimeAsync(1000)
    look()
    await vi.advanceTimersByTimeAsync(1000)
    expect(question()).toBeUndefined()
    expect(controller.getSnapshot()).toMatchObject({ available: true, enabled: true })
    expect(sentNames()).toEqual(["1.jpg", "2.jpg"])
    expect(reported()).toEqual([])
  })
})
