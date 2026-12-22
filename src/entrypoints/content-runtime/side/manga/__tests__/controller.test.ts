// @vitest-environment jsdom
import type { Config } from "@/types/config/config"
import type { MangaUsage } from "@/utils/manga/contract"
import type { MangaPortRequest, MangaPortResponse } from "@/utils/manga/protocol"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { fakeBrowser } from "wxt/testing/fake-browser"
import { DEFAULT_CONFIG } from "@/utils/constants/config"
import { setupUrlChangeListener } from "../../../host/listen"

const { sendMessageMock, toastAddMock, captureMock, readOnPageMock } = vi.hoisted(() => ({
  sendMessageMock: vi.fn<(type: string, data?: unknown) => Promise<unknown>>(),
  toastAddMock: vi.fn<(toast: { id?: string }) => void>(),
  captureMock: vi.fn<(element: HTMLImageElement) => Promise<unknown>>(),
  readOnPageMock: vi.fn<(element: HTMLImageElement) => Promise<unknown>>(),
}))

vi.mock("@/utils/message", () => ({ sendMessage: sendMessageMock }))

vi.mock("@/components/ui/base-ui/toast", () => ({
  toastManager: { add: toastAddMock, close: () => {} },
}))

// Every address is a reading page but a title page.
vi.mock("@/utils/manga/site", () => ({
  getMangaSite: (_config: unknown, url: string) =>
    new URL(url).pathname === "/title"
      ? null
      : { ruleIds: ["manga-test"], imageSelector: "img.page", canvas: false, ignoreSources: [] },
}))

vi.mock("../capture", () => ({
  imageAddress: (image: HTMLImageElement) => image.getAttribute("src"),
  captureMangaPage: captureMock,
  readOnPage: readOnPageMock,
}))

vi.mock("../overlay", () => ({
  MangaPageOverlay: class {
    readonly barSlot = document.createElement("div")
    hasResult = false
    isPeeking = false
    followsScroll = false
    screenRect = null
    align() {}
    setNear() {}
    setResult(prepared: unknown) {
      this.hasResult = prepared !== null
    }
    setPeeking(peeking: boolean) {
      this.isPeeking = peeking
    }
    destroy() {}
  },
}))

vi.mock("../render", () => ({
  prepareMangaPage: async () => ({ width: 1, height: 1, patches: [], texts: [], empty: false }),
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

const PAGE_RESULT = { width: 800, height: 1200, patches: [], blocks: [] }

const CONFIG: Config = {
  ...DEFAULT_CONFIG,
  betaExperience: { ...DEFAULT_CONFIG.betaExperience, manga: true },
  siteIntros: { ...DEFAULT_CONFIG.siteIntros, enabled: false },
}

// ------------------------------------------------------------------ the page and its observers

const PAGE_HEIGHT = 1200

let visibleCallback: IntersectionObserverCallback | null = null
let nearCallback: IntersectionObserverCallback | null = null

class FakeIntersectionObserver {
  constructor(callback: IntersectionObserverCallback, options?: IntersectionObserverInit) {
    if (options?.rootMargin) nearCallback = callback
    else visibleCallback = callback
  }
  observe() {}
  unobserve() {}
  disconnect() {}
}

class FakeResizeObserver {
  observe() {}
  unobserve() {}
  disconnect() {}
}

function pages() {
  return [...document.querySelectorAll<HTMLImageElement>("img.page")]
}

/** A chapter of `count` pages, one under the other. */
function chapter(count: number) {
  document.body.replaceChildren()
  for (let index = 1; index <= count; index++) {
    const image = document.createElement("img")
    image.className = "page"
    image.setAttribute("src", `https://manga.example/c1/${index}.jpg`)
    document.body.append(image)
  }
  vi.spyOn(HTMLImageElement.prototype, "getBoundingClientRect").mockImplementation(function (
    this: HTMLImageElement,
  ) {
    const index = pages().indexOf(this)
    const top = index * PAGE_HEIGHT - scrollTop
    return {
      x: 0,
      y: top,
      top,
      left: 0,
      right: 800,
      bottom: top + PAGE_HEIGHT,
      width: 800,
      height: PAGE_HEIGHT,
    } as DOMRect
  })
}

let scrollTop = 0

/** The reader scrolled to page `index` (1-based): it fills the screen. */
function scrollTo(index: number) {
  scrollTop = (index - 1) * PAGE_HEIGHT
  const entries = pages().map((target, position) => {
    const onScreen = position === index - 1
    return {
      target,
      isIntersecting: onScreen,
      intersectionRect: onScreen ? { width: 800, height: 800 } : { width: 0, height: 0 },
    } as unknown as IntersectionObserverEntry
  })
  visibleCallback?.(entries, {} as IntersectionObserver)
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

function translations() {
  return posted.filter(
    (message): message is Extract<MangaPortRequest, { type: "translate" }> =>
      message.type === "translate",
  )
}

function jobOf(pageIndex: number) {
  const url = `https://manga.example/c1/${pageIndex}.jpg`
  return translations()
    .filter((message) => message.source.kind === "url" && message.source.url === url)
    .at(-1)!.id
}

function answer(message: MangaPortResponse) {
  toPage!(message)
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

function statuses(controller: { getSnapshot: () => { pages: readonly { status: string }[] } }) {
  return controller.getSnapshot().pages.map((page) => page.status)
}

beforeEach(() => {
  vi.useFakeTimers()
  vi.resetModules()
  fakeBrowser.reset()
  scrollTop = 0
  posted = []
  toPage = null
  disconnectPort = null
  visibleCallback = null
  nearCallback = null
  vi.stubGlobal("IntersectionObserver", FakeIntersectionObserver)
  vi.stubGlobal("ResizeObserver", FakeResizeObserver)
  sendMessageMock.mockReset()
  sendMessageMock.mockImplementation(async (type: string) => {
    if (type === "getMangaAccess") return "allowed"
    if (type === "getMangaTabSite") return null
    if (type === "fetchMangaUsage") return { kind: "ok", usage: USAGE }
    return undefined
  })
  toastAddMock.mockReset()
  captureMock.mockReset()
  captureMock.mockImplementation(async (image: HTMLImageElement) => ({
    kind: "source",
    source: { kind: "url", url: image.getAttribute("src"), referrer: "https://manga.example/c1" },
    recipeVersion: null,
  }))
  readOnPageMock.mockReset()
  vi.spyOn(fakeBrowser.runtime, "connect").mockImplementation(() => {
    const onMessage: ((message: MangaPortResponse) => void)[] = []
    const onDisconnect: (() => void)[] = []
    toPage = (message) => {
      for (const listener of onMessage) listener(message)
    }
    disconnectPort = () => {
      for (const listener of onDisconnect) listener()
    }
    return {
      name: "manga",
      postMessage: (message: MangaPortRequest) => posted.push(message),
      onMessage: {
        addListener: (listener: (message: MangaPortResponse) => void) => onMessage.push(listener),
      },
      onDisconnect: { addListener: (listener: () => void) => onDisconnect.push(listener) },
      disconnect: () => {},
    } as never
  })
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
})

describe("following the reader", () => {
  it("translates the page on screen first, then the next three", async () => {
    const controller = await load()
    scrollTo(1)
    await controller.turnOn("button")
    await vi.advanceTimersByTimeAsync(0)

    expect(translations().map((message) => [message.source, message.priority])).toEqual([
      [expect.objectContaining({ url: "https://manga.example/c1/1.jpg" }), 0],
      [expect.objectContaining({ url: "https://manga.example/c1/2.jpg" }), 2],
      [expect.objectContaining({ url: "https://manga.example/c1/3.jpg" }), 3],
      [expect.objectContaining({ url: "https://manga.example/c1/4.jpg" }), 4],
    ])
    expect(
      translations().every((message) => message.targetLanguage === CONFIG.language.targetCode),
    ).toBe(true)
  })

  it("drops the pages it hadn't sent when the reader jumps ahead, and lets the sent ones finish", async () => {
    const controller = await load()
    scrollTo(1)
    await controller.turnOn("button")
    await vi.advanceTimersByTimeAsync(0)
    answer({ type: "working", id: jobOf(1) })
    answer({ type: "queued", id: jobOf(2), startsAt: Date.now() + 5_000 })

    scrollTo(7)
    await vi.advanceTimersByTimeAsync(500)

    const cancels = posted.filter((message) => message.type === "cancel")
    expect(cancels).toEqual([
      { type: "cancel", id: jobOf(2), force: false },
      { type: "cancel", id: jobOf(3), force: false },
      { type: "cancel", id: jobOf(4), force: false },
    ])
    expect(
      translations()
        .slice(4)
        .map((message) => message.priority),
    ).toEqual([0, 2, 3, 4])

    // The page it was working on still shows its translation.
    answer({ type: "result", id: jobOf(1), result: PAGE_RESULT })
    expect(statuses(controller)[0]).toBe("done")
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
    await vi.advanceTimersByTimeAsync(300)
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
  })

  it("sends a tab's pages again when the background restarted", async () => {
    const controller = await load()
    scrollTo(1)
    await controller.turnOn("button")
    await vi.advanceTimersByTimeAsync(0)
    answer({ type: "working", id: jobOf(1) })

    disconnectPort!()
    await vi.advanceTimersByTimeAsync(0)

    expect(translations()).toHaveLength(8)
    expect(statuses(controller)).toEqual(["working", "working", "working", "working"])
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
      ],
    )
    expect(statuses(controller)).toEqual([])
    expect(sendMessageMock).toHaveBeenCalledWith("setMangaTabSite", { site: null })

    const sent = translations().length
    await controller.turnOn("button")
    await vi.advanceTimersByTimeAsync(0)
    expect(statuses(controller)[0]).toBe("done")
    // Pages 2 to 4 again, not page 1.
    expect(translations()).toHaveLength(sent + 3)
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
    expect(translations()).toHaveLength(5)
    expect(statuses(controller)[0]).toBe("working")

    answer({ type: "failure", id: jobOf(1), failure: { kind: "failed" } })
    await vi.advanceTimersByTimeAsync(0)
    expect(translations()).toHaveLength(5)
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
    // Not remembered for the tab: the next chapter starts with it off, but the choice isn't lost.
    expect(sendMessageMock).not.toHaveBeenCalledWith("setMangaTabSite", { site: null })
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

  it("stops at the allowance: sends no more pages and tells the reader once", async () => {
    const controller = await load()
    scrollTo(1)
    await controller.turnOn("button")
    await vi.advanceTimersByTimeAsync(0)
    answer({ type: "working", id: jobOf(1) })
    answer({ type: "working", id: jobOf(2) })
    const data = {
      plan: "pro",
      limitPages: 500,
      remainingPages: 0,
      pages: 1,
      resetAt: USAGE.resetAt,
    } as const

    answer({ type: "failure", id: jobOf(1), failure: { kind: "quota", data } })
    expect(controller.getSnapshot().dialog).toEqual({
      kind: "quota",
      plan: "pro",
      limitPages: 500,
      resetAt: USAGE.resetAt,
    })
    // The pages not yet sent are dropped; the one the server is working on goes on.
    expect(posted.filter((message) => message.type === "cancel")).toEqual([
      { type: "cancel", id: jobOf(3), force: false },
      { type: "cancel", id: jobOf(4), force: false },
    ])

    controller.closeDialog()
    answer({ type: "failure", id: jobOf(2), failure: { kind: "quota", data } })
    expect(controller.getSnapshot().dialog).toBeNull()

    const sent = translations().length
    scrollTo(5)
    await vi.advanceTimersByTimeAsync(500)
    expect(translations()).toHaveLength(sent)

    // The button tells again.
    controller.onButtonClick()
    expect(controller.getSnapshot().dialog).toMatchObject({ kind: "quota", plan: "pro" })
    expect(controller.getSnapshot().enabled).toBe(true)
  })

  it("asks for a sign-in when the session ended, and turns off", async () => {
    const controller = await load()
    scrollTo(1)
    await controller.turnOn("button")
    await vi.advanceTimersByTimeAsync(0)

    answer({ type: "failure", id: jobOf(1), failure: { kind: "signedOut" } })

    expect(controller.getSnapshot().dialog).toEqual({ kind: "login" })
    expect(controller.getSnapshot().enabled).toBe(false)
  })

  // The background can't fetch some sites' pictures; the page may still read them.
  it("reads a picture on the page when the background couldn't, and gives up on a site that keeps it", async () => {
    const controller = await load()
    scrollTo(1)
    readOnPageMock.mockResolvedValueOnce({
      kind: "source",
      source: { kind: "bytes", base64: "AAAA" },
      recipeVersion: null,
    })
    readOnPageMock.mockResolvedValueOnce({ kind: "blocked" })
    await controller.turnOn("button")
    await vi.advanceTimersByTimeAsync(0)

    answer({ type: "failure", id: jobOf(1), failure: { kind: "unreadable", status: 403 } })
    await vi.advanceTimersByTimeAsync(0)
    expect(translations().at(-1)!.source).toEqual({ kind: "bytes", base64: "AAAA" })
    expect(controller.getSnapshot().enabled).toBe(true)

    answer({ type: "failure", id: jobOf(2), failure: { kind: "unreadable", status: 403 } })
    await vi.advanceTimersByTimeAsync(0)
    expect(controller.getSnapshot().enabled).toBe(false)
    expect(toastAddMock).toHaveBeenCalledWith(expect.objectContaining({ id: "manga-blocked" }))
    expect(sendMessageMock).toHaveBeenCalledWith("reportMangaBlocked", {
      ruleId: "manga-test",
      status: 403,
    })
  })
})

describe("turning on", () => {
  it("opens the sign-in dialog without turning on for a reader who isn't signed in", async () => {
    sendMessageMock.mockImplementation(async (type: string) => {
      if (type === "fetchMangaUsage") return { kind: "signedOut" }
      if (type === "getMangaAccess") return "signedOut"
      return null
    })
    const controller = await load()
    scrollTo(1)
    controller.onButtonClick()
    await vi.advanceTimersByTimeAsync(0)

    expect(controller.getSnapshot().dialog).toEqual({ kind: "login" })
    expect(controller.getSnapshot().enabled).toBe(false)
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
      if (type === "getMangaAccess") return "allowed"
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
    })
    expect(controller.getSnapshot().enabled).toBe(false)
    expect(translations()).toEqual([])
  })

  // On in a tab stays on for its next chapter, without a dialog if it can't.
  it("turns on by itself on the next chapter in the same tab, silently", async () => {
    sendMessageMock.mockImplementation(async (type: string) => {
      if (type === "getMangaTabSite") return window.location.hostname
      if (type === "getMangaAccess") return "allowed"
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
