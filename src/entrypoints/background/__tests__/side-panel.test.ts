import type { InPagePanels } from "../in-page-panel"
import type { ChromiumSidePanelApi } from "../side-panel"
import type { ChatFollowUpRequest } from "@/utils/chat/types"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { fakeBrowser } from "wxt/testing/fake-browser"
import { storage } from "#imports"
import { chatActionKey, sidePanelChatKey } from "@/utils/chat/current-conversation"
import { captureLogs, logRecord } from "@/utils/logging/testing"
import {
  createChatActionHandler,
  createChatFollowUpHandler,
  createChatHighlightsHandler,
  createOpenSidePanelToolHandler,
  createSidePanelFollowUpHandler,
  createSidePanelToolRequests,
  createSidePanelWindowState,
  createToggleSidePanelHandler,
  getSidePanelApi,
  setupSidePanelMessageHandler,
  syncSidePanelEnabled,
} from "../side-panel"

const senderWindowMessage = {
  sender: {
    tab: {
      id: 123,
      windowId: 456,
    },
  },
}

/** The panels in pages, as the background drives them; `shows` is whether the page can show one. */
function inPagePanels(shows = true) {
  return {
    toggle: vi.fn<InPagePanels["toggle"]>(async () => ({
      ok: true as const,
      action: "opened" as const,
    })),
    show: vi.fn<InPagePanels["show"]>(async () => shows),
    reopenToken: vi.fn<InPagePanels["reopenToken"]>(async () => null),
    giveWay: vi.fn<InPagePanels["giveWay"]>(async () => {}),
    push: vi.fn<InPagePanels["push"]>(async () => {}),
    showConversation: vi.fn<InPagePanels["showConversation"]>(async () => {}),
  }
}

function registeredHandlers() {
  const handlers = new Map<string, (message: any) => any>()
  const registerMessageHandler = ((type: string, handler: (message: any) => any) => {
    handlers.set(type, handler)
  }) as any
  return { handlers, registerMessageHandler }
}

describe("the side panel's toggle: the frog's click and the panel key", () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it("opens Chrome's panel synchronously so Chrome keeps the user gesture", async () => {
    const calls: string[] = []
    const sidePanel = {
      setOptions: vi.fn<(...args: any[]) => any>(() => {
        calls.push("setOptions")
      }),
      open: vi.fn<(...args: any[]) => any>((_options: { windowId: number }) => {
        calls.push("open")
        return Promise.resolve()
      }),
    }
    const inPage = inPagePanels()

    const handler = createToggleSidePanelHandler({ getApi: () => sidePanel, inPage })

    const result = handler(senderWindowMessage)

    expect(sidePanel.open).toHaveBeenCalledWith({ windowId: 456 })
    expect(sidePanel.open.mock.calls[0]?.[0]).not.toHaveProperty("tabId")
    expect(calls).toEqual(["open"])
    await expect(result).resolves.toEqual({ ok: true, action: "opened" })
    expect(inPage.toggle).not.toHaveBeenCalled()
  })

  it("closes Chrome's panel when the sender's window has it open", async () => {
    const windowState = createSidePanelWindowState()
    const calls: string[] = []
    const sidePanel = {
      close: vi.fn<(...args: any[]) => any>((_options: { windowId: number }) => {
        calls.push("close")
        return Promise.resolve()
      }),
      open: vi.fn<(...args: any[]) => any>((_options: { windowId: number }) => {
        calls.push("open")
        return Promise.resolve()
      }),
    }
    windowState.markOpened({ windowId: 456 })

    const handler = createToggleSidePanelHandler({
      getApi: () => sidePanel,
      windowState,
      inPage: inPagePanels(),
    })

    await expect(handler(senderWindowMessage)).resolves.toEqual({ ok: true, action: "closed" })
    expect(sidePanel.close).toHaveBeenCalledWith({ windowId: 456 })
    expect(sidePanel.close.mock.calls[0]?.[0]).not.toHaveProperty("tabId")
    expect(calls).toEqual(["close"])
    expect(windowState.isOpen(456)).toBe(false)
  })

  // The toolbar's popup is in no tab, so its message comes from none.
  it("closes the panel of the window the popup names", async () => {
    const windowState = createSidePanelWindowState()
    const sidePanel = {
      close: vi.fn<(...args: any[]) => any>().mockResolvedValue(undefined),
      open: vi.fn<(...args: any[]) => any>().mockResolvedValue(undefined),
    }
    const handler = createToggleSidePanelHandler({
      getApi: () => sidePanel,
      windowState,
      inPage: inPagePanels(),
    })
    const fromPopup = { data: { tab: { id: 123, windowId: 456 } }, sender: {} }

    await expect(handler(fromPopup)).resolves.toEqual({ ok: true, action: "opened" })
    expect(sidePanel.open).toHaveBeenCalledWith({ windowId: 456 })
    await expect(handler(fromPopup)).resolves.toEqual({ ok: true, action: "closed" })
    expect(sidePanel.close).toHaveBeenCalledWith({ windowId: 456 })
  })

  it("toggles the panel in the page of the tab the popup names without a window: an installed web app's", async () => {
    const sidePanel = { open: vi.fn<(...args: any[]) => any>().mockResolvedValue(undefined) }
    const inPage = inPagePanels()
    const handler = createToggleSidePanelHandler({ getApi: () => sidePanel, inPage })

    await handler({ data: { tab: { id: 123 } }, sender: {} })

    expect(inPage.toggle).toHaveBeenCalledWith(123)
    expect(sidePanel.open).not.toHaveBeenCalled()
  })

  it("tracks Chrome's panel opening and closing for the toggle", async () => {
    const onOpenedListeners: Array<(info: { windowId?: number }) => void> = []
    const onClosedListeners: Array<(info: { windowId?: number }) => void> = []
    const sidePanel = {
      close: vi.fn<(...args: any[]) => any>().mockResolvedValue(undefined),
      open: vi.fn<(...args: any[]) => any>().mockResolvedValue(undefined),
      onClosed: {
        addListener: vi.fn<(...args: any[]) => any>((listener) => {
          onClosedListeners.push(listener)
        }),
      },
      onOpened: {
        addListener: vi.fn<(...args: any[]) => any>((listener) => {
          onOpenedListeners.push(listener)
        }),
      },
    }
    const { handlers, registerMessageHandler } = registeredHandlers()

    setupSidePanelMessageHandler({
      extensionBrowser: { sidePanel } as any,
      registerMessageHandler,
      inPage: inPagePanels(),
    })

    onOpenedListeners[0]?.({ windowId: 456 })

    const handler = handlers.get("toggleSidePanel")!
    await expect(handler(senderWindowMessage)).resolves.toEqual({ ok: true, action: "closed" })
    expect(sidePanel.close).toHaveBeenCalledWith({ windowId: 456 })

    onClosedListeners[0]?.({ windowId: 456 })
    await expect(handler(senderWindowMessage)).resolves.toEqual({ ok: true, action: "opened" })
    expect(sidePanel.open).toHaveBeenCalledWith({ windowId: 456 })
  })

  it("opens the panel again where it can't be closed, as before Chrome 141", async () => {
    // No close(), and no event when the panel's own button closes it: the record may be stale.
    const windowState = createSidePanelWindowState()
    const sidePanel = {
      open: vi.fn<(...args: any[]) => any>().mockResolvedValue(undefined),
    }
    windowState.markOpened({ windowId: 456 })

    const handler = createToggleSidePanelHandler({
      getApi: () => sidePanel,
      windowState,
      inPage: inPagePanels(),
    })

    await expect(handler(senderWindowMessage)).resolves.toEqual({ ok: true, action: "opened" })
    expect(sidePanel.open).toHaveBeenCalledWith({ windowId: 456 })
  })

  it("clears stale open state when Chrome rejects close", async () => {
    const logs = captureLogs()
    const windowState = createSidePanelWindowState()
    const error = new Error("No active global side panel")
    const sidePanel = {
      close: vi.fn<(...args: any[]) => any>().mockRejectedValue(error),
      open: vi.fn<(...args: any[]) => any>().mockResolvedValue(undefined),
    }
    windowState.markOpened({ windowId: 456 })

    const handler = createToggleSidePanelHandler({
      getApi: () => sidePanel,
      windowState,
      inPage: inPagePanels(),
    })

    await expect(handler(senderWindowMessage)).resolves.toEqual({
      ok: false,
      reason: "toggle-failed",
    })
    expect(logs).toContainEqual(
      expect.objectContaining({
        level: "error",
        message: "Failed to close side panel",
        fields: { error: expect.objectContaining({ message: error.message }) },
      }),
    )
    expect(windowState.isOpen(456)).toBe(false)

    await expect(handler(senderWindowMessage)).resolves.toEqual({ ok: true, action: "opened" })
    expect(sidePanel.open).toHaveBeenCalledWith({ windowId: 456 })
  })

  it("toggles the panel in the page where the browser has no side panel: Firefox, Safari, Chromium before 116", async () => {
    const inPage = inPagePanels()
    inPage.toggle.mockResolvedValueOnce({ ok: true, action: "closed" })
    const handler = createToggleSidePanelHandler({ getApi: () => null, inPage })

    await expect(handler(senderWindowMessage)).resolves.toEqual({ ok: true, action: "closed" })
    expect(inPage.toggle).toHaveBeenCalledWith(123)
  })

  it("opens the panel in the page where the browser turns open() down, as 360's do", async () => {
    const logs = captureLogs()
    const error = new Error("sidePanel.open() may only be called in response to a user gesture")
    const inPage = inPagePanels()
    const handler = createToggleSidePanelHandler({
      getApi: () => ({ open: vi.fn<(...args: any[]) => any>().mockRejectedValue(error) }),
      inPage,
    })

    await expect(handler(senderWindowMessage)).resolves.toEqual({ ok: true, action: "opened" })
    expect(inPage.toggle).toHaveBeenCalledWith(123)
    expect(logs).toContainEqual(
      expect.objectContaining({
        level: "warn",
        message: "The browser didn't open its side panel",
        fields: { error: expect.objectContaining({ message: error.message }) },
      }),
    )
  })

  it("opens the panel in the page where open() throws before it returns", async () => {
    const inPage = inPagePanels()
    const handler = createToggleSidePanelHandler({
      getApi: () => ({
        open: vi.fn<(...args: any[]) => any>(() => {
          throw new Error("No window with id: 456")
        }),
      }),
      inPage,
    })

    await expect(handler(senderWindowMessage)).resolves.toEqual({ ok: true, action: "opened" })
    expect(inPage.toggle).toHaveBeenCalledWith(123)
  })

  it("toggles the panel in the page of a tab with no window", async () => {
    const sidePanel = { open: vi.fn<(...args: any[]) => any>() }
    const inPage = inPagePanels()
    const handler = createToggleSidePanelHandler({ getApi: () => sidePanel, inPage })

    await expect(handler({ sender: { tab: { id: 123 } } })).resolves.toEqual({
      ok: true,
      action: "opened",
    })
    expect(sidePanel.open).not.toHaveBeenCalled()
    expect(inPage.toggle).toHaveBeenCalledWith(123)
  })

  it("fails without the sender's tab", async () => {
    const logs = captureLogs()
    const inPage = inPagePanels()
    const handler = createToggleSidePanelHandler({ getApi: () => null, inPage })

    await expect(handler({ sender: {} })).resolves.toEqual({ ok: false, reason: "missing-tab" })
    expect(inPage.toggle).not.toHaveBeenCalled()
    expect(logs).toContainEqual(
      expect.objectContaining({
        level: "warn",
        message: "Cannot toggle the side panel without a tab",
      }),
    )
  })

  it("finds the Chrome sidePanel API when the WXT browser wrapper does not expose it", () => {
    const sidePanel = {
      open: vi.fn<(...args: any[]) => any>(),
    }
    vi.stubGlobal("chrome", {
      sidePanel,
    })

    expect(getSidePanelApi({} as any)).toBe(sidePanel)
  })

  it("leaves Firefox's sidebar alone: the panel opens in the page there", () => {
    expect(getSidePanelApi({ sidebarAction: { open: vi.fn<() => void>() } } as any)).toBeNull()
  })

  it("leaves Edge's on Android alone, whose open() succeeds and shows nothing", () => {
    vi.stubGlobal("navigator", {
      userAgent: "Mozilla/5.0 (Linux; Android 10; K) Chrome/159.0.0.0 Mobile Safari/537.36",
    })
    try {
      const sidePanel = { open: vi.fn<(...args: any[]) => any>() }
      expect(getSidePanelApi({ sidePanel } as any)).toBeNull()
    } finally {
      vi.unstubAllGlobals()
    }
  })

  it("syncs Chromium side panel enabled state via setOptions", async () => {
    const setOptions = vi.fn<(...args: any[]) => any>().mockResolvedValue(undefined)
    const sidePanel = {
      open: vi.fn<(...args: any[]) => any>(),
      setOptions,
    }

    await syncSidePanelEnabled({ extensionBrowser: { sidePanel } as any, enabled: false })
    await syncSidePanelEnabled({ extensionBrowser: { sidePanel } as any, enabled: true })

    expect(setOptions).toHaveBeenNthCalledWith(1, { enabled: false })
    expect(setOptions).toHaveBeenNthCalledWith(2, { enabled: true })
  })

  it("ignores setOptions sync when the browser has no Chromium sidePanel API", async () => {
    await expect(
      syncSidePanelEnabled({ extensionBrowser: {} as any, enabled: false }),
    ).resolves.toBeUndefined()
  })
})

describe("side panel open state across service workers", () => {
  function memoryStore(initial: number[]) {
    let saved = initial
    let release: () => void = () => {}
    const loaded = new Promise<void>((resolve) => {
      release = resolve
    })
    return {
      store: {
        load: vi.fn<() => Promise<number[]>>(async () => {
          await loaded
          return saved
        }),
        save: vi.fn<(windowIds: number[]) => void>((windowIds) => {
          saved = windowIds
        }),
      },
      release: () => release(),
      saved: () => saved,
    }
  }

  it("keeps which windows have the panel open for the next worker", async () => {
    const first = memoryStore([])
    first.release()
    const state = createSidePanelWindowState(first.store)
    state.markOpened({ windowId: 456 })
    await vi.waitFor(() => expect(first.saved()).toEqual([456]))

    const next = createSidePanelWindowState(first.store)
    await next.openAtStart
    expect(next.isOpen(456)).toBe(true)
  })

  it("closes on the first press in a worker it woke, when the last worker had the panel open", async () => {
    const { store, release } = memoryStore([456])
    const sidePanel = {
      open: vi.fn<(...args: any[]) => any>().mockResolvedValue(undefined),
      close: vi.fn<(...args: any[]) => any>().mockResolvedValue(undefined),
    }
    const handler = createToggleSidePanelHandler({
      getApi: () => sidePanel,
      windowState: createSidePanelWindowState(store),
      inPage: inPagePanels(),
    })

    const result = handler(senderWindowMessage)
    // Opened at once, while Chrome still counts the press; the record arrives after.
    expect(sidePanel.open).toHaveBeenCalledWith({ windowId: 456 })
    release()

    await expect(result).resolves.toEqual({ ok: true, action: "closed" })
    expect(sidePanel.close).toHaveBeenCalledWith({ windowId: 456 })
  })

  it("only opens in a worker it woke, when the last worker had no panel open", async () => {
    const { store, release } = memoryStore([])
    const sidePanel = {
      open: vi.fn<(...args: any[]) => any>().mockResolvedValue(undefined),
      close: vi.fn<(...args: any[]) => any>().mockResolvedValue(undefined),
    }
    const handler = createToggleSidePanelHandler({
      getApi: () => sidePanel,
      windowState: createSidePanelWindowState(store),
      inPage: inPagePanels(),
    })

    const result = handler(senderWindowMessage)
    release()

    await expect(result).resolves.toEqual({ ok: true, action: "opened" })
    expect(sidePanel.close).not.toHaveBeenCalled()
  })
})

function panelRouting(api: ChromiumSidePanelApi | null, inPage = inPagePanels()) {
  const toolRequests = createSidePanelToolRequests()
  const notifyToolRequested = vi.fn<() => void>()
  return {
    routing: {
      getApi: () => api,
      windowState: createSidePanelWindowState(),
      toolRequests,
      notifyToolRequested,
      inPage,
    },
    toolRequests,
    notifyToolRequested,
    inPage,
  }
}

describe("the Translate key", () => {
  const translateMessage = {
    data: { tool: "translate" as const },
    sender: senderWindowMessage.sender,
  }

  it("opens Chrome's panel on Translate in the key's window before anything is awaited", async () => {
    const sidePanel = { open: vi.fn<(...args: any[]) => any>().mockResolvedValue(undefined) }
    const { routing, toolRequests, notifyToolRequested, inPage } = panelRouting(sidePanel)

    const result = createOpenSidePanelToolHandler(routing)(translateMessage)
    expect(sidePanel.open).toHaveBeenCalledWith({ windowId: 456 })

    await expect(result).resolves.toBe(true)
    expect(notifyToolRequested).toHaveBeenCalledOnce()
    expect(toolRequests.take(789)).toBeNull()
    expect(toolRequests.take(456)).toEqual({ tool: "translate", via: "shortcut" })
    expect(toolRequests.take(456)).toBeNull()
    expect(inPage.show).not.toHaveBeenCalled()
  })

  it("shows Translate in the page's panel where Chrome's won't open", async () => {
    const sidePanel = {
      open: vi.fn<(...args: any[]) => any>().mockRejectedValue(new Error("no user gesture")),
    }
    const { routing, notifyToolRequested, inPage } = panelRouting(sidePanel)

    await expect(createOpenSidePanelToolHandler(routing)(translateMessage)).resolves.toBe(true)
    expect(inPage.show).toHaveBeenCalledWith(123, [
      { kind: "tool", request: { tool: "translate", via: "shortcut" } },
    ])
    expect(notifyToolRequested).not.toHaveBeenCalled()
  })

  it("shows Translate in the page's panel where the browser has none, and says so where the page can't", async () => {
    const shown = panelRouting(null)
    await expect(createOpenSidePanelToolHandler(shown.routing)(translateMessage)).resolves.toBe(
      true,
    )
    expect(shown.inPage.show).toHaveBeenCalledWith(123, [
      { kind: "tool", request: { tool: "translate", via: "shortcut" } },
    ])

    const notShown = panelRouting(null, inPagePanels(false))
    await expect(createOpenSidePanelToolHandler(notShown.routing)(translateMessage)).resolves.toBe(
      false,
    )
  })

  it("does nothing for a key from no tab", async () => {
    const { routing, inPage } = panelRouting(null)

    await expect(
      createOpenSidePanelToolHandler(routing)({ data: { tool: "translate" }, sender: {} }),
    ).resolves.toBe(false)
    expect(inPage.show).not.toHaveBeenCalled()
  })

  it("forgets a tool request no panel took in time", () => {
    let now = 1_000
    const toolRequests = createSidePanelToolRequests(() => now)

    toolRequests.request("translate", 456)
    now += 10_001

    expect(toolRequests.take(456)).toBeNull()
  })
})

describe("a window that is not a browser window", () => {
  // Chrome's panel shows nothing in a popup window or an installed app's, and Brave's crashes.
  function setup(windowsAtStart: { id: number; type: string }[]) {
    const { handlers, registerMessageHandler } = registeredHandlers()
    const created: Array<(window: { id?: number; type?: string }) => void> = []
    const removed: Array<(windowId: number) => void> = []
    const sidePanel = { open: vi.fn<(...args: any[]) => any>().mockResolvedValue(undefined) }
    const windows = {
      getAll: vi.fn<() => Promise<unknown[]>>().mockResolvedValue(windowsAtStart),
      onCreated: { addListener: (listener: (typeof created)[number]) => created.push(listener) },
      onRemoved: { addListener: (listener: (typeof removed)[number]) => removed.push(listener) },
    }
    const inPage = inPagePanels()
    setupSidePanelMessageHandler({
      extensionBrowser: { sidePanel, windows } as any,
      registerMessageHandler,
      inPage: inPage,
    })
    const fromWindow = (windowId: number) => ({ sender: { tab: { id: 1, windowId } } })
    return { handlers, created, removed, sidePanel, inPage, fromWindow }
  }

  it("gets the panel in the page from the frog, and Chrome's in a normal window", async () => {
    const { handlers, sidePanel, inPage, fromWindow } = setup([
      { id: 1, type: "normal" },
      { id: 2, type: "popup" },
    ])
    await Promise.resolve()

    await expect(handlers.get("toggleSidePanel")?.(fromWindow(2))).resolves.toEqual({
      ok: true,
      action: "opened",
    })
    expect(sidePanel.open).not.toHaveBeenCalled()
    expect(inPage.toggle).toHaveBeenCalledWith(1)

    await expect(handlers.get("toggleSidePanel")?.(fromWindow(1))).resolves.toEqual({
      ok: true,
      action: "opened",
    })
    expect(sidePanel.open).toHaveBeenCalledWith({ windowId: 1 })
    expect(inPage.toggle).toHaveBeenCalledOnce()
  })

  it("knows the windows opened later: the Translate key in an app's window shows the panel in the page", async () => {
    const { handlers, created, sidePanel, inPage } = setup([])
    created.forEach((listener) => listener({ id: 3, type: "app" }))

    await expect(
      handlers.get("openSidePanelTool")?.({
        data: { tool: "translate" },
        sender: { tab: { id: 1, windowId: 3 } },
      }),
    ).resolves.toBe(true)
    expect(sidePanel.open).not.toHaveBeenCalled()
    expect(inPage.show).toHaveBeenCalledWith(1, [
      { kind: "tool", request: { tool: "translate", via: "shortcut" } },
    ])
  })

  it("lets a window it has not heard of open Chrome's panel, as when the click woke the worker", async () => {
    const { handlers, sidePanel, fromWindow } = setup([])

    await expect(handlers.get("toggleSidePanel")?.(fromWindow(9))).resolves.toEqual({
      ok: true,
      action: "opened",
    })
    expect(sidePanel.open).toHaveBeenCalledWith({ windowId: 9 })
  })

  it("opens every panel in the page where the browser has no side panel API", async () => {
    const { handlers, registerMessageHandler } = registeredHandlers()
    const inPage = inPagePanels()
    setupSidePanelMessageHandler({
      extensionBrowser: {} as any,
      registerMessageHandler,
      inPage: inPage,
    })

    await handlers.get("toggleSidePanel")?.({ sender: { tab: { id: 5, windowId: 1 } } })
    expect(inPage.toggle).toHaveBeenCalledWith(5)
  })
})

// A tab moves with its page from a popup window ("Show as tab") or an installed app's ("Open in
// Chrome") into a browser window, whose own panel serves every tab in it.
describe("a tab that comes into a browser window with the panel open in its page", () => {
  /**
   * Chrome's panel has `onOpened` from 141 and `onClosed` from 142. `openAtStart` is what the
   * last worker kept of the windows with it open, there once it resolves.
   */
  function setup({
    events = ["onOpened", "onClosed"],
    openAtStart,
  }: {
    events?: Array<"onOpened" | "onClosed">
    openAtStart?: Promise<number[]>
  } = {}) {
    const { handlers, registerMessageHandler } = registeredHandlers()
    const opened: Array<(info: { windowId?: number }) => void> = []
    const closed: Array<(info: { windowId?: number }) => void> = []
    const attached: Array<(tabId: number, info: { newWindowId: number }) => void> = []
    const sidePanel = {
      open: vi.fn<(...args: any[]) => any>().mockResolvedValue(undefined),
      ...(events.includes("onOpened")
        ? {
            onOpened: { addListener: (listener: (typeof opened)[number]) => opened.push(listener) },
          }
        : {}),
      ...(events.includes("onClosed")
        ? {
            onClosed: { addListener: (listener: (typeof closed)[number]) => closed.push(listener) },
          }
        : {}),
    }
    const windows = {
      getAll: vi.fn<() => Promise<unknown[]>>().mockResolvedValue([
        { id: 1, type: "normal" },
        { id: 2, type: "popup" },
      ]),
      onCreated: { addListener: () => {} },
      onRemoved: { addListener: () => {} },
    }
    const tabs = {
      query: vi.fn<(query: { windowId: number }) => Promise<Array<{ id?: number }>>>(
        async ({ windowId }) => (windowId === 1 ? [{ id: 11 }, {}, { id: 12 }] : [{ id: 21 }]),
      ),
      onAttached: {
        addListener: (listener: (typeof attached)[number]) => attached.push(listener),
      },
    }
    const session = openAtStart && {
      get: async (key: string) => ({ [key]: await openAtStart }),
      set: async () => {},
    }
    const inPage = inPagePanels()
    setupSidePanelMessageHandler({
      extensionBrowser: { sidePanel, windows, tabs, storage: session && { session } } as any,
      registerMessageHandler,
      inPage,
    })
    const openChromePanel = (windowId: number) => {
      for (const listener of opened) listener({ windowId })
    }
    const closeChromePanel = (windowId: number) => {
      for (const listener of closed) listener({ windowId })
    }
    const attach = (tabId: number, newWindowId: number) => {
      for (const listener of attached) listener(tabId, { newWindowId })
    }
    return { handlers, openChromePanel, closeChromePanel, attach, tabs, inPage }
  }

  async function settle() {
    await new Promise((resolve) => setTimeout(resolve, 0))
  }

  it("has the window's tabs give up the panels in their pages once Chrome's panel opens there", async () => {
    const { openChromePanel, tabs, inPage } = setup()
    await settle()

    openChromePanel(1)
    await settle()

    expect(tabs.query).toHaveBeenCalledWith({ windowId: 1 })
    expect(inPage.giveWay).toHaveBeenCalledExactlyOnceWith([11, 12])
  })

  it("leaves the panels in a popup window's pages, where Chrome's panel shows nothing", async () => {
    const { openChromePanel, inPage } = setup()
    await settle()

    openChromePanel(2)
    await settle()

    expect(inPage.giveWay).not.toHaveBeenCalled()
  })

  it("has a tab moved into a window with Chrome's panel open give up the one in its page", async () => {
    const { openChromePanel, closeChromePanel, attach, inPage } = setup()
    await settle()

    attach(21, 1)
    await settle()
    expect(inPage.giveWay).not.toHaveBeenCalled()

    openChromePanel(1)
    await settle()
    inPage.giveWay.mockClear()
    attach(21, 1)
    await settle()
    expect(inPage.giveWay).toHaveBeenCalledExactlyOnceWith([21])

    closeChromePanel(1)
    inPage.giveWay.mockClear()
    attach(31, 1)
    await settle()
    expect(inPage.giveWay).not.toHaveBeenCalled()
  })

  it("has a tab moved into a window give way once a worker the move woke knows the window's panel is open", async () => {
    let load: (windowIds: number[]) => void = () => {}
    const { attach, inPage } = setup({ openAtStart: new Promise((resolve) => (load = resolve)) })

    attach(21, 1)
    await settle()
    expect(inPage.giveWay).not.toHaveBeenCalled()

    load([1])
    await vi.waitFor(() => expect(inPage.giveWay).toHaveBeenCalledExactlyOnceWith([21]))
  })

  // Chrome before 142 doesn't say when the panel's own button closed it.
  it("leaves the panel in a moved tab's page where Chrome's may have closed unheard", async () => {
    const { openChromePanel, attach, inPage } = setup({ events: ["onOpened"] })
    await settle()
    openChromePanel(1)
    await settle()
    inPage.giveWay.mockClear()

    attach(21, 1)
    await settle()

    expect(inPage.giveWay).not.toHaveBeenCalled()
  })

  // Chrome before 141 doesn't say when its panel opened.
  it("has the tab whose key or press opened Chrome's panel give up the one in its page", async () => {
    const { handlers, inPage } = setup({ events: [] })
    await settle()

    await expect(
      handlers.get("toggleSidePanel")?.({ sender: { tab: { id: 21, windowId: 1 } } }),
    ).resolves.toEqual({ ok: true, action: "opened" })
    expect(inPage.giveWay).toHaveBeenCalledExactlyOnceWith([21])

    inPage.giveWay.mockClear()
    await expect(
      handlers.get("openSidePanelTool")?.({
        data: { tool: "translate" },
        sender: { tab: { id: 22, windowId: 1 } },
      }),
    ).resolves.toBe(true)
    expect(inPage.giveWay).toHaveBeenCalledExactlyOnceWith([22])

    // In a popup window the panel in the page is the one that opens.
    inPage.giveWay.mockClear()
    await handlers.get("toggleSidePanel")?.({ sender: { tab: { id: 23, windowId: 2 } } })
    expect(inPage.toggle).toHaveBeenCalledWith(23)
    expect(inPage.giveWay).not.toHaveBeenCalled()
  })
})

describe("a question asked under a selection card", () => {
  const followUpMessage = {
    data: {
      question: "Why this word?",
      card: {
        source: { kind: "translation" },
        name: "Translation",
        targetCode: "zh-Hans",
        selection: "consolidates",
        answer: "巩固",
        provider: "Microsoft Translator",
      },
    } satisfies ChatFollowUpRequest,
    sender: { tab: { id: 123, windowId: 456, url: "https://example.com/", title: "Example" } },
  }

  beforeEach(() => {
    fakeBrowser.reset()
  })

  function setup(
    api: ChromiumSidePanelApi | null,
    {
      inPage = inPagePanels(),
      startFollowUp = vi.fn<(...args: any[]) => Promise<string>>().mockResolvedValue("chat-1"),
    } = {},
  ) {
    const { routing, toolRequests, notifyToolRequested } = panelRouting(api, inPage)
    const onSent = vi.fn<(request: ChatFollowUpRequest, shown: boolean) => void>()
    const handle = createChatFollowUpHandler({ ...routing, startFollowUp, onSent })
    return { handle, toolRequests, notifyToolRequested, inPage, onSent }
  }

  it("opens Chrome's panel before anything is awaited, then points it at the new conversation on Chat", async () => {
    let started: () => void = () => {}
    const startFollowUp = vi.fn<(...args: any[]) => Promise<string>>(
      () =>
        new Promise((resolve) => {
          started = () => resolve("chat-1")
        }),
    )
    const sidePanel = { open: vi.fn<(...args: any[]) => any>().mockResolvedValue(undefined) }
    const { handle, toolRequests, notifyToolRequested, inPage, onSent } = setup(sidePanel, {
      startFollowUp,
    })
    // What an open panel finds when it is told.
    const told: Array<{ chatId: Promise<string | null>; request: unknown }> = []
    notifyToolRequested.mockImplementation(() => {
      told.push({
        chatId: storage.getItem<string>(sidePanelChatKey(456)),
        request: toolRequests.take(456),
      })
    })

    const result = handle(followUpMessage)
    expect(sidePanel.open).toHaveBeenCalledWith({ windowId: 456 })
    expect(startFollowUp).toHaveBeenCalledWith(followUpMessage.data, followUpMessage.sender.tab)
    // The panel is pointed at the conversation only once its question is saved in it.
    expect(toolRequests.take(456)).toBeNull()

    started()
    await expect(result).resolves.toEqual({ ok: true, shown: true })
    expect(told).toHaveLength(1)
    await expect(told[0]?.chatId).resolves.toBe("chat-1")
    expect(told[0]?.request).toEqual({ tool: "chat", via: "follow_up" })
    expect(onSent).toHaveBeenCalledWith(followUpMessage.data, true)
    expect(inPage.show).not.toHaveBeenCalled()
  })

  it("shows the conversation in the page's panel where Chrome's won't open", async () => {
    const sidePanel = {
      open: vi.fn<(...args: any[]) => any>().mockRejectedValue(new Error("no user gesture")),
    }
    const { handle, inPage, notifyToolRequested, onSent } = setup(sidePanel)

    await expect(handle(followUpMessage)).resolves.toEqual({ ok: true, shown: true })
    expect(inPage.showConversation).toHaveBeenCalledWith(123, "chat-1")
    expect(inPage.show).toHaveBeenCalledWith(123, [
      { kind: "conversation", chatId: "chat-1" },
      { kind: "tool", request: { tool: "chat", via: "follow_up" } },
    ])
    expect(notifyToolRequested).not.toHaveBeenCalled()
    await expect(storage.getItem(sidePanelChatKey(456))).resolves.toBeNull()
    expect(onSent).toHaveBeenCalledWith(followUpMessage.data, true)
  })

  it("keeps the conversation for the tab's panel, and says it isn't shown, where the page can't show one", async () => {
    const { handle, inPage, onSent } = setup(null, { inPage: inPagePanels(false) })

    await expect(handle(followUpMessage)).resolves.toEqual({ ok: true, shown: false })
    expect(inPage.showConversation).toHaveBeenCalledWith(123, "chat-1")
    expect(onSent).toHaveBeenCalledWith(followUpMessage.data, false)
  })

  it("says what asked when it was a page of readfrog.app, with no card", async () => {
    const { handle, inPage } = setup(null)

    await handle({ ...followUpMessage, data: { question: "Why is it B?" } })
    expect(inPage.show).toHaveBeenCalledWith(123, [
      { kind: "conversation", chatId: "chat-1" },
      { kind: "tool", request: { tool: "chat", via: "website" } },
    ])
  })

  it("fails without a tab, and when the conversation can't be started", async () => {
    const sidePanel = { open: vi.fn<(...args: any[]) => any>().mockResolvedValue(undefined) }
    const noTab = setup(sidePanel)
    await expect(noTab.handle({ data: followUpMessage.data, sender: {} })).resolves.toEqual({
      ok: false,
    })
    expect(sidePanel.open).not.toHaveBeenCalled()

    const logs = captureLogs()
    const broken = setup(sidePanel, {
      startFollowUp: vi
        .fn<(...args: any[]) => Promise<string>>()
        .mockRejectedValue(new Error("quota")),
    })
    await expect(broken.handle(followUpMessage)).resolves.toEqual({ ok: false })
    expect(broken.notifyToolRequested).not.toHaveBeenCalled()
    expect(broken.toolRequests.take(456)).toBeNull()
    expect(broken.inPage.show).not.toHaveBeenCalled()
    expect(broken.onSent).not.toHaveBeenCalled()
    expect(logs).toContainEqual(
      logRecord("error", "Could not start the conversation of a follow-up"),
    )
  })
})

describe("a question asked under a selection card in the side panel", () => {
  const request = {
    question: "Why this word?",
    card: {
      source: { kind: "translation" },
      name: "Translation",
      targetCode: "en",
      selection: "首都",
      answer: "capital",
      provider: "Microsoft Translator",
    },
  } satisfies ChatFollowUpRequest
  // The page beside the panel, which Chat reads.
  const page = { tabId: 77, title: "東京 - Wikipedia", url: "https://ja.wikipedia.org/wiki/東京" }

  beforeEach(() => {
    fakeBrowser.reset()
  })

  function setup({
    startFollowUp = vi.fn<(...args: any[]) => Promise<string>>().mockResolvedValue("chat-1"),
  } = {}) {
    const sidePanel = { open: vi.fn<(...args: any[]) => any>().mockResolvedValue(undefined) }
    const { routing, toolRequests, notifyToolRequested, inPage } = panelRouting(sidePanel)
    const onSent = vi.fn<(request: ChatFollowUpRequest, shown: boolean) => void>()
    const handle = createSidePanelFollowUpHandler({ ...routing, startFollowUp, onSent })
    return { handle, sidePanel, startFollowUp, toolRequests, notifyToolRequested, inPage, onSent }
  }

  it("is answered about the page beside the browser's own panel, in Chat in that window's panel", async () => {
    const { handle, sidePanel, startFollowUp, toolRequests, notifyToolRequested, inPage, onSent } =
      setup()
    // What the open panel finds when it is told.
    const told: Array<{ chatId: Promise<string | null>; request: unknown }> = []
    notifyToolRequested.mockImplementation(() => {
      told.push({
        chatId: storage.getItem<string>(sidePanelChatKey(456)),
        request: toolRequests.take(456),
      })
    })

    await expect(
      handle({ data: { request, page, target: { kind: "window", windowId: 456 } } }),
    ).resolves.toEqual({ ok: true, shown: true })

    expect(startFollowUp).toHaveBeenCalledWith(request, {
      id: 77,
      title: "東京 - Wikipedia",
      url: "https://ja.wikipedia.org/wiki/東京",
    })
    expect(told).toHaveLength(1)
    await expect(told[0]?.chatId).resolves.toBe("chat-1")
    expect(told[0]?.request).toEqual({ tool: "chat", via: "follow_up" })
    // The panel the question came from is open: nothing is opened, and no page's panel is shown.
    expect(sidePanel.open).not.toHaveBeenCalled()
    expect(inPage.show).not.toHaveBeenCalled()
    expect(onSent).toHaveBeenCalledWith(request, true)
  })

  it("is answered in Chat in the panel in the page it was asked in", async () => {
    const { handle, notifyToolRequested, inPage, onSent } = setup()

    await expect(
      handle({ data: { request, page, target: { kind: "tab", tabId: 77, windowId: 456 } } }),
    ).resolves.toEqual({ ok: true, shown: true })

    expect(inPage.showConversation).toHaveBeenCalledWith(77, "chat-1")
    expect(inPage.show).toHaveBeenCalledWith(77, [
      { kind: "conversation", chatId: "chat-1" },
      { kind: "tool", request: { tool: "chat", via: "follow_up" } },
    ])
    expect(notifyToolRequested).not.toHaveBeenCalled()
    await expect(storage.getItem(sidePanelChatKey(456))).resolves.toBeNull()
    expect(onSent).toHaveBeenCalledWith(request, true)
  })

  it("asks about no page beside a panel that has none, and fails when the conversation can't be started", async () => {
    const asked = setup()
    await asked.handle({ data: { request, page: null, target: { kind: "window", windowId: 456 } } })
    expect(asked.startFollowUp).toHaveBeenCalledWith(request, undefined)

    const logs = captureLogs()
    const broken = setup({
      startFollowUp: vi
        .fn<(...args: any[]) => Promise<string>>()
        .mockRejectedValue(new Error("quota")),
    })
    await expect(
      broken.handle({ data: { request, page, target: { kind: "window", windowId: 456 } } }),
    ).resolves.toEqual({ ok: false })
    expect(broken.notifyToolRequested).not.toHaveBeenCalled()
    expect(broken.onSent).not.toHaveBeenCalled()
    expect(logs).toContainEqual(
      logRecord("error", "Could not start the conversation of a follow-up in the side panel"),
    )
  })
})

describe("Chat opened from annotation mode's pill", () => {
  const askMessage = { data: { count: 3 }, sender: { tab: { id: 123, windowId: 456 } } }

  beforeEach(() => {
    fakeBrowser.reset()
  })

  function setup(api: ChromiumSidePanelApi | null, inPage = inPagePanels()) {
    const { routing, toolRequests, notifyToolRequested } = panelRouting(api, inPage)
    const onOpened = vi.fn<(count: number, shown: boolean) => void>()
    const handle = createChatHighlightsHandler({
      ...routing,
      newChatId: () => "chat-new",
      onOpened,
    })
    return { handle, toolRequests, notifyToolRequested, inPage, onOpened }
  }

  it("opens Chrome's panel before anything is awaited, on a new conversation in Chat", async () => {
    const sidePanel = { open: vi.fn<(...args: any[]) => any>().mockResolvedValue(undefined) }
    const { handle, toolRequests, notifyToolRequested, onOpened } = setup(sidePanel)

    const result = handle(askMessage)
    expect(sidePanel.open).toHaveBeenCalledWith({ windowId: 456 })

    await expect(result).resolves.toEqual({ ok: true, shown: true })
    await expect(storage.getItem(sidePanelChatKey(456))).resolves.toBe("chat-new")
    expect(notifyToolRequested).toHaveBeenCalledOnce()
    expect(toolRequests.take(456)).toEqual({ tool: "chat", via: "annotation" })
    expect(onOpened).toHaveBeenCalledWith(3, true)
  })

  it("opens it in the page's panel where Chrome's won't open", async () => {
    const sidePanel = {
      open: vi.fn<(...args: any[]) => any>().mockRejectedValue(new Error("no user gesture")),
    }
    const { handle, inPage, onOpened } = setup(sidePanel)

    await expect(handle(askMessage)).resolves.toEqual({ ok: true, shown: true })
    expect(inPage.showConversation).toHaveBeenCalledWith(123, "chat-new")
    expect(inPage.show).toHaveBeenCalledWith(123, [
      { kind: "conversation", chatId: "chat-new" },
      { kind: "tool", request: { tool: "chat", via: "annotation" } },
    ])
    expect(onOpened).toHaveBeenCalledWith(3, true)
  })

  it("counts what the page could not count as none", async () => {
    const sidePanel = { open: vi.fn<(...args: any[]) => any>().mockResolvedValue(undefined) }
    const { handle, onOpened } = setup(sidePanel)

    await handle({ ...askMessage, data: { count: -1 } })
    await handle({ ...askMessage, data: { count: 2.5 } })
    await handle({ ...askMessage, data: {} as { count: number } })
    expect(onOpened.mock.calls).toEqual([
      [0, true],
      [2, true],
      [0, true],
    ])
  })

  it("fails without a tab, and when the conversation can't be kept", async () => {
    const sidePanel = { open: vi.fn<(...args: any[]) => any>().mockResolvedValue(undefined) }
    const noTab = setup(sidePanel)
    await expect(noTab.handle({ data: askMessage.data, sender: {} })).resolves.toEqual({
      ok: false,
    })
    expect(sidePanel.open).not.toHaveBeenCalled()

    const logs = captureLogs()
    const inPage = inPagePanels()
    inPage.showConversation.mockRejectedValue(new Error("quota"))
    const broken = setup(null, inPage)
    await expect(broken.handle(askMessage)).resolves.toEqual({ ok: false })
    expect(inPage.show).not.toHaveBeenCalled()
    expect(broken.onOpened).not.toHaveBeenCalled()
    expect(logs).toContainEqual(logRecord("error", "Could not open Chat on a new conversation"))
  })

  it("is what a page's message opens, pointing the window's panel at the new conversation", async () => {
    const { handlers, registerMessageHandler } = registeredHandlers()
    const sidePanel = { open: vi.fn<(...args: any[]) => any>().mockResolvedValue(undefined) }
    const onHighlightsChatOpened = vi.fn<(count: number, shown: boolean) => void>()
    setupSidePanelMessageHandler({
      extensionBrowser: { sidePanel } as any,
      registerMessageHandler,
      inPage: inPagePanels(),
      onHighlightsChatOpened,
    })

    await expect(handlers.get("openChatWithHighlights")?.(askMessage)).resolves.toEqual({
      ok: true,
      shown: true,
    })
    const chatId = await storage.getItem<string>(sidePanelChatKey(456))
    expect(chatId).toMatch(/^[\da-f-]{36}$/)
    expect(handlers.get("takeSidePanelTool")?.({ data: { windowId: 456 } })).toEqual({
      tool: "chat",
      via: "annotation",
    })
    expect(onHighlightsChatOpened).toHaveBeenCalledWith(3, true)
  })
})

describe("Chat opened for an AI action from the options page", () => {
  const subject = {
    kind: "change" as const,
    actionId: "explain",
    name: "Explain",
    icon: "tabler:star",
  }
  const openMessage = { data: { subject }, sender: { tab: { id: 123, windowId: 456 } } }

  beforeEach(() => {
    fakeBrowser.reset()
  })

  it("opens Chrome's panel before anything is awaited, on a conversation that knows the action", async () => {
    const sidePanel = { open: vi.fn<(...args: any[]) => any>().mockResolvedValue(undefined) }
    const { routing, toolRequests, notifyToolRequested } = panelRouting(sidePanel)
    // By the time the panel is told of its conversation, the action is kept with it.
    let knew: unknown
    notifyToolRequested.mockImplementation(async () => {
      const chatId = await storage.getItem<string>(sidePanelChatKey(456))
      knew = await storage.getItem(chatActionKey(chatId!))
    })

    const result = createChatActionHandler(routing)(openMessage)
    expect(sidePanel.open).toHaveBeenCalledWith({ windowId: 456 })

    await expect(result).resolves.toEqual({ ok: true, shown: true })
    await vi.waitFor(() => expect(knew).toEqual(subject))
    expect(toolRequests.take(456)).toEqual({ tool: "chat", via: "action_settings" })
  })

  it("says when no panel shows beside the page, so that it can offer something else", async () => {
    const sidePanel = {
      open: vi.fn<(...args: any[]) => any>().mockRejectedValue(new Error("not supported")),
    }
    const { routing } = panelRouting(sidePanel, inPagePanels(false))
    await expect(createChatActionHandler(routing)(openMessage)).resolves.toEqual({
      ok: true,
      shown: false,
    })
  })
})
