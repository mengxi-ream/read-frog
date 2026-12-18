// @vitest-environment jsdom
import type { ContentScriptContext } from "#imports"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { fakeBrowser } from "wxt/testing/fake-browser"
import { storage } from "#imports"
import { CONFIG_STORAGE_KEY, DEFAULT_CONFIG } from "@/utils/constants/config"
import { sendMessage } from "@/utils/message"
import { bindInPagePanel } from "../in-page-panel"

type Handler = (message: { data: any }) => unknown
const handlers = vi.hoisted(() => new Map<string, Handler>())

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
})
