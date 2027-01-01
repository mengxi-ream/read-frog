import type { Config } from "@/types/config/config"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { browser, storage } from "#imports"
import { CONFIG_STORAGE_KEY } from "@/utils/constants/config"
import {
  MENU_ID_SELECTION_CUSTOM_ACTION_PREFIX,
  MENU_ID_SELECTION_READ_ALOUD,
  MENU_ID_SELECTION_TRANSLATE,
  MENU_ID_TRANSLATE,
  PICTURE_CONTEXT_MENU_ITEMS,
} from "@/utils/context-menu"
import { i18n } from "@/utils/i18n"
import { captureLogs, loggedError, logRecord } from "@/utils/logging/testing"
import { initializeContextMenu, registerContextMenuListeners } from "../context-menu"

// vi.mock factories run during the static imports above, before this module's
// own top-level code, so the mocks they return must be hoisted with them.
const { sendMessageMock, ensureInitializedConfigMock, messageListeners } = vi.hoisted(() => ({
  sendMessageMock: vi.fn<(...args: any[]) => any>(),
  ensureInitializedConfigMock: vi.fn<(...args: any[]) => any>(),
  messageListeners: new Map<string, (message: { data: any; sender?: any }) => unknown>(),
}))
const storageSetItemMock = vi.fn<(...args: any[]) => any>()
const pushToInPagePanelMock = vi.fn<(...args: any[]) => any>()
const inPagePanels = { push: pushToInPagePanelMock }
const contextMenuClickListeners: Array<(info: any, tab?: any) => Promise<void> | void> = []
const sessionStorageListeners: Array<
  (changes: Record<string, { newValue?: unknown }>) => Promise<void>
> = []

vi.mock("@/utils/message", () => ({
  sendMessage: sendMessageMock,
  onMessage: vi.fn<(...args: any[]) => any>(
    (type: string, listener: (message: { data: any; sender?: any }) => unknown) => {
      messageListeners.set(type, listener)
      return () => messageListeners.delete(type)
    },
  ),
}))

vi.mock("../config", () => ({
  ensureInitializedConfig: ensureInitializedConfigMock,
}))

vi.mock("@/env", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/env")>()
  return {
    env: { ...actual.env, WXT_OFFICIAL_SITE_ORIGINS: ["https://readfrog.app"] },
  }
})

function createConfig(enabled: boolean): Config {
  return {
    contextMenu: {
      enabled,
    },
    selectionToolbar: {
      builtInActions: {
        dictionary: {
          enabled: false,
          providerId: "read-frog-ai:gpt-6-luna",
        },
        sentenceAnalysis: {
          enabled: false,
          providerId: "read-frog-ai:gpt-6-luna",
        },
      },
      customActions: [],
    },
  } as unknown as Config
}

describe("background context menu", () => {
  beforeEach(() => {
    contextMenuClickListeners.length = 0
    sessionStorageListeners.length = 0
    vi.clearAllMocks()
    sendMessageMock.mockResolvedValue(undefined)

    browser.contextMenus.create = vi.fn<(...args: any[]) => any>()
    browser.contextMenus.removeAll = vi.fn<(...args: any[]) => any>().mockResolvedValue(undefined)
    browser.contextMenus.update = vi.fn<(...args: any[]) => any>().mockResolvedValue(undefined)
    browser.contextMenus.onClicked.addListener = vi.fn<(...args: any[]) => any>((listener) => {
      contextMenuClickListeners.push(listener as (info: any, tab?: any) => Promise<void> | void)
    })

    browser.tabs.query = vi.fn<(...args: any[]) => any>().mockResolvedValue([{ id: 1 }])
    browser.windows.getLastFocused = vi.fn<(...args: any[]) => any>().mockResolvedValue({ id: 3 })
    browser.runtime.getURL = vi.fn<(...args: any[]) => any>(
      (path: string) => `chrome-extension://read-frog${path}`,
    ) as typeof browser.runtime.getURL
    pushToInPagePanelMock.mockResolvedValue(undefined)
    browser.tabs.onActivated.addListener = vi.fn<(...args: any[]) => any>()
    browser.tabs.onUpdated.addListener = vi.fn<(...args: any[]) => any>()
    browser.storage.session.onChanged.addListener = vi.fn<(...args: any[]) => any>((listener) => {
      sessionStorageListeners.push(listener)
    })

    storage.watch = vi.fn<(...args: any[]) => any>()
    storage.getItem = vi.fn<(...args: any[]) => any>().mockResolvedValue({ enabled: true })
    storage.setItem = storageSetItemMock
    storageSetItemMock.mockResolvedValue(undefined)

    i18n.t = vi.fn<(...args: any[]) => any>(
      (key: string) =>
        ({
          "contextMenu.translate": "Translate",
          "contextMenu.translateSelection": 'Translate "%s"',
          "contextMenu.readAloudSelection": 'Read aloud "%s"',
          "contextMenu.showOriginal": "Show Original",
          "options.selectionToolbar.customActions.templates.dictionary.name": "Dictionary",
          "options.selectionToolbar.customActions.templates.sentenceAnalysis.name":
            "Sentence Analysis",
        })[key] ?? key,
    ) as typeof i18n.t
  })

  afterEach(() => {
    vi.unstubAllEnvs()
  })

  it("creates page and selection menu items when the context menu is enabled", async () => {
    ensureInitializedConfigMock.mockResolvedValue(createConfig(true))

    await initializeContextMenu()

    expect(browser.contextMenus.removeAll).toHaveBeenCalledOnce()
    expect(browser.contextMenus.create).toHaveBeenNthCalledWith(1, {
      id: MENU_ID_TRANSLATE,
      title: "Translate",
      contexts: ["page"],
    })
    expect(browser.contextMenus.create).toHaveBeenNthCalledWith(2, {
      id: MENU_ID_SELECTION_TRANSLATE,
      title: 'Translate "%s"',
      contexts: ["selection"],
    })
    expect(browser.contextMenus.create).toHaveBeenNthCalledWith(3, {
      id: MENU_ID_SELECTION_READ_ALOUD,
      title: 'Read aloud "%s"',
      contexts: ["selection"],
    })
    expect(browser.contextMenus.update).toHaveBeenCalledWith(MENU_ID_TRANSLATE, {
      title: "Show Original",
    })
  })

  it("creates custom action items inline for enabled custom actions", async () => {
    const config = createConfig(true)
    config.selectionToolbar.customActions = [
      { id: "dictionary", name: "Dictionary", enabled: true },
      { id: "disabled", name: "Disabled", enabled: false },
      { id: "rewrite", name: "Rewrite", enabled: true },
    ] as Config["selectionToolbar"]["customActions"]
    ensureInitializedConfigMock.mockResolvedValue(config)

    await initializeContextMenu()

    expect(browser.contextMenus.create).toHaveBeenNthCalledWith(4, {
      id: `${MENU_ID_SELECTION_CUSTOM_ACTION_PREFIX}dictionary`,
      title: "Dictionary",
      contexts: ["selection"],
    })
    expect(browser.contextMenus.create).toHaveBeenNthCalledWith(5, {
      id: `${MENU_ID_SELECTION_CUSTOM_ACTION_PREFIX}rewrite`,
      title: "Rewrite",
      contexts: ["selection"],
    })
  })

  it("creates the built-in Dictionary item when it is enabled", async () => {
    const config = createConfig(true)
    config.selectionToolbar.builtInActions.dictionary.enabled = true
    ensureInitializedConfigMock.mockResolvedValue(config)

    await initializeContextMenu()

    expect(browser.contextMenus.create).toHaveBeenNthCalledWith(4, {
      id: `${MENU_ID_SELECTION_CUSTOM_ACTION_PREFIX}default-dictionary`,
      title: "Dictionary",
      contexts: ["selection"],
    })
  })

  it("creates the built-in Sentence Analysis item after the Dictionary's", async () => {
    const config = createConfig(true)
    config.selectionToolbar.builtInActions.dictionary.enabled = true
    config.selectionToolbar.builtInActions.sentenceAnalysis.enabled = true
    ensureInitializedConfigMock.mockResolvedValue(config)

    await initializeContextMenu()

    expect(browser.contextMenus.create).toHaveBeenNthCalledWith(5, {
      id: `${MENU_ID_SELECTION_CUSTOM_ACTION_PREFIX}default-sentence-analysis`,
      title: "Sentence Analysis",
      contexts: ["selection"],
    })
  })

  it("removes menu items without recreating them when the context menu is disabled", async () => {
    ensureInitializedConfigMock.mockResolvedValue(createConfig(false))

    await initializeContextMenu()

    expect(browser.contextMenus.removeAll).toHaveBeenCalledOnce()
    expect(browser.contextMenus.create).not.toHaveBeenCalled()
    expect(browser.contextMenus.update).not.toHaveBeenCalled()
  })

  it("leaves the page item out while simple mode has page translation off", async () => {
    const config = createConfig(true)
    Object.assign(config, { pageTranslation: { enabled: false } })
    ensureInitializedConfigMock.mockResolvedValue(config)

    await initializeContextMenu()

    const createdIds = vi.mocked(browser.contextMenus.create).mock.calls.map(([item]) => item.id)
    expect(createdIds).toEqual([MENU_ID_SELECTION_TRANSLATE, MENU_ID_SELECTION_READ_ALOUD])
    expect(browser.contextMenus.update).not.toHaveBeenCalled()
  })

  it("leaves the actions out while simple mode has custom AI actions off", async () => {
    const config = createConfig(true)
    config.selectionToolbar.builtInActions.dictionary.enabled = true
    config.selectionToolbar.customActions = [
      { id: "rewrite", name: "Rewrite", enabled: true },
    ] as Config["selectionToolbar"]["customActions"]
    config.customActions = { enabled: false }
    ensureInitializedConfigMock.mockResolvedValue(config)

    await initializeContextMenu()

    const createdIds = vi.mocked(browser.contextMenus.create).mock.calls.map(([item]) => item.id)
    expect(createdIds).toEqual([
      MENU_ID_TRANSLATE,
      MENU_ID_SELECTION_TRANSLATE,
      MENU_ID_SELECTION_READ_ALOUD,
    ])
  })

  it("waits until the background is ready before rebuilding the menu on a config change", async () => {
    let configWatcher: ((config: Config) => Promise<void>) | undefined
    storage.watch = vi.fn<(...args: any[]) => any>((key, callback) => {
      if (key === `local:${CONFIG_STORAGE_KEY}`) configWatcher = callback
    })
    const { promise: ready, resolve: markReady } = Promise.withResolvers<void>()
    registerContextMenuListeners(() => ready, inPagePanels)
    if (!configWatcher) {
      throw new Error("Config watcher was not registered")
    }

    const rebuilt = configWatcher(createConfig(true))
    await Promise.resolve()
    expect(browser.contextMenus.removeAll).not.toHaveBeenCalled()

    markReady()
    await rebuilt
    expect(browser.contextMenus.create).toHaveBeenCalledWith({
      id: MENU_ID_TRANSLATE,
      title: "Translate",
      contexts: ["page"],
    })
  })

  it("records a scoped user refusal when the translate menu disables translation", async () => {
    registerContextMenuListeners(async () => {}, inPagePanels)

    const clickHandler = contextMenuClickListeners[0]
    if (!clickHandler) {
      throw new Error("Context menu click listener was not registered")
    }

    // storage.getItem defaults to { enabled: true }, so this click toggles off.
    await clickHandler(
      { menuItemId: MENU_ID_TRANSLATE },
      { id: 5, url: "https://example.com/articles/1" },
    )

    expect(storageSetItemMock).toHaveBeenCalledWith("session:translationState.5", {
      enabled: false,
      userDisabled: true,
      origin: "https://example.com",
    })
  })

  it("routes selection menu clicks to the matching tab and frame", async () => {
    registerContextMenuListeners(async () => {}, inPagePanels)

    const clickHandler = contextMenuClickListeners[0]
    if (!clickHandler) {
      throw new Error("Context menu click listener was not registered")
    }

    await clickHandler(
      {
        menuItemId: MENU_ID_SELECTION_TRANSLATE,
        selectionText: "Selected text",
        frameId: 7,
      },
      {
        id: 5,
      },
    )

    expect(sendMessageMock).toHaveBeenCalledWith(
      "openSelectionTranslationFromContextMenu",
      { selectionText: "Selected text" },
      { tabId: 5, frameId: 7 },
    )
  })

  it("routes read aloud menu clicks to the matching tab and frame", async () => {
    registerContextMenuListeners(async () => {}, inPagePanels)

    const clickHandler = contextMenuClickListeners[0]
    if (!clickHandler) {
      throw new Error("Context menu click listener was not registered")
    }

    await clickHandler(
      {
        menuItemId: MENU_ID_SELECTION_READ_ALOUD,
        selectionText: "Selected text",
        frameId: 4,
      },
      {
        id: 2,
      },
    )

    expect(sendMessageMock).toHaveBeenCalledWith(
      "readAloudSelectionFromContextMenu",
      { selectionText: "Selected text" },
      { tabId: 2, frameId: 4 },
    )
  })

  it("routes custom action menu clicks to the matching tab and frame", async () => {
    registerContextMenuListeners(async () => {}, inPagePanels)

    const clickHandler = contextMenuClickListeners[0]
    if (!clickHandler) {
      throw new Error("Context menu click listener was not registered")
    }

    await clickHandler(
      {
        menuItemId: `${MENU_ID_SELECTION_CUSTOM_ACTION_PREFIX}dictionary`,
        selectionText: "Selected text",
        frameId: 7,
      },
      {
        id: 5,
      },
    )

    expect(sendMessageMock).toHaveBeenCalledWith(
      "openSelectionCustomActionFromContextMenu",
      { actionId: "dictionary", selectionText: "Selected text" },
      { tabId: 5, frameId: 7 },
    )
  })

  it.each([
    [MENU_ID_SELECTION_TRANSLATE, "openSelectionTranslationFromContextMenu"],
    [MENU_ID_SELECTION_READ_ALOUD, "readAloudSelectionFromContextMenu"],
    [
      `${MENU_ID_SELECTION_CUSTOM_ACTION_PREFIX}dictionary`,
      "openSelectionCustomActionFromContextMenu",
    ],
  ])(
    "routes %s clicks in an ebook reader book section to the top frame",
    async (menuItemId, messageType) => {
      registerContextMenuListeners(async () => {}, inPagePanels)

      const clickHandler = contextMenuClickListeners[0]
      if (!clickHandler) {
        throw new Error("Context menu click listener was not registered")
      }

      // The reader relays the section's selections to the top frame's toolbar,
      // and the top frame is told so: it never saw this right-click.
      await clickHandler(
        {
          menuItemId,
          selectionText: "punched",
          frameId: 7,
          frameUrl: "blob:https://readfrog.app/0f8e0c55-3c3c-4a6c-9a51-7d5a3b0b6c11",
          pageUrl: "https://readfrog.app/ebooks/book-1",
        },
        { id: 5 },
      )

      expect(sendMessageMock).toHaveBeenCalledWith(
        messageType,
        expect.objectContaining({ selectionText: "punched", fromEbookSection: true }),
        { tabId: 5, frameId: 0 },
      )
    },
  )

  // Chrome describes its own side panel as a tab whose id is TAB_ID_NONE: it is in no tab.
  const browserPanelTab = { id: -1, windowId: -1 }
  const browserPanelMenu = { frameId: 0, pageUrl: "chrome-extension://read-frog/sidepanel.html" }

  // What each selection item picked in a side panel asks the panel for.
  const panelMenuItems = [
    [MENU_ID_SELECTION_READ_ALOUD, { kind: "readAloud", selectionText: "日本語の文" }],
    [MENU_ID_SELECTION_TRANSLATE, { kind: "translate", selectionText: "日本語の文" }],
    [
      `${MENU_ID_SELECTION_CUSTOM_ACTION_PREFIX}dictionary`,
      { kind: "customAction", actionId: "dictionary", selectionText: "日本語の文" },
    ],
  ] as const

  it.each(panelMenuItems)(
    "hands %s in the browser's own side panel to the panel right-clicked, in whichever window",
    async (menuItemId, action) => {
      registerContextMenuListeners(async () => {}, inPagePanels)
      // On macOS a right-click in a window behind the focused one leaves the focus there (3).
      messageListeners.get("sidePanelMenuOpened")!({ data: { windowId: 7 } })

      await contextMenuClickListeners[0]!(
        { menuItemId, selectionText: " 日本語の文 ", ...browserPanelMenu },
        browserPanelTab,
      )

      expect(sendMessageMock).toHaveBeenCalledExactlyOnceWith("sidePanelMenuAction", {
        windowId: 7,
        action,
      })
      expect(pushToInPagePanelMock).not.toHaveBeenCalled()
    },
  )

  it("takes a panel's right-click for its own menu only, and the focused window's panel without one", async () => {
    registerContextMenuListeners(async () => {}, inPagePanels)
    const pickRead = () =>
      contextMenuClickListeners[0]!(
        { menuItemId: MENU_ID_SELECTION_READ_ALOUD, selectionText: "文", ...browserPanelMenu },
        browserPanelTab,
      )

    messageListeners.get("sidePanelMenuOpened")!({ data: { windowId: 7 } })
    await pickRead()
    // A menu whose panel's word never came: the background started anew while it was open.
    await pickRead()

    expect(sendMessageMock.mock.calls.map(([, data]) => data.windowId)).toEqual([7, 3])
  })

  it.each(panelMenuItems)(
    "hands %s in the side panel in a page to that tab's panel",
    async (menuItemId, action) => {
      registerContextMenuListeners(async () => {}, inPagePanels)

      await contextMenuClickListeners[0]!(
        {
          menuItemId,
          selectionText: "日本語の文",
          frameId: 9,
          frameUrl: "chrome-extension://read-frog/in-page-panel.html",
          pageUrl: "https://example.com/article",
        },
        { id: 5, windowId: 2 },
      )

      expect(pushToInPagePanelMock).toHaveBeenCalledExactlyOnceWith(5, {
        kind: "menuAction",
        action,
      })
      expect(sendMessageMock).not.toHaveBeenCalled()
    },
  )

  it("sends the page's Translate picked in the browser's own side panel nowhere", async () => {
    registerContextMenuListeners(async () => {}, inPagePanels)

    await contextMenuClickListeners[0]!(
      { menuItemId: MENU_ID_TRANSLATE, ...browserPanelMenu },
      browserPanelTab,
    )

    expect(sendMessageMock).not.toHaveBeenCalled()
    expect(storageSetItemMock).not.toHaveBeenCalled()
  })

  it("keeps selection menu clicks in another site's blob: frame in that frame", async () => {
    registerContextMenuListeners(async () => {}, inPagePanels)

    const clickHandler = contextMenuClickListeners[0]
    if (!clickHandler) {
      throw new Error("Context menu click listener was not registered")
    }

    await clickHandler(
      {
        menuItemId: MENU_ID_SELECTION_TRANSLATE,
        selectionText: "Selected text",
        frameId: 7,
        frameUrl: "blob:https://example.com/0f8e0c55-3c3c-4a6c-9a51-7d5a3b0b6c11",
      },
      { id: 5 },
    )

    expect(sendMessageMock).toHaveBeenCalledWith(
      "openSelectionTranslationFromContextMenu",
      { selectionText: "Selected text" },
      { tabId: 5, frameId: 7 },
    )
  })

  it("tells a page that still loads again of the picture picked in it, but not the next page", async () => {
    vi.useFakeTimers()
    try {
      const tab = { id: 5, url: "https://site.example/" }
      const nextUrl = vi.fn<() => string>(() => tab.url)
      browser.tabs.get = vi.fn<(...args: any[]) => any>(async () => ({ ...tab, url: nextUrl() }))
      sendMessageMock.mockRejectedValue(new Error("Receiving end does not exist."))
      registerContextMenuListeners(async () => {}, inPagePanels)
      const pick = () =>
        contextMenuClickListeners[0]!(
          { menuItemId: PICTURE_CONTEXT_MENU_ITEMS[0].id, srcUrl: "https://site.example/a.png" },
          tab,
        )
      await pick()
      await vi.advanceTimersByTimeAsync(600)
      expect(sendMessageMock.mock.calls.length).toBeGreaterThan(1)
      sendMessageMock.mockReset().mockResolvedValue(undefined)
      await vi.advanceTimersByTimeAsync(2000)
      expect(sendMessageMock).toHaveBeenCalledExactlyOnceWith(
        "translatePictureFromContextMenu",
        { kind: "standard", address: "https://site.example/a.png", inFrame: false },
        { tabId: 5, frameId: 0 },
      )

      sendMessageMock.mockReset().mockRejectedValue(new Error("Receiving end does not exist."))
      await pick()
      nextUrl.mockReturnValue("https://site.example/next")
      await vi.advanceTimersByTimeAsync(2000)
      expect(sendMessageMock).toHaveBeenCalledOnce()
    } finally {
      vi.useRealTimers()
    }
  })

  it("logs a warning when the clicked tab has no content script to receive the action", async () => {
    const noReceiver = new Error("Could not establish connection. Receiving end does not exist.")
    sendMessageMock.mockRejectedValue(noReceiver)
    const logs = captureLogs()
    registerContextMenuListeners(async () => {}, inPagePanels)

    const clickHandler = contextMenuClickListeners[0]
    if (!clickHandler) {
      throw new Error("Context menu click listener was not registered")
    }

    const tab = { id: 5, url: "chrome://version/" }
    // storage.getItem defaults to { enabled: true }, so this click toggles off
    // and sends both the state change and the toggle request.
    await clickHandler({ menuItemId: MENU_ID_TRANSLATE }, tab)
    await clickHandler({ menuItemId: MENU_ID_SELECTION_TRANSLATE, selectionText: "Text" }, tab)
    await clickHandler({ menuItemId: MENU_ID_SELECTION_READ_ALOUD, selectionText: "Text" }, tab)
    await clickHandler(
      { menuItemId: `${MENU_ID_SELECTION_CUSTOM_ACTION_PREFIX}action-1`, selectionText: "Text" },
      tab,
    )
    // The sends are not awaited, so let their rejections reach the handlers.
    await Promise.resolve()

    expect(sendMessageMock).toHaveBeenCalledTimes(5)
    expect(logs).toHaveLength(5)
    expect(logs).toContainEqual(
      logRecord("warn", "Failed to deliver context menu action to the tab", {
        error: loggedError(noReceiver.message),
      }),
    )
  })

  it("has the items for pictures follow the page in front, whichever tab an event is of", async () => {
    vi.stubEnv("BROWSER", "chrome")
    const config = createConfig(true)
    Object.assign(config, { imageTranslation: { enabled: true } })
    ensureInitializedConfigMock.mockResolvedValue(config)
    const news = { id: 1, url: "https://news.example/" }
    const reader = { id: 2, url: "https://manga.example/chapter" }
    const kept = new Map<string, unknown>([
      ["local:mangaAccess", { allowed: true, session: null, askedAt: 1 }],
    ])
    storage.getItem = vi.fn<(...args: any[]) => any>(async (key: string) => kept.get(key) ?? null)
    storage.setItem = vi.fn<(...args: any[]) => any>(async (key: string, value: unknown) => {
      kept.set(key, value)
    })
    storage.removeItem = vi.fn<(...args: any[]) => any>(async (key: string) => {
      kept.delete(key)
    })
    browser.windows.onFocusChanged.addListener = vi.fn<(...args: any[]) => any>()
    registerContextMenuListeners(async () => {}, inPagePanels)
    const heard = (event: { addListener: unknown }) =>
      (event.addListener as ReturnType<typeof vi.fn>).mock.calls[0]![0] as (
        ...args: unknown[]
      ) => Promise<void>
    const isShown = () =>
      vi
        .mocked(browser.contextMenus.update)
        .mock.calls.findLast(([id]) => id === PICTURE_CONTEXT_MENU_ITEMS[0].id)?.[1].visible
    /** The reader's page says whether manga translation is on in it. */
    const say = async (on: boolean) => {
      await messageListeners.get("mangaPageChanged")!({ data: { on }, sender: { tab: reader } })
      await getSessionStorageListener()({ "mangaPage.2": {} })
    }

    browser.tabs.query = vi.fn<(...args: any[]) => any>().mockResolvedValue([news])
    await initializeContextMenu()
    expect(isShown()).toBe(true)
    await say(true)
    expect(isShown()).toBe(true)

    browser.tabs.query = vi.fn<(...args: any[]) => any>().mockResolvedValue([reader])
    await heard(browser.windows.onFocusChanged)(2)
    expect(isShown()).toBe(false)
    await heard(browser.tabs.onUpdated)(news.id, { status: "complete" }, news)
    expect(isShown()).toBe(false)

    // The tab went on to a page of the same site without a chapter in it. What is read of the tab
    // before that is no news any more, however late it comes.
    const { promise: late, resolve } = Promise.withResolvers<unknown[]>()
    vi.mocked(browser.tabs.query).mockImplementationOnce(() => late as never)
    const stale = heard(browser.windows.onFocusChanged)(2)
    await say(false)
    expect(isShown()).toBe(true)
    kept.set("session:mangaPage.2", true)
    resolve([reader])
    await stale
    expect(isShown()).toBe(true)

    // Before Chrome 123 the browser gives no promise back.
    vi.mocked(browser.contextMenus.update).mockClear().mockReturnValue(undefined)
    await heard(browser.windows.onFocusChanged)(2)
    expect(vi.mocked(browser.contextMenus.update).mock.calls.map(([id]) => id)).toEqual(
      PICTURE_CONTEXT_MENU_ITEMS.map(({ id }) => id),
    )
  })

  function getSessionStorageListener() {
    const listener = sessionStorageListeners[0]
    if (!listener) {
      throw new Error("storage.session.onChanged listener was not registered")
    }
    return listener
  }

  it("reads the active tab to title the page item", async () => {
    vi.stubEnv("BROWSER", "chrome")
    ensureInitializedConfigMock.mockResolvedValue(createConfig(true))
    registerContextMenuListeners(async () => {}, inPagePanels)

    await initializeContextMenu()
    await getSessionStorageListener()({ "translationState.1": { newValue: { enabled: false } } })

    expect(browser.tabs.query).toHaveBeenNthCalledWith(1, { active: true, currentWindow: true })
    expect(browser.tabs.query).toHaveBeenNthCalledWith(2, { active: true, currentWindow: true })
    expect(browser.contextMenus.update).toHaveBeenLastCalledWith(MENU_ID_TRANSLATE, {
      title: "Translate",
    })
  })

  // Both run unasked: when the menu is built, and when any tab's translation
  // changes. Safari would put its website access dialog up for an active tab on
  // a site it hasn't allowed.
  it("in Safari, reads the active tab only among tabs it may access", async () => {
    vi.stubEnv("BROWSER", "safari")
    ensureInitializedConfigMock.mockResolvedValue(createConfig(true))
    // The active tab is on a site Safari hasn't allowed, so the query leaves it out.
    browser.tabs.query = vi.fn<(...args: any[]) => any>().mockResolvedValue([])
    registerContextMenuListeners(async () => {}, inPagePanels)

    await initializeContextMenu()
    await getSessionStorageListener()({ "translationState.1": { newValue: { enabled: true } } })

    const query = { active: true, currentWindow: true, url: "*://*/*" }
    expect(browser.tabs.query).toHaveBeenNthCalledWith(1, query)
    expect(browser.tabs.query).toHaveBeenNthCalledWith(2, query)
    expect(browser.contextMenus.update).not.toHaveBeenCalled()
  })
})
