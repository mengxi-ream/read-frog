// @vitest-environment jsdom
import type { ContentScriptContext } from "#imports"
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from "vitest"
import { fakeBrowser } from "wxt/testing/fake-browser"
import { storage } from "#imports"
import { CONFIG_STORAGE_KEY, DEFAULT_CONFIG } from "@/utils/constants/config"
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
    expect(sendMessage).not.toHaveBeenCalledWith("getInPagePanelToReopen")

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
