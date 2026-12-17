import type { ChatFollowUpRequest } from "@/utils/chat/types"
import { afterEach, describe, expect, it, vi } from "vitest"
import { fakeBrowser } from "wxt/testing/fake-browser"
import { storage } from "#imports"
import { sidePanelChatKey } from "@/utils/chat/current-conversation"
import { SIDE_PANEL_COMMANDS } from "@/utils/constants/side-panel-commands"
import { captureLogs, logRecord } from "@/utils/logging/testing"
import {
  createChatFollowUpHandler,
  createChatHighlightsHandler,
  createSidePanelCommandHandler,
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

function chromiumSidePanel<TApi>(api: TApi) {
  return {
    kind: "chromium-side-panel" as const,
    api,
  }
}

function firefoxSidebarAction<TApi>(api: TApi) {
  return {
    kind: "firefox-sidebar-action" as const,
    api,
  }
}

describe("background side panel", () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it("opens the global side panel synchronously so Chrome keeps the user gesture", async () => {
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

    const handler = createToggleSidePanelHandler({
      getApi: () => chromiumSidePanel(sidePanel),
    })

    const result = handler(senderWindowMessage)

    expect(sidePanel.open).toHaveBeenCalledWith({ windowId: 456 })
    expect(sidePanel.open.mock.calls[0]?.[0]).not.toHaveProperty("tabId")
    expect(sidePanel.setOptions).not.toHaveBeenCalled()
    expect(calls).toEqual(["open"])
    await expect(result).resolves.toEqual({ ok: true, action: "opened" })
  })

  it("closes the global side panel when the sender window is already open", async () => {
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
      getApi: () => chromiumSidePanel(sidePanel),
      windowState,
    })

    await expect(handler(senderWindowMessage)).resolves.toEqual({ ok: true, action: "closed" })
    expect(sidePanel.close).toHaveBeenCalledWith({ windowId: 456 })
    expect(sidePanel.close.mock.calls[0]?.[0]).not.toHaveProperty("tabId")
    expect(sidePanel.open).not.toHaveBeenCalled()
    expect(calls).toEqual(["close"])
    expect(windowState.isOpen(456)).toBe(false)
  })

  it("tracks browser side panel open and close events for toggle state", async () => {
    const onOpenedListeners: Array<(info: { windowId?: number }) => void> = []
    const onClosedListeners: Array<(info: { windowId?: number }) => void> = []
    const registeredMessageHandlers = new Map<
      string,
      (message: typeof senderWindowMessage) => Promise<{ ok: true } | { ok: false; reason: string }>
    >()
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

    setupSidePanelMessageHandler({
      extensionBrowser: { sidePanel } as any,
      registerMessageHandler: ((
        type: string,
        handler: (
          message: typeof senderWindowMessage,
        ) => Promise<{ ok: true } | { ok: false; reason: string }>,
      ) => {
        registeredMessageHandlers.set(type, handler)
      }) as any,
    })

    onOpenedListeners[0]?.({ windowId: 456 })

    const handler = registeredMessageHandlers.get("toggleSidePanel")
    if (!handler) {
      throw new Error("toggleSidePanel handler was not registered")
    }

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
      getApi: () => chromiumSidePanel(sidePanel),
      windowState,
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
      getApi: () => chromiumSidePanel(sidePanel),
      windowState,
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

  it("returns an unsupported result when the side panel API is unavailable", async () => {
    const logs = captureLogs()
    const handler = createToggleSidePanelHandler({
      getApi: () => null,
    })

    await expect(handler(senderWindowMessage)).resolves.toEqual({
      ok: false,
      reason: "unsupported",
    })
    expect(logs).toContainEqual(
      expect.objectContaining({
        level: "warn",
        message: "Side panel API is unavailable in this browser",
      }),
    )
  })

  it("does not open the Firefox sidebar from a content-script message", async () => {
    const logs = captureLogs()
    const sidebarAction = {
      open: vi.fn<(...args: any[]) => any>(),
    }
    const handler = createToggleSidePanelHandler({
      getApi: () => firefoxSidebarAction(sidebarAction),
    })

    await expect(handler(senderWindowMessage)).resolves.toEqual({
      ok: false,
      reason: "requires-extension-user-action",
    })
    expect(sidebarAction.open).not.toHaveBeenCalled()
    expect(logs).toContainEqual(
      expect.objectContaining({
        level: "warn",
        message: "Firefox sidebar requires an extension user action",
      }),
    )
  })

  it("opens the Firefox sidebar when called from an extension user action", async () => {
    const sidebarAction = {
      open: vi.fn<(...args: any[]) => any>().mockResolvedValue(undefined),
    }
    const handler = createToggleSidePanelHandler({
      getApi: () => firefoxSidebarAction(sidebarAction),
    })

    const result = handler({ data: { source: "extension-user-action" } })

    expect(sidebarAction.open).toHaveBeenCalled()
    await expect(result).resolves.toEqual({ ok: true, action: "opened" })
  })

  it("returns a missing-window result when the sender window id is unavailable", async () => {
    const logs = captureLogs()
    const handler = createToggleSidePanelHandler({
      getApi: () => chromiumSidePanel({ open: vi.fn<(...args: any[]) => any>() }),
    })

    await expect(handler({ sender: { tab: { id: 123 } } })).resolves.toEqual({
      ok: false,
      reason: "missing-window",
    })
    expect(logs).toContainEqual(
      expect.objectContaining({
        level: "warn",
        message: "Cannot toggle side panel without a sender window",
        fields: { sender: { tab: { id: 123 } } },
      }),
    )
  })

  it("returns a toggle-failed result when Chrome rejects the open request", async () => {
    const logs = captureLogs()
    const error = new Error("sidePanel.open() may only be called in response to a user gesture")
    const handler = createToggleSidePanelHandler({
      getApi: () =>
        chromiumSidePanel({
          open: vi.fn<(...args: any[]) => any>().mockRejectedValue(error),
        }),
    })

    await expect(handler(senderWindowMessage)).resolves.toEqual({
      ok: false,
      reason: "toggle-failed",
    })
    expect(logs).toContainEqual(
      expect.objectContaining({
        level: "error",
        message: "Failed to open side panel",
        fields: { error: expect.objectContaining({ message: error.message }) },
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

    expect(getSidePanelApi({} as any)).toEqual({
      kind: "chromium-side-panel",
      api: sidePanel,
    })
  })

  it("finds the Firefox sidebarAction API from the WXT browser wrapper", () => {
    const sidebarAction = {
      open: vi.fn<(...args: any[]) => any>(),
    }

    expect(getSidePanelApi({ sidebarAction } as any)).toEqual({
      kind: "firefox-sidebar-action",
      api: sidebarAction,
    })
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
    const sidebarAction = {
      open: vi.fn<(...args: any[]) => any>(),
    }

    await expect(
      syncSidePanelEnabled({ extensionBrowser: { sidebarAction } as any, enabled: false }),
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
      getApi: () => chromiumSidePanel(sidePanel),
      windowState: createSidePanelWindowState(store),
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
      getApi: () => chromiumSidePanel(sidePanel),
      windowState: createSidePanelWindowState(store),
    })

    const result = handler(senderWindowMessage)
    release()

    await expect(result).resolves.toEqual({ ok: true, action: "opened" })
    expect(sidePanel.close).not.toHaveBeenCalled()
  })
})

describe("side panel keyboard shortcuts", () => {
  const commandTab = { id: 123, windowId: 456 }

  function setup(api: NonNullable<ReturnType<typeof getSidePanelApi>>) {
    const windowState = createSidePanelWindowState()
    const toolRequests = createSidePanelToolRequests()
    const notifyToolRequested = vi.fn<() => void>()
    const handle = createSidePanelCommandHandler({
      getApi: () => api,
      windowState,
      toolRequests,
      notifyToolRequested,
    })
    return { handle, windowState, toolRequests, notifyToolRequested }
  }

  it("opens Chrome's panel in the key's window before anything is awaited, and closes it next time", async () => {
    const sidePanel = {
      open: vi.fn<(...args: any[]) => any>().mockResolvedValue(undefined),
      close: vi.fn<(...args: any[]) => any>().mockResolvedValue(undefined),
    }
    const { handle, windowState, notifyToolRequested } = setup(chromiumSidePanel(sidePanel))

    handle(SIDE_PANEL_COMMANDS.panel, commandTab)
    expect(sidePanel.open).toHaveBeenCalledWith({ windowId: 456 })
    await vi.waitFor(() => expect(windowState.isOpen(456)).toBe(true))

    handle(SIDE_PANEL_COMMANDS.panel, commandTab)
    expect(sidePanel.close).toHaveBeenCalledWith({ windowId: 456 })
    expect(notifyToolRequested).not.toHaveBeenCalled()
  })

  it("opens Chrome's panel on Translate for the key's window only", async () => {
    const sidePanel = { open: vi.fn<(...args: any[]) => any>().mockResolvedValue(undefined) }
    const { handle, windowState, toolRequests, notifyToolRequested } = setup(
      chromiumSidePanel(sidePanel),
    )

    handle(SIDE_PANEL_COMMANDS.translate, commandTab)

    expect(sidePanel.open).toHaveBeenCalledWith({ windowId: 456 })
    expect(notifyToolRequested).toHaveBeenCalledOnce()
    expect(toolRequests.take(789)).toBeNull()
    expect(toolRequests.take(456)).toEqual({ tool: "translate", via: "shortcut" })
    expect(toolRequests.take(456)).toBeNull()
    await vi.waitFor(() => expect(windowState.isOpen(456)).toBe(true))
  })

  it("toggles Firefox's sidebar on the panel key and opens it on the Translate key, in the listener", () => {
    const sidebarAction = {
      open: vi.fn<(...args: any[]) => any>().mockResolvedValue(undefined),
      toggle: vi.fn<(...args: any[]) => any>().mockResolvedValue(undefined),
    }
    const { handle, toolRequests, notifyToolRequested } = setup(firefoxSidebarAction(sidebarAction))

    handle(SIDE_PANEL_COMMANDS.panel, commandTab)
    expect(sidebarAction.toggle).toHaveBeenCalledOnce()
    expect(sidebarAction.open).not.toHaveBeenCalled()

    handle(SIDE_PANEL_COMMANDS.translate, commandTab)
    expect(sidebarAction.open).toHaveBeenCalledOnce()
    expect(sidebarAction.toggle).toHaveBeenCalledOnce()
    expect(notifyToolRequested).toHaveBeenCalledOnce()
    expect(toolRequests.take(456)).toEqual({ tool: "translate", via: "shortcut" })
  })

  it("leaves other commands alone", () => {
    const sidePanel = { open: vi.fn<(...args: any[]) => any>() }
    const { handle, notifyToolRequested } = setup(chromiumSidePanel(sidePanel))

    handle("_execute_action", commandTab)

    expect(sidePanel.open).not.toHaveBeenCalled()
    expect(notifyToolRequested).not.toHaveBeenCalled()
  })

  it("forgets a tool request no panel took in time", () => {
    let now = 1_000
    const toolRequests = createSidePanelToolRequests(() => now)

    toolRequests.request("translate", 456)
    now += 10_001

    expect(toolRequests.take(456)).toBeNull()
  })

  it("listens for the keys and tells pages what they are", async () => {
    const listeners: Array<(command: string, tab?: { windowId?: number }) => void> = []
    const handlers = new Map<string, (message: any) => unknown>()
    const sidePanel = { open: vi.fn<(...args: any[]) => any>().mockResolvedValue(undefined) }
    const commands = {
      getAll: vi
        .fn<() => Promise<unknown[]>>()
        .mockResolvedValue([
          { name: SIDE_PANEL_COMMANDS.panel, shortcut: "⌥⇧S", description: "Open" },
        ]),
      onCommand: {
        addListener: vi.fn<(listener: any) => void>((listener) => listeners.push(listener)),
      },
    }

    setupSidePanelMessageHandler({
      extensionBrowser: { sidePanel, commands } as any,
      registerMessageHandler: ((type: string, handler: (message: any) => unknown) => {
        handlers.set(type, handler)
      }) as any,
    })

    await expect(handlers.get("getSidePanelCommands")?.({})).resolves.toEqual([
      { name: SIDE_PANEL_COMMANDS.panel, shortcut: "⌥⇧S" },
    ])
    listeners[0]?.(SIDE_PANEL_COMMANDS.translate, commandTab)
    expect(sidePanel.open).toHaveBeenCalledWith({ windowId: 456 })
    expect(handlers.get("takeSidePanelTool")?.({ data: { windowId: 456 } })).toEqual({
      tool: "translate",
      via: "shortcut",
    })
  })
})

describe("a window that is not a browser window", () => {
  // Chrome's panel shows nothing in a popup window or an installed app's, and Brave's crashes.
  function setup(windowsAtStart: { id: number; type: string }[]) {
    const handlers = new Map<string, (message: any) => any>()
    const created: Array<(window: { id?: number; type?: string }) => void> = []
    const removed: Array<(windowId: number) => void> = []
    const commandListeners: Array<(command: string, tab?: { windowId?: number }) => void> = []
    const sidePanel = { open: vi.fn<(...args: any[]) => any>().mockResolvedValue(undefined) }
    const windows = {
      getAll: vi.fn<() => Promise<unknown[]>>().mockResolvedValue(windowsAtStart),
      get: vi.fn<(windowId: number) => Promise<{ id: number; type: string }>>(async (windowId) => ({
        id: windowId,
        type: windowsAtStart.find((window) => window.id === windowId)?.type ?? "normal",
      })),
      onCreated: { addListener: (listener: (typeof created)[number]) => created.push(listener) },
      onRemoved: { addListener: (listener: (typeof removed)[number]) => removed.push(listener) },
    }
    const commands = {
      getAll: vi.fn<() => Promise<unknown[]>>().mockResolvedValue([]),
      onCommand: { addListener: (listener: any) => commandListeners.push(listener) },
    }
    setupSidePanelMessageHandler({
      extensionBrowser: { sidePanel, windows, commands } as any,
      registerMessageHandler: ((type: string, handler: (message: any) => any) => {
        handlers.set(type, handler)
      }) as any,
    })
    const fromWindow = (windowId: number) => ({ sender: { tab: { id: 1, windowId } } })
    return { handlers, created, removed, commandListeners, sidePanel, fromWindow }
  }

  it("is not given the panel by the frog, and the page hears that it can't show it", async () => {
    const { handlers, sidePanel, fromWindow } = setup([
      { id: 1, type: "normal" },
      { id: 2, type: "popup" },
    ])
    await Promise.resolve()

    await expect(handlers.get("toggleSidePanel")?.(fromWindow(2))).resolves.toEqual({
      ok: false,
      reason: "toggle-failed",
    })
    expect(sidePanel.open).not.toHaveBeenCalled()
    await expect(handlers.get("getTabSidePanelSupport")?.(fromWindow(2))).resolves.toBe(
      "not-browser-window",
    )

    await expect(handlers.get("toggleSidePanel")?.(fromWindow(1))).resolves.toEqual({
      ok: true,
      action: "opened",
    })
    await expect(handlers.get("getTabSidePanelSupport")?.(fromWindow(1))).resolves.toBe("yes")
  })

  it("knows the windows opened later, and a shortcut there opens nothing", async () => {
    const { created, commandListeners, sidePanel } = setup([])
    created.forEach((listener) => listener({ id: 3, type: "app" }))

    commandListeners[0]?.(SIDE_PANEL_COMMANDS.translate, { windowId: 3 })
    await Promise.resolve()
    expect(sidePanel.open).not.toHaveBeenCalled()
  })

  it("lets a window it has not heard of open the panel, as when the click woke the worker", async () => {
    const { handlers, sidePanel, fromWindow } = setup([])

    await expect(handlers.get("toggleSidePanel")?.(fromWindow(9))).resolves.toEqual({
      ok: true,
      action: "opened",
    })
    expect(sidePanel.open).toHaveBeenCalledWith({ windowId: 9 })
  })

  it("tells a page the browser has no panel when it has no API", async () => {
    const handlers = new Map<string, (message: any) => any>()
    setupSidePanelMessageHandler({
      extensionBrowser: {} as any,
      registerMessageHandler: ((type: string, handler: (message: any) => any) => {
        handlers.set(type, handler)
      }) as any,
    })
    await expect(
      handlers.get("getTabSidePanelSupport")?.({ sender: { tab: { windowId: 1 } } }),
    ).resolves.toBe("no-side-panel")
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

  function setup(
    api: ReturnType<typeof getSidePanelApi>,
    startFollowUp = vi.fn<(...args: any[]) => Promise<string>>().mockResolvedValue("chat-1"),
  ) {
    const calls: string[] = []
    const toolRequests = createSidePanelToolRequests()
    const showConversation = vi.fn<(windowId: number, chatId: string) => Promise<void>>(
      async () => {
        calls.push("show")
      },
    )
    const notifyToolRequested = vi.fn<() => void>(() => calls.push("notify"))
    const onSent = vi.fn<(request: ChatFollowUpRequest, shown: boolean) => void>()
    const handle = createChatFollowUpHandler({
      getApi: () => api,
      windowState: createSidePanelWindowState(),
      toolRequests,
      notifyToolRequested,
      startFollowUp,
      showConversation,
      onSent,
    })
    return { handle, calls, toolRequests, showConversation, notifyToolRequested, onSent }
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
    const { handle, calls, toolRequests, showConversation, onSent } = setup(
      chromiumSidePanel(sidePanel),
      startFollowUp,
    )

    const result = handle(followUpMessage)
    expect(sidePanel.open).toHaveBeenCalledWith({ windowId: 456 })
    expect(startFollowUp).toHaveBeenCalledWith(followUpMessage.data, followUpMessage.sender.tab)
    // The panel is pointed at the conversation only once its question is saved in it.
    expect(showConversation).not.toHaveBeenCalled()

    started()
    await expect(result).resolves.toEqual({ ok: true, shown: true })
    expect(showConversation).toHaveBeenCalledWith(456, "chat-1")
    expect(calls).toEqual(["show", "notify"])
    expect(toolRequests.take(456)).toEqual({ tool: "chat", via: "follow_up" })
    expect(onSent).toHaveBeenCalledWith(followUpMessage.data, true)
  })

  it("still starts the conversation when Chrome won't open the panel, and says it isn't shown", async () => {
    const sidePanel = {
      open: vi.fn<(...args: any[]) => any>().mockRejectedValue(new Error("no user gesture")),
    }
    const { handle, showConversation, onSent } = setup(chromiumSidePanel(sidePanel))

    await expect(handle(followUpMessage)).resolves.toEqual({ ok: true, shown: false })
    expect(showConversation).toHaveBeenCalledWith(456, "chat-1")
    expect(onSent).toHaveBeenCalledWith(followUpMessage.data, false)
  })

  it("leaves Firefox's sidebar as it is: shown only when it is open already", async () => {
    const sidebarAction = {
      open: vi.fn<(...args: any[]) => any>(),
      isOpen: vi.fn<(...args: any[]) => Promise<boolean>>().mockResolvedValueOnce(false),
    }
    const closed = setup(firefoxSidebarAction(sidebarAction))

    await expect(closed.handle(followUpMessage)).resolves.toEqual({ ok: true, shown: false })
    expect(sidebarAction.isOpen).toHaveBeenCalledWith({ windowId: 456 })
    expect(sidebarAction.open).not.toHaveBeenCalled()
    // The answer waits in the conversation the sidebar opens on.
    expect(closed.showConversation).toHaveBeenCalledWith(456, "chat-1")

    sidebarAction.isOpen.mockResolvedValueOnce(true)
    const open = setup(firefoxSidebarAction(sidebarAction))
    await expect(open.handle(followUpMessage)).resolves.toEqual({ ok: true, shown: true })
  })

  it("fails without a window, and when the conversation can't be started", async () => {
    const sidePanel = { open: vi.fn<(...args: any[]) => any>().mockResolvedValue(undefined) }
    const noWindow = setup(chromiumSidePanel(sidePanel))
    await expect(noWindow.handle({ data: followUpMessage.data, sender: {} })).resolves.toEqual({
      ok: false,
    })
    expect(sidePanel.open).not.toHaveBeenCalled()

    const logs = captureLogs()
    const broken = setup(
      chromiumSidePanel(sidePanel),
      vi.fn<(...args: any[]) => Promise<string>>().mockRejectedValue(new Error("quota")),
    )
    await expect(broken.handle(followUpMessage)).resolves.toEqual({ ok: false })
    expect(broken.showConversation).not.toHaveBeenCalled()
    expect(broken.notifyToolRequested).not.toHaveBeenCalled()
    expect(broken.toolRequests.take(456)).toBeNull()
    expect(broken.onSent).not.toHaveBeenCalled()
    expect(logs).toContainEqual(
      logRecord("error", "Could not start the conversation of a follow-up"),
    )
  })
})

describe("Chat opened from annotation mode's pill", () => {
  const askMessage = { data: { count: 3 }, sender: { tab: { id: 123, windowId: 456 } } }

  function setup(
    api: ReturnType<typeof getSidePanelApi>,
    showConversation = vi.fn<(windowId: number, chatId: string) => Promise<void>>(async () => {}),
  ) {
    const calls: string[] = []
    const toolRequests = createSidePanelToolRequests()
    const show = vi.fn<(windowId: number, chatId: string) => Promise<void>>(
      async (windowId, chatId) => {
        await showConversation(windowId, chatId)
        calls.push("show")
      },
    )
    const notifyToolRequested = vi.fn<() => void>(() => calls.push("notify"))
    const onOpened = vi.fn<(count: number, shown: boolean) => void>()
    const handle = createChatHighlightsHandler({
      getApi: () => api,
      windowState: createSidePanelWindowState(),
      toolRequests,
      notifyToolRequested,
      showConversation: show,
      newChatId: () => "chat-new",
      onOpened,
    })
    return { handle, calls, toolRequests, showConversation: show, notifyToolRequested, onOpened }
  }

  it("opens Chrome's panel before anything is awaited, on a new conversation in Chat", async () => {
    const sidePanel = { open: vi.fn<(...args: any[]) => any>().mockResolvedValue(undefined) }
    const { handle, calls, toolRequests, showConversation, onOpened } = setup(
      chromiumSidePanel(sidePanel),
    )

    const result = handle(askMessage)
    expect(sidePanel.open).toHaveBeenCalledWith({ windowId: 456 })

    await expect(result).resolves.toEqual({ ok: true, shown: true })
    expect(showConversation).toHaveBeenCalledWith(456, "chat-new")
    expect(calls).toEqual(["show", "notify"])
    expect(toolRequests.take(456)).toEqual({ tool: "chat", via: "annotation" })
    expect(onOpened).toHaveBeenCalledWith(3, true)
  })

  it("still starts the conversation when Chrome won't open the panel, and says it isn't shown", async () => {
    const sidePanel = {
      open: vi.fn<(...args: any[]) => any>().mockRejectedValue(new Error("no user gesture")),
    }
    const { handle, showConversation, onOpened } = setup(chromiumSidePanel(sidePanel))

    await expect(handle(askMessage)).resolves.toEqual({ ok: true, shown: false })
    expect(showConversation).toHaveBeenCalledWith(456, "chat-new")
    expect(onOpened).toHaveBeenCalledWith(3, false)
  })

  it("leaves Firefox's sidebar as it is: shown only when it is open already", async () => {
    const sidebarAction = {
      open: vi.fn<(...args: any[]) => any>(),
      isOpen: vi.fn<(...args: any[]) => Promise<boolean>>().mockResolvedValueOnce(false),
    }
    const closed = setup(firefoxSidebarAction(sidebarAction))

    await expect(closed.handle(askMessage)).resolves.toEqual({ ok: true, shown: false })
    expect(sidebarAction.isOpen).toHaveBeenCalledWith({ windowId: 456 })
    expect(sidebarAction.open).not.toHaveBeenCalled()
    // The sidebar opens on the new conversation when the user opens it.
    expect(closed.showConversation).toHaveBeenCalledWith(456, "chat-new")

    sidebarAction.isOpen.mockResolvedValueOnce(true)
    const open = setup(firefoxSidebarAction(sidebarAction))
    await expect(open.handle(askMessage)).resolves.toEqual({ ok: true, shown: true })
  })

  it("counts what the page could not count as none", async () => {
    const sidePanel = { open: vi.fn<(...args: any[]) => any>().mockResolvedValue(undefined) }
    const { handle, onOpened } = setup(chromiumSidePanel(sidePanel))

    await handle({ ...askMessage, data: { count: -1 } })
    await handle({ ...askMessage, data: { count: 2.5 } })
    await handle({ ...askMessage, data: {} as { count: number } })
    expect(onOpened.mock.calls).toEqual([
      [0, true],
      [2, true],
      [0, true],
    ])
  })

  it("fails without a window, and when the conversation can't be started", async () => {
    const sidePanel = { open: vi.fn<(...args: any[]) => any>().mockResolvedValue(undefined) }
    const noWindow = setup(chromiumSidePanel(sidePanel))
    await expect(noWindow.handle({ data: askMessage.data, sender: {} })).resolves.toEqual({
      ok: false,
    })
    expect(sidePanel.open).not.toHaveBeenCalled()

    const logs = captureLogs()
    const broken = setup(
      chromiumSidePanel(sidePanel),
      vi
        .fn<(windowId: number, chatId: string) => Promise<void>>()
        .mockRejectedValue(new Error("quota")),
    )
    await expect(broken.handle(askMessage)).resolves.toEqual({ ok: false })
    expect(broken.notifyToolRequested).not.toHaveBeenCalled()
    expect(broken.toolRequests.take(456)).toBeNull()
    expect(broken.onOpened).not.toHaveBeenCalled()
    expect(logs).toContainEqual(
      logRecord("error", "Could not start a conversation for the page's highlights"),
    )
  })

  it("is what a page's message opens, pointing the window's panel at the new conversation", async () => {
    fakeBrowser.reset()
    const handlers = new Map<string, (message: any) => unknown>()
    const sidePanel = { open: vi.fn<(...args: any[]) => any>().mockResolvedValue(undefined) }
    const onHighlightsChatOpened = vi.fn<(count: number, shown: boolean) => void>()
    setupSidePanelMessageHandler({
      extensionBrowser: { sidePanel } as any,
      registerMessageHandler: ((type: string, handler: (message: any) => unknown) => {
        handlers.set(type, handler)
      }) as any,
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
