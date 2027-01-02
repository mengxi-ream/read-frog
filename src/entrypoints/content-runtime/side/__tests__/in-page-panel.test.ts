// @vitest-environment jsdom
import type { ContentScriptContext } from "#imports"
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from "vitest"
import { fakeBrowser } from "wxt/testing/fake-browser"
import { storage } from "#imports"
import { CONFIG_STORAGE_KEY, DEFAULT_CONFIG } from "@/utils/constants/config"
import { PANEL_SELECTION_WINDOW_KEY } from "@/utils/content-runtime/parts"
import { IN_PAGE_PANEL_WIDTH_VAR, readInPagePanelLeft } from "@/utils/in-page-panel"
import { sendMessage } from "@/utils/message"
import { bindInPagePanel } from "../in-page-panel"

type Handler = (message: { data: any }) => unknown
const handlers = vi.hoisted(() => new Map<string, Handler>())

/** The panel page's frames as they're made, and the ports the shell talks to each through. */
const panelFrameParts = vi.hoisted(() => ({
  frames: [] as HTMLIFrameElement[],
  ports: [] as MessagePort[],
}))

vi.mock("../extension-frame", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../extension-frame")>()
  return {
    ...actual,
    createExtensionFrame: (options: Parameters<typeof actual.createExtensionFrame>[0]) => {
      const made = actual.createExtensionFrame(options)
      panelFrameParts.frames.push(made.frame)
      return made
    },
    // jsdom loads no extension page in the frame: the test is the panel.
    greetExtensionFrame: () => {
      const channel = new MessageChannel()
      panelFrameParts.ports.push(channel.port2)
      return channel.port1
    },
  }
})

vi.mock("@/utils/message", () => ({
  sendMessage: vi.fn<(...args: any[]) => any>(),
  onMessage: vi.fn<(...args: any[]) => any>((type: string, handler: Handler) => {
    handlers.set(type, handler)
    return () => handlers.delete(type)
  }),
}))

/** What the background has for the tab: the open panel's token, or null while it is closed. */
let tabToken: string | null = null

function context() {
  const invalidated: Array<() => void> = []
  const ctx = {
    onInvalidated: (callback: () => void) => invalidated.push(callback),
  } as unknown as ContentScriptContext
  return { ctx, invalidate: () => invalidated.forEach((callback) => callback()) }
}

const panelHost = () => document.querySelector("read-frog-side-panel")

async function settle() {
  await vi.waitFor(() => expect(sendMessage).toHaveBeenCalled())
  await new Promise((resolve) => setTimeout(resolve, 0))
}

/** The page's `pageshow`, as the browser fires it for a page back from the back/forward cache. */
function showFromCache() {
  const event = new Event("pageshow") as Event & { persisted: boolean }
  Object.defineProperty(event, "persisted", { value: true })
  window.dispatchEvent(event)
}

let cleanup: () => void = () => {}

beforeEach(() => {
  fakeBrowser.reset()
  tabToken = null
  handlers.clear()
  vi.mocked(sendMessage).mockReset()
  vi.mocked(sendMessage).mockImplementation(async (type: string) =>
    type === "getInPagePanelToReopen" ? tabToken : undefined,
  )
})

afterEach(() => {
  cleanup()
  vi.useRealTimers()
  for (const port of panelFrameParts.ports) port.close()
  panelFrameParts.frames.length = 0
  panelFrameParts.ports.length = 0
  document.querySelectorAll("read-frog-side-panel").forEach((host) => host.remove())
  document.documentElement.querySelectorAll(":scope > style").forEach((style) => style.remove())
  Reflect.deleteProperty(document, "prerendering")
})

function bind() {
  const { ctx, invalidate } = context()
  bindInPagePanel(ctx)
  cleanup = invalidate
}

describe("the side panel's shell in a page", () => {
  it("opens the tab's panel again on the tab's next page", async () => {
    tabToken = "the-token"
    bind()
    await settle()

    expect(panelHost()).not.toBeNull()
    expect(getComputedStyle(document.documentElement).paddingRight).toBe("400px")
  })

  it("follows the tab when the page comes back from the back/forward cache", async () => {
    bind()
    await settle()
    expect(panelHost()).toBeNull()

    // Opened on a later page of the tab, then Back.
    tabToken = "opened-later"
    showFromCache()
    await vi.waitFor(() => expect(panelHost()).not.toBeNull())

    // Closed on a later page of the tab, then Back: this page's panel comes back with it.
    tabToken = null
    showFromCache()
    await vi.waitFor(() => expect(panelHost()).toBeNull())
    expect(sendMessage).not.toHaveBeenCalledWith("inPagePanelClosed")
  })

  it("keeps a panel the user opened while the tab was being asked about", async () => {
    tabToken = null
    let answer: (token: string | null) => void = () => {}
    vi.mocked(sendMessage).mockImplementation(async (type: string) =>
      type === "getInPagePanelToReopen"
        ? await new Promise<string | null>((resolve) => (answer = resolve))
        : undefined,
    )
    bind()
    await vi.waitFor(() => expect(handlers.has("toggleInPagePanel")).toBe(true))

    expect(handlers.get("toggleInPagePanel")?.({ data: { token: "pressed" } })).toBe("opened")
    answer(null)
    await new Promise((resolve) => setTimeout(resolve, 0))

    expect(panelHost()).not.toBeNull()
  })

  it("asks about a page Chrome prerendered only once it is shown", async () => {
    tabToken = "the-token"
    Object.defineProperty(document, "prerendering", { value: true, configurable: true })
    bind()
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(sendMessage).not.toHaveBeenCalled()

    document.dispatchEvent(new Event("prerenderingchange"))
    await vi.waitFor(() => expect(panelHost()).not.toBeNull())
  })

  it("closes when simple mode turns the side panel off", async () => {
    tabToken = "the-token"
    bind()
    await settle()
    expect(panelHost()).not.toBeNull()

    await storage.setItem(`local:${CONFIG_STORAGE_KEY}`, {
      ...DEFAULT_CONFIG,
      sidePanel: { ...DEFAULT_CONFIG.sidePanel, enabled: false },
    })

    await vi.waitFor(() => expect(panelHost()).toBeNull())
    expect(sendMessage).toHaveBeenCalledWith("inPagePanelClosed")
  })

  it("takes the panel off when the browser's own panel serves the tab's window, as the background let it go", async () => {
    tabToken = "the-token"
    bind()
    await settle()
    expect(panelHost()).not.toBeNull()

    handlers.get("closeInPagePanel")?.({ data: undefined })

    expect(panelHost()).toBeNull()
    expect(getComputedStyle(document.documentElement).paddingRight).not.toBe("400px")
    expect(sendMessage).not.toHaveBeenCalledWith("inPagePanelClosed")
  })
})

describe("a panel that can't show in the page", () => {
  function sandboxPage() {
    Object.defineProperty(window, "origin", { configurable: true, value: "null" })
    onTestFinished(() => {
      delete (window as { origin?: unknown }).origin
    })
  }

  // The panel's frame is sandboxed with the page and never shows. The frog and the popup's tile then
  // say the side panel can't open here; the side panel's key does nothing.
  it("doesn't open on a page its server sandboxes, nor open again there, and says so", async () => {
    sandboxPage()
    tabToken = "the-token"
    bind()
    await settle()
    expect(panelHost()).toBeNull()

    expect(handlers.get("toggleInPagePanel")?.({ data: { token: "pressed" } })).toBe("unavailable")
    expect(handlers.get("showInPagePanel")?.({ data: { token: "pressed", pushes: [] } })).toBe(
      false,
    )
    expect(panelHost()).toBeNull()
    expect(sendMessage).not.toHaveBeenCalledWith("inPagePanelClosed")
  })

  async function openWithTimers() {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] })
    bind()
    await vi.waitFor(() => expect(handlers.has("toggleInPagePanel")).toBe(true))
    expect(handlers.get("toggleInPagePanel")?.({ data: { token: "pressed" } })).toBe("opened")
    panelFrameParts.frames[0]!.dispatchEvent(new Event("load"))
  }

  it("is taken off when it hasn't said it is ready in 5 seconds", async () => {
    await openWithTimers()
    vi.advanceTimersByTime(4999)
    expect(panelHost()).not.toBeNull()
    vi.advanceTimersByTime(1)

    expect(panelHost()).toBeNull()
    expect(sendMessage).toHaveBeenCalledWith("inPagePanelClosed")
  })

  it("stays once it has said it is ready", async () => {
    await openWithTimers()
    const panel = panelFrameParts.ports[0]!
    // Held until the panel is ready, then handed over: once it is, the shell has taken the ready.
    const handed = new Promise((resolve) => (panel.onmessage = resolve))
    handlers.get("pushToInPagePanel")?.({ data: { kind: "selection", text: "aplomb" } })
    panel.postMessage({ type: "ready" })
    await handed
    vi.advanceTimersByTime(10_000)

    expect(panelHost()).not.toBeNull()
    expect(sendMessage).not.toHaveBeenCalledWith("inPagePanelClosed")
  })
})

// The CSS our UI fixed to the window's right edge reads, and the side panel's own space.
describe("the panel's width on <html>", () => {
  it("is there while the panel is open, for our UI to keep clear of it", async () => {
    tabToken = "the-token"
    bind()
    await settle()

    expect(
      getComputedStyle(document.documentElement).getPropertyValue(IN_PAGE_PANEL_WIDTH_VAR),
    ).toBe("400px")
    expect(readInPagePanelLeft()).toBe(document.documentElement.clientWidth - 400)

    handlers.get("toggleInPagePanel")?.({ data: { token: "the-token" } })
    expect(
      getComputedStyle(document.documentElement).getPropertyValue(IN_PAGE_PANEL_WIDTH_VAR),
    ).toBe("")
    expect(readInPagePanelLeft()).toBeNull()
  })

  it("doesn't count while a video is full screen over the panel, and does while the whole page is", async () => {
    tabToken = "the-token"
    bind()
    await settle()
    let fullscreen: Element = document.createElement("video")
    // jsdom has no Fullscreen API.
    Object.defineProperty(document, "fullscreenElement", {
      configurable: true,
      get: () => fullscreen,
    })

    try {
      expect(readInPagePanelLeft()).toBeNull()
      fullscreen = document.documentElement
      expect(readInPagePanelLeft()).toBe(document.documentElement.clientWidth - 400)
    } finally {
      Reflect.deleteProperty(document, "fullscreenElement")
    }
  })

  // jsdom matches no `:fullscreen`, so this reads the rule.
  it("is nothing in an element other than <html> that is full screen over the panel", async () => {
    tabToken = "the-token"
    bind()
    await settle()

    const rules = [...document.documentElement.querySelectorAll(":scope > style")].flatMap(
      (style) => [...((style as HTMLStyleElement).sheet?.cssRules ?? [])],
    ) as CSSStyleRule[]
    const fullscreen = rules.find((rule) => rule.selectorText === ":fullscreen:not(html)")
    expect(fullscreen?.style.getPropertyValue(IN_PAGE_PANEL_WIDTH_VAR)).toBe("0px")
  })
})

describe("the panel on a phone", () => {
  /** What the browser says is on the screen: a phone's, 412 by 780, with nothing in the way. */
  const SHOWN = { offsetLeft: 0, offsetTop: 0, scale: 1, width: 412, height: 780 }
  const viewport = Object.assign(new EventTarget(), SHOWN)

  beforeEach(() => {
    vi.stubEnv("BROWSER", "edge")
    Object.assign(viewport, SHOWN)
    vi.stubGlobal("visualViewport", viewport)
    vi.stubGlobal("innerHeight", 780)
    vi.stubGlobal("screen", { width: 412, height: 915 })
    vi.stubGlobal("navigator", {
      userAgent: "Mozilla/5.0 (Linux; Android 10; K) Chrome/159.0.0.0 Mobile Safari/537.36",
    })
    Element.prototype.animate = vi.fn<Element["animate"]>()
    // Edge's, which Back goes to.
    vi.stubGlobal(
      "CloseWatcher",
      class {
        onclose: (() => void) | null = null
        constructor() {
          watchers.push(this)
        }
        destroy() {
          watchers.splice(watchers.indexOf(this), 1)
        }
      },
    )
    watchers.length = 0
  })

  afterEach(() => {
    vi.unstubAllEnvs()
    vi.unstubAllGlobals()
    Reflect.deleteProperty(Element.prototype, "animate")
    document.body.replaceChildren()
  })

  const watchers: Array<{ onclose: (() => void) | null }> = []
  const pressBack = () => watchers.at(-1)?.onclose?.()

  async function open() {
    bind()
    await vi.waitFor(() => expect(handlers.has("toggleInPagePanel")).toBe(true))
    expect(handlers.get("toggleInPagePanel")?.({ data: { token: "pressed" } })).toBe("opened")
    const frame = panelFrameParts.frames[0]!
    frame.dispatchEvent(new Event("load"))
    const sheet = frame.parentElement!
    return { frame, sheet, host: panelHost() as HTMLElement, panel: panelFrameParts.ports[0]! }
  }

  function show(change: Partial<typeof SHOWN>) {
    Object.assign(viewport, change)
    viewport.dispatchEvent(new Event("resize"))
  }

  it("is over the page, which keeps its width, and our own UI its place", async () => {
    await open()

    expect(getComputedStyle(document.documentElement).paddingRight).not.toBe("400px")
    expect(readInPagePanelLeft()).toBeNull()
  })

  it("keeps to what is on the screen: the keyboard, a turned phone and the page's zoom", async () => {
    const { frame, sheet, host } = await open()
    expect([sheet.style.top, frame.style.height]).toEqual(["90px", "690px"])

    // Edge says less is left than there is: the sheet goes on below the panel, down to the keyboard.
    show({ height: 418 })
    expect([sheet.style.top, frame.style.height]).toEqual(["0px", "418px"])
    expect(host.style.height).toBe("780px")

    show({ width: 780, height: 340 })
    vi.stubGlobal("innerHeight", 340)
    show({})
    expect([sheet.style.top, frame.style.height, host.style.height]).toEqual([
      "0px",
      "340px",
      "340px",
    ])

    // Pinched to twice its size, half of the page is on the screen.
    vi.stubGlobal("innerHeight", 780)
    show({ scale: 2, width: 206, height: 390 })
    expect([host.style.transform, host.style.width]).toEqual(["scale(0.5)", "412px"])
    expect(frame.style.height).toBe("690px")
  })

  // Fixed to the window, Firefox scrolls the page at each letter typed in the panel.
  it("is placed in the page, over what is on the screen, wherever the page starts", async () => {
    const { host } = await open()
    // A page that has moved all of itself down for its app's banner, scrolled.
    const banner = 48
    vi.spyOn(host, "getBoundingClientRect").mockImplementation(() => {
      const { left, top } = host.style
      return new DOMRect(parseFloat(left), parseFloat(top) + banner - window.scrollY)
    })
    vi.stubGlobal("scrollY", 600)
    window.dispatchEvent(new Event("scroll"))
    expect([host.style.position, host.style.top]).toEqual(["absolute", "552px"])

    show({ height: 418, offsetTop: 200 })
    show({ height: 418, offsetTop: 200 })
    expect(host.style.top).toBe("752px")
  })

  it("closes at a tap on the page beside it", async () => {
    const { sheet } = await open()

    ;(sheet.previousElementSibling as HTMLElement).click()

    expect(panelHost()).toBeNull()
    expect(sendMessage).toHaveBeenCalledWith("inPagePanelClosed")
    expect(watchers).toHaveLength(0)
  })

  it("takes the page's selection, whose handles the phone draws over everything", async () => {
    const paragraph = document.createElement("p")
    paragraph.textContent = "Memory is the faculty of the mind"
    document.body.append(paragraph)
    window.getSelection()?.selectAllChildren(paragraph)

    await open()

    expect(window.getSelection()?.toString()).toBe("")
    const frameGlobal = globalThis as Record<string, unknown>
    expect(frameGlobal[PANEL_SELECTION_WINDOW_KEY]).toBe("Memory is the faculty of the mind")
    pressBack()
    expect(PANEL_SELECTION_WINDOW_KEY in frameGlobal).toBe(false)
  })

  it.each([
    ["takes the text away", (paragraph: HTMLElement) => paragraph.remove()],
    [
      "writes another text over it",
      (paragraph: HTMLElement) => ((paragraph.firstChild as Text).data = "The next page"),
    ],
  ])("drops that selection once the site %s, as the page would", async (_, moveOn) => {
    const paragraph = document.createElement("p")
    paragraph.textContent = "Memory is the faculty of the mind"
    document.body.append(paragraph)
    const text = paragraph.firstChild as Text
    window.getSelection()?.setBaseAndExtent(text, 0, text, text.length)
    await open()

    moveOn(paragraph)
    expect((globalThis as Record<string, unknown>)[PANEL_SELECTION_WINDOW_KEY]).toBe("")
  })

  it("asks the panel at Back, which may have something open to close first", async () => {
    const { panel } = await open()
    // Held until the panel is ready, then handed over: once it is, the shell has taken the ready.
    const next = async () =>
      await new Promise((resolve) => (panel.onmessage = (e) => resolve(e.data)))
    const handed = next()
    handlers.get("pushToInPagePanel")?.({ data: { kind: "selection", text: "aplomb" } })
    panel.postMessage({ type: "ready" })
    await handed

    const asked = next()
    pressBack()
    expect(await asked).toEqual({ type: "back" })
    panel.postMessage({ type: "stay" })
    await vi.waitFor(() => expect(watchers).toHaveLength(2))
    expect(panelHost()).not.toBeNull()

    const askedAgain = next()
    pressBack()
    await askedAgain
    panel.postMessage({ type: "close" })
    await vi.waitFor(() => expect(panelHost()).toBeNull())
  })

  it("closes at Back while the panel is still loading", async () => {
    await open()
    pressBack()
    expect(panelHost()).toBeNull()
  })

  it("says whether the page is the same one again, which keeps its panel", async () => {
    const getEntries = vi
      .spyOn(performance, "getEntriesByType")
      .mockReturnValue([{ type: "reload" } as unknown as PerformanceEntry])
    onTestFinished(() => {
      getEntries.mockRestore()
    })
    bind()
    await settle()

    expect(sendMessage).toHaveBeenCalledWith("getInPagePanelToReopen", { reloaded: true })

    // Edge still says "reload" of it.
    showFromCache()
    expect(sendMessage).toHaveBeenLastCalledWith("getInPagePanelToReopen", { reloaded: false })
  })
})
