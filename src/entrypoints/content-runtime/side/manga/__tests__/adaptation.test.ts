// @vitest-environment jsdom
import type { MangaUsage } from "@read-frog/api-contract"
import type { MangaPageResult, MangaPortRequest, MangaPortResponse } from "@/utils/manga/protocol"
import type { MangaSite } from "@/utils/manga/site"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { fakeBrowser } from "wxt/testing/fake-browser"
import { storage } from "#imports"
import { DEFAULT_CONFIG } from "@/utils/constants/config"
import { ADAPTED_SITES_KEY } from "@/utils/manga/adapted-sites"
import { MANGA_ACCESS_KEY } from "@/utils/manga/last-access"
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
vi.mock("../capture", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../capture")>()),
  isLoaded: (element: Element) => !element.hasAttribute("data-loading"),
  lookAtPage: (element: Element) =>
    element.hasAttribute("data-loading")
      ? null
      : { key: element instanceof HTMLCanvasElement ? null : element.getAttribute("src") },
  captureMangaPage: captureMock,
}))
vi.mock("../overlay", () => ({
  MangaPageOverlay: class {
    readonly barSlot = document.createElement("div")
    hasResult = false
    isPeeking = false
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
    setPeeking() {}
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

const TEXTLESS: MangaPageResult = { width: 800, height: 1200, patches: [], blocks: [] }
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

/** The background's answer to the page that was sent first and has none yet. */
function answer(result: MangaPageResult) {
  toPage({ type: "result", id: sent()[0]!.id, result })
}

// ------------------------------------------------------------------ the background

let allowed = true
let tabSite: string | null = null

const messages = (type: string) =>
  sendMessageMock.mock.calls.filter(([name]) => name === type).map(([, data]) => data)
const reported = () =>
  messages("reportMangaAdaptation").map((data) => (data as { result: string }).result)
const question = () => toasts.get("manga-adapt") as Question | undefined

const controllers: { dispose: () => void }[] = []

async function load() {
  const { MangaController } = await import("../controller")
  const controller = new MangaController()
  controllers.push(controller)
  controller.setConfig(DEFAULT_CONFIG)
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
  allowed = true
  tabSite = null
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
    if (type === "getMangaTabSite") return tabSite
    if (type === "fetchMangaUsage") return { kind: "ok", usage: USAGE }
    return undefined
  })
  await storage.setItem(MANGA_ACCESS_KEY, { allowed: true })
  vi.stubGlobal("IntersectionObserver", FakeIntersectionObserver)
  vi.stubGlobal("ResizeObserver", FakeObserver)
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (
    this: HTMLElement,
  ) {
    const shown = [...document.querySelectorAll("[data-box]")]
    const before = shown.slice(0, Math.max(0, shown.indexOf(this)))
    const top = before.reduce((sum, element) => sum + boxOf(element)[1], 0)
    return new DOMRect(0, top, ...boxOf(this))
  })
  const whenLoaded = (axis: 0 | 1) =>
    function (this: HTMLImageElement) {
      return this.hasAttribute("data-loading") ? 0 : boxOf(this)[axis]
    }
  vi.spyOn(HTMLImageElement.prototype, "naturalWidth", "get").mockImplementation(whenLoaded(0))
  vi.spyOn(HTMLImageElement.prototype, "naturalHeight", "get").mockImplementation(whenLoaded(1))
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
      adapted: false,
    })
    await vi.advanceTimersByTimeAsync(10_000)
    expect(controller.getSnapshot().available).toBe(false)
    expect(sendMessageMock).not.toHaveBeenCalled()
    expect(framed.size).toBe(0)
  })

  it("asks the server for the next time where it never said whether the account may", async () => {
    await storage.removeItem(MANGA_ACCESS_KEY)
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
    expect(sent()).toEqual([])
    expect(messages("fetchMangaUsage")).toEqual([])
    expect(messages("keepAdaptedMangaSite")).toEqual([])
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

  it("isn't asked where the server doesn't let the account in any more", async () => {
    allowed = false
    await ask()
    expect(question()).toBeUndefined()
    expect(framed.size).toBe(0)
  })

  it("tells the reader where the pages can't be read, and frames nothing", async () => {
    const reader = document.createElement("div")
    for (let index = 0; index < 3; index++) {
      const canvas = document.createElement("canvas")
      canvas.width = 800
      canvas.height = 1200
      canvas.setAttribute("data-box", "800x1200")
      reader.append(canvas)
    }
    document.body.replaceChildren(reader)
    await ask()
    expect(question()!.title).toBe("manga.adapt.unreadable.title")
    expect(framed.size).toBe(0)
    expect(reported()).toEqual(["unreadable"])
    question()!.actionProps!.onClick()
    // The site isn't in the link: the reader says which one it is, if they like.
    expect(messages("openPage")).toEqual([
      { url: expect.not.stringContaining(window.location.host), active: true },
    ])
  })
})

describe("keeping a site", () => {
  it("keeps it once a page is translated", async () => {
    await adapt()
    expect(messages("keepAdaptedMangaSite")).toEqual([])
    answer(TRANSLATED)
    expect(messages("keepAdaptedMangaSite")).toEqual([{ shape: SHAPE, adapted: true }])
    expect(messages("reportMangaAdaptation")).toEqual([
      { result: "started", ruleId: null },
      { result: "translated", ruleId: null },
    ])
  })

  it("doesn't for a page without text", async () => {
    await adapt()
    answer(TEXTLESS)
    expect(messages("keepAdaptedMangaSite")).toEqual([])
  })

  it("forgets it where the site keeps its pictures from us", async () => {
    await storage.setItem(ADAPTED_SITES_KEY, [SHAPE])
    captureMock.mockResolvedValue({ kind: "unreadable", reason: "refused", status: 403 })
    const controller = await adapt()
    await vi.advanceTimersByTimeAsync(100)
    expect(toasts.has("manga-blocked")).toBe(true)
    expect(messages("keepAdaptedMangaSite")).toEqual([{ shape: SHAPE, adapted: false }])
    // Its report says which site it was.
    expect(messages("reportMangaBlocked")).toEqual([])
    expect(controller.getSnapshot().available).toBe(false)
  })

  it("forgets it at the reader's word, and the page is as it was", async () => {
    const controller = await adapt()
    answer(TRANSLATED)
    await expect(controller.tabState()).resolves.toMatchObject({ adapted: true })
    controller.undoAdaptationFromPopup()
    expect(messages("keepAdaptedMangaSite").at(-1)).toEqual({ shape: SHAPE, adapted: false })
    expect(controller.getSnapshot()).toMatchObject({ available: false, enabled: false, pages: [] })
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
    tabSite = window.location.hostname
    const next = await load()
    await vi.advanceTimersByTimeAsync(3000)
    look()
    await vi.advanceTimersByTimeAsync(1000)
    expect(next.getSnapshot().enabled).toBe(true)
    expect(sentNames()[0]).toBe("1.jpg")
    expect(question()).toBeUndefined()
  })

  it("does nothing on the site's other pages", async () => {
    tabSite = window.location.hostname
    window.history.replaceState(null, "", "/manga/some-title")
    const controller = await load()
    await vi.advanceTimersByTimeAsync(5000)
    expect(controller.getSnapshot().available).toBe(false)
    expect(sent()).toEqual([])
  })

  // demonicscans.org, nyraxmanga.com: the advert above the chapter is there seconds before it.
  it("doesn't take the advert that comes before the chapter for it", async () => {
    tabSite = window.location.hostname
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

  it("shows no introduction, whose event would name the site", async () => {
    const controller = await load()
    controller.setButtonMounted(true)
    await vi.advanceTimersByTimeAsync(10_000)
    expect(controller.getSnapshot().available).toBe(true)
    expect(messages("claimSiteIntro")).toEqual([])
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
    expect(messages("keepAdaptedMangaSite")).toEqual([{ shape: SHAPE, adapted: true }])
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
