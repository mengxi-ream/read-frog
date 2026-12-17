import type { browser } from "#imports"
import type { ChatFollowUpTab } from "./chat/follow-up"
import type { SidePanelToolId, SidePanelToolRequest } from "@/entrypoints/sidepanel/tools"
import type {
  ChatFollowUpRequest,
  ChatFollowUpResult,
  ChatHighlightsOpenResult,
} from "@/utils/chat/types"
import type { onMessage } from "@/utils/message"
import { storage } from "#imports"
import { sidePanelChatKey } from "@/utils/chat/current-conversation"
import { SIDE_PANEL_COMMANDS } from "@/utils/constants/side-panel-commands"
import { getRandomUUID } from "@/utils/crypto-polyfill"
import { createLogger } from "@/utils/logging/logger"

const log = createLogger("background/side-panel")

interface ChromiumSidePanelApi {
  close?: (options: { windowId: number }) => Promise<void> | void
  open: (options: { windowId: number }) => Promise<void> | void
  setOptions?: (options: {
    enabled?: boolean
    path?: string
    tabId?: number
  }) => Promise<void> | void
  onClosed?: SidePanelEvent<SidePanelStateInfo>
  onOpened?: SidePanelEvent<SidePanelStateInfo>
}

interface FirefoxSidebarActionApi {
  close?: () => Promise<void> | void
  isOpen?: (details: { windowId?: number }) => Promise<boolean>
  open?: () => Promise<void> | void
  toggle?: () => Promise<void> | void
}

type BrowserSidePanelApi =
  | { kind: "chromium-side-panel"; api: ChromiumSidePanelApi }
  | { kind: "firefox-sidebar-action"; api: FirefoxSidebarActionApi }

interface SidePanelEvent<TInfo> {
  addListener: (callback: (info: TInfo) => void) => void
}

interface SidePanelStateInfo {
  windowId?: number
}

interface ToggleSidePanelMessage {
  data?: {
    source?: "content-script" | "extension-user-action"
  }
  sender?: {
    tab?: {
      id?: number
      windowId?: number
    }
  }
}

type ToggleSidePanelResult =
  | { ok: true; action: "opened" | "closed" }
  | {
      ok: false
      reason: "missing-window" | "unsupported" | "toggle-failed" | "requires-extension-user-action"
    }

/** Where the windows with an open panel are kept for the next service worker. */
export interface SidePanelWindowStore {
  load: () => Promise<number[]>
  save: (windowIds: number[]) => void
}

/**
 * The windows whose panel is open, from the panel's own events. Chrome stops an idle service
 * worker after about 30 seconds, and the next one hears no event for a panel left open, so
 * with a `store` the record outlives the worker. A worker that the toggle itself woke has not
 * read it back yet: `openAtStart` is what the last one knew.
 */
export function createSidePanelWindowState(store?: SidePanelWindowStore) {
  const activeWindowIds = new Set<number>()
  const changed = new Set<number>()
  let loaded = !store
  const openAtStart: Promise<ReadonlySet<number>> = store
    ? store
        .load()
        .catch((error: unknown) => {
          log.warn("Failed to read which side panels are open", { error })
          return []
        })
        .then((windowIds) => {
          for (const windowId of windowIds) {
            if (!changed.has(windowId)) activeWindowIds.add(windowId)
          }
          loaded = true
          return new Set(windowIds)
        })
    : Promise.resolve(new Set<number>())

  const set = (windowId: number, open: boolean) => {
    changed.add(windowId)
    if (open) activeWindowIds.add(windowId)
    else activeWindowIds.delete(windowId)
    // After the load, so the last worker's windows are in what is saved.
    if (store) void openAtStart.then(() => store.save([...activeWindowIds]))
  }

  return {
    isOpen(windowId: number) {
      return activeWindowIds.has(windowId)
    },
    isLoaded() {
      return loaded
    },
    openAtStart,
    markClosed(info: SidePanelStateInfo) {
      if (typeof info.windowId === "number") set(info.windowId, false)
    },
    markOpened(info: SidePanelStateInfo) {
      if (typeof info.windowId === "number") set(info.windowId, true)
    },
  }
}

function getToggleSource(message: ToggleSidePanelMessage) {
  return message.data?.source ?? "content-script"
}

function toChromiumSidePanelApi(
  api: Partial<ChromiumSidePanelApi> | undefined,
): BrowserSidePanelApi | null {
  if (typeof api?.open !== "function") {
    return null
  }

  return {
    kind: "chromium-side-panel",
    api: api as ChromiumSidePanelApi,
  }
}

function toFirefoxSidebarActionApi(
  api: Partial<FirefoxSidebarActionApi> | undefined,
): BrowserSidePanelApi | null {
  if (typeof api?.open !== "function" && typeof api?.toggle !== "function") {
    return null
  }

  return {
    kind: "firefox-sidebar-action",
    api,
  }
}

interface WindowInfo {
  id?: number
  type?: string
}

interface WindowsApi {
  getAll: () => Promise<WindowInfo[]>
  onCreated: { addListener: (callback: (window: WindowInfo) => void) => void }
  onRemoved: { addListener: (callback: (windowId: number) => void) => void }
}

/**
 * The type of each window, kept as windows open and close, so `sidePanel.open()` can be refused
 * for one that is not a normal browser window without awaiting anything first. Chrome's panel
 * shows nothing in a popup window or an installed app's, and Brave's crashes the whole browser
 * (brave/brave-browser#59256). A window this worker has not heard of yet, as when the click woke
 * it, counts as normal: the page asked about its own window when it loaded
 * (`getTabSidePanelSupport`), and keeps the click away from the panel where it can't show.
 */
export function createWindowTypes(windows: WindowsApi | undefined) {
  const types = new Map<number, string>()
  const note = (window: WindowInfo) => {
    if (typeof window.id === "number" && window.type) types.set(window.id, window.type)
  }
  windows?.onCreated.addListener(note)
  windows?.onRemoved.addListener((windowId) => types.delete(windowId))
  windows?.getAll().then(
    (all) => all.forEach(note),
    (error: unknown) => log.warn("Failed to read the windows' types", { error }),
  )
  return {
    isBrowserWindow: (windowId: number) => (types.get(windowId) ?? "normal") === "normal",
  }
}

/** The side panel API, with `open()` refused for a window that is not a normal browser window. */
export function onlyInBrowserWindows(
  sidePanel: BrowserSidePanelApi | null,
  isBrowserWindow: (windowId: number) => boolean,
): BrowserSidePanelApi | null {
  if (sidePanel?.kind !== "chromium-side-panel") return sidePanel
  const { api } = sidePanel
  return {
    kind: "chromium-side-panel",
    api: {
      open: (options) =>
        isBrowserWindow(options.windowId)
          ? api.open(options)
          : Promise.reject(
              new Error("The window is not a browser window, which has no side panel"),
            ),
      close: api.close?.bind(api),
      setOptions: api.setOptions?.bind(api),
      onOpened: api.onOpened,
      onClosed: api.onClosed,
    },
  }
}

export function getSidePanelApi(extensionBrowser: typeof browser): BrowserSidePanelApi | null {
  const browserWithSidePanel = extensionBrowser
  if (typeof browserWithSidePanel.sidePanel?.open === "function") {
    return toChromiumSidePanelApi(browserWithSidePanel.sidePanel)
  }

  const globalWithChrome = globalThis as typeof globalThis & {
    chrome?: { sidePanel?: Partial<ChromiumSidePanelApi> }
  }
  if (typeof globalWithChrome.chrome?.sidePanel?.open === "function") {
    return toChromiumSidePanelApi(globalWithChrome.chrome.sidePanel)
  }

  const browserWithSidebarAction = extensionBrowser as typeof extensionBrowser & {
    sidebarAction?: Partial<FirefoxSidebarActionApi>
  }
  const sidebarAction = toFirefoxSidebarActionApi(browserWithSidebarAction.sidebarAction)
  if (sidebarAction) {
    return sidebarAction
  }

  const globalWithBrowser = globalThis as typeof globalThis & {
    browser?: { sidebarAction?: Partial<FirefoxSidebarActionApi> }
  }
  const globalSidebarAction = toFirefoxSidebarActionApi(globalWithBrowser.browser?.sidebarAction)
  if (globalSidebarAction) {
    return globalSidebarAction
  }

  return null
}

function toggleFirefoxSidebarAction({
  api,
  source,
}: {
  api: FirefoxSidebarActionApi
  source: ReturnType<typeof getToggleSource>
}): Promise<ToggleSidePanelResult> {
  if (source !== "extension-user-action") {
    log.warn("Firefox sidebar requires an extension user action")
    return Promise.resolve({ ok: false, reason: "requires-extension-user-action" } as const)
  }

  const openSidebar =
    typeof api.open === "function"
      ? () => api.open?.()
      : typeof api.toggle === "function"
        ? () => api.toggle?.()
        : null
  if (!openSidebar) {
    log.warn("Firefox sidebar open API is unavailable in this browser")
    return Promise.resolve({ ok: false, reason: "unsupported" } as const)
  }

  try {
    const openResult = openSidebar()
    return Promise.resolve(openResult)
      .then(() => ({ ok: true, action: "opened" }) as const)
      .catch((error) => {
        log.error("Failed to open Firefox sidebar", { error })
        return { ok: false, reason: "toggle-failed" } as const
      })
  } catch (error) {
    log.error("Failed to open Firefox sidebar", { error })
    return Promise.resolve({ ok: false, reason: "toggle-failed" } as const)
  }
}

export function createToggleSidePanelHandler({
  getApi,
  windowState = createSidePanelWindowState(),
}: {
  getApi: () => BrowserSidePanelApi | null
  windowState?: ReturnType<typeof createSidePanelWindowState>
}) {
  return (message: ToggleSidePanelMessage): Promise<ToggleSidePanelResult> => {
    const browserSidePanel = getApi()
    if (!browserSidePanel) {
      log.warn("Side panel API is unavailable in this browser")
      return Promise.resolve({ ok: false, reason: "unsupported" } as const)
    }

    if (browserSidePanel.kind === "firefox-sidebar-action") {
      return toggleFirefoxSidebarAction({
        api: browserSidePanel.api,
        source: getToggleSource(message),
      })
    }

    const windowId = message.sender?.tab?.windowId
    if (typeof windowId !== "number") {
      log.warn("Cannot toggle side panel without a sender window", { sender: message.sender })
      return Promise.resolve({ ok: false, reason: "missing-window" } as const)
    }

    const sidePanel = browserSidePanel.api
    const close = (): Promise<ToggleSidePanelResult> => {
      if (typeof sidePanel.close !== "function") {
        log.warn("Side panel close API is unavailable in this browser")
        return Promise.resolve({ ok: false, reason: "unsupported" } as const)
      }
      try {
        return Promise.resolve(sidePanel.close({ windowId }))
          .then(() => {
            windowState.markClosed({ windowId })
            return { ok: true, action: "closed" } as const
          })
          .catch((error) => {
            windowState.markClosed({ windowId })
            log.error("Failed to close side panel", { error })
            return { ok: false, reason: "toggle-failed" } as const
          })
      } catch (error) {
        windowState.markClosed({ windowId })
        log.error("Failed to close side panel", { error })
        return Promise.resolve({ ok: false, reason: "toggle-failed" } as const)
      }
    }

    // Before Chrome 141 there is no close(), nor an event when the user closes the panel: opening
    // it again is all the toggle can do, and it reopens one closed with the panel's own button.
    const canClose = typeof sidePanel.close === "function"
    if (canClose && windowState.isOpen(windowId)) return close()

    const knownClosed = !canClose || windowState.isLoaded()
    try {
      // Chrome requires sidePanel.open() to run directly in the user-gesture
      // task. Do not await other async APIs before this call.
      const openResult = sidePanel.open({ windowId })
      return Promise.resolve(openResult)
        .then(async () => {
          windowState.markOpened({ windowId })
          // A worker this toggle woke can't tell yet whether the panel was open already, and
          // opening an open panel does nothing: close it if the last worker had it open.
          if (!knownClosed && (await windowState.openAtStart).has(windowId)) return await close()
          return { ok: true, action: "opened" } as const
        })
        .catch((error) => {
          log.error("Failed to open side panel", { error })
          return { ok: false, reason: "toggle-failed" } as const
        })
    } catch (error) {
      log.error("Failed to open side panel", { error })
      return Promise.resolve({ ok: false, reason: "toggle-failed" } as const)
    }
  }
}

export async function syncSidePanelEnabled({
  extensionBrowser,
  enabled,
}: {
  extensionBrowser: typeof browser
  enabled: boolean
}): Promise<void> {
  const sidePanel = getSidePanelApi(extensionBrowser)
  if (sidePanel?.kind !== "chromium-side-panel" || typeof sidePanel.api.setOptions !== "function") {
    return
  }

  try {
    await sidePanel.api.setOptions({ enabled })
  } catch (error) {
    log.warn("Failed to sync side panel enabled state", { enabled, error })
  }
}

interface CommandTab {
  windowId?: number
}

/** In `storage.session`: the windows whose panel is open, for the next service worker. */
const OPEN_WINDOWS_KEY = "sidePanelOpenWindowIds"

/** Long enough for a panel to load and ask, short enough not to steer a later opening. */
const TOOL_REQUEST_TTL_MS = 10_000

/**
 * The tool the panel was asked to show: by a shortcut, by a question asked under a selection
 * toolbar card, which Chat answers, or by annotation mode's Ask Chat. The panel takes it when it
 * loads, or at once when it is already open and told so; only the panel of the window the
 * request came from.
 */
export function createSidePanelToolRequests(now: () => number = Date.now) {
  let request: (SidePanelToolRequest & { windowId: number | undefined; at: number }) | null = null

  return {
    request(
      tool: SidePanelToolId,
      windowId: number | undefined,
      via: SidePanelToolRequest["via"] = "shortcut",
    ) {
      request = { tool, via, windowId, at: now() }
    },
    take(windowId: number): SidePanelToolRequest | null {
      if (!request || now() - request.at > TOOL_REQUEST_TTL_MS) {
        request = null
        return null
      }
      if (request.windowId !== undefined && request.windowId !== windowId) return null
      const { tool, via } = request
      request = null
      return { tool, via }
    },
  }
}

function openFirefoxSidebarFromCommand(api: FirefoxSidebarActionApi, toggle: boolean) {
  const run =
    toggle && typeof api.toggle === "function"
      ? () => api.toggle?.()
      : typeof api.open === "function"
        ? () => api.open?.()
        : null
  if (!run) {
    log.warn("Firefox sidebar open API is unavailable in this browser")
    return
  }
  try {
    Promise.resolve(run()).catch((error) => {
      log.error("Failed to open Firefox sidebar from a shortcut", { error })
    })
  } catch (error) {
    log.error("Failed to open Firefox sidebar from a shortcut", { error })
  }
}

/**
 * Runs the side panel's keyboard shortcuts. The panel opens before anything is awaited: Chrome
 * and Firefox both count the key press as the user's only while this listener runs.
 */
export function createSidePanelCommandHandler({
  getApi,
  windowState,
  toolRequests,
  notifyToolRequested,
}: {
  getApi: () => BrowserSidePanelApi | null
  windowState: ReturnType<typeof createSidePanelWindowState>
  toolRequests: ReturnType<typeof createSidePanelToolRequests>
  notifyToolRequested: () => void
}) {
  const toggle = createToggleSidePanelHandler({ getApi, windowState })

  return (command: string, tab: CommandTab | undefined): void => {
    if (command !== SIDE_PANEL_COMMANDS.panel && command !== SIDE_PANEL_COMMANDS.translate) return
    const browserSidePanel = getApi()
    if (!browserSidePanel) {
      log.warn("Side panel API is unavailable in this browser")
      return
    }

    if (command === SIDE_PANEL_COMMANDS.panel) {
      if (browserSidePanel.kind === "firefox-sidebar-action") {
        openFirefoxSidebarFromCommand(browserSidePanel.api, true)
      } else {
        void toggle({ data: { source: "extension-user-action" }, sender: { tab } })
      }
      return
    }

    toolRequests.request("translate", tab?.windowId)
    if (browserSidePanel.kind === "firefox-sidebar-action") {
      openFirefoxSidebarFromCommand(browserSidePanel.api, false)
    } else {
      const windowId = tab?.windowId
      if (typeof windowId !== "number") {
        log.warn("Cannot open the side panel without the shortcut's window")
        return
      }
      try {
        Promise.resolve(browserSidePanel.api.open({ windowId })).then(
          () => windowState.markOpened({ windowId }),
          (error) => log.error("Failed to open side panel from a shortcut", { error }),
        )
      } catch (error) {
        log.error("Failed to open side panel from a shortcut", { error })
      }
    }
    // A panel that is already open shows Translate now; one that is opening asks as it loads.
    notifyToolRequested()
  }
}

interface ChatFollowUpMessage {
  data: ChatFollowUpRequest
  sender?: { tab?: ChatFollowUpTab & { windowId?: number } }
}

interface ChatHighlightsMessage {
  data: { count: number }
  sender?: { tab?: { windowId?: number } }
}

/** Opens Chrome's or Edge's panel for Chat, and says whether it is open. */
function openChromiumPanel(
  api: ChromiumSidePanelApi,
  windowId: number,
  windowState: ReturnType<typeof createSidePanelWindowState>,
): Promise<boolean> {
  try {
    return Promise.resolve(api.open({ windowId })).then(
      () => {
        windowState.markOpened({ windowId })
        return true
      },
      (error: unknown) => {
        log.warn("Could not open the side panel for Chat", { error })
        return false
      },
    )
  } catch (error) {
    log.warn("Could not open the side panel for Chat", { error })
    return Promise.resolve(false)
  }
}

/** Whether this extension's sidebar is open in the window: Firefox won't open it for a page. */
function isFirefoxSidebarOpen(api: FirefoxSidebarActionApi, windowId: number): Promise<boolean> {
  if (typeof api.isOpen !== "function") return Promise.resolve(false)
  try {
    return Promise.resolve(api.isOpen({ windowId })).then(
      (open) => open,
      () => false,
    )
  } catch {
    return Promise.resolve(false)
  }
}

/**
 * Opens the window's panel for Chat, as a page asked: Chrome's and Edge's at
 * once, which they allow only while the page's click or key is being handled,
 * so before anything is awaited. Firefox opens its sidebar only from the
 * extension's own buttons, menus and shortcuts: there this only says whether
 * it is open already. Resolves with whether the panel shows Chat now.
 */
function showPanelForChat(
  browserSidePanel: BrowserSidePanelApi,
  windowId: number,
  windowState: ReturnType<typeof createSidePanelWindowState>,
): Promise<boolean> {
  return browserSidePanel.kind === "chromium-side-panel"
    ? openChromiumPanel(browserSidePanel.api, windowId, windowState)
    : isFirefoxSidebarOpen(browserSidePanel.api, windowId)
}

/**
 * Takes a question asked under a selection toolbar card to Chat: starts its
 * conversation, points the window's panel at it and has the panel show Chat.
 * Chrome and Edge open the panel only while the press that sent the question
 * is being handled, so it is opened before anything is awaited, as the
 * floating button's toggle does. Firefox opens its sidebar only from the
 * extension's own buttons, menus and shortcuts: there the answer waits in the
 * conversation the sidebar opens on, unless the sidebar is open already.
 */
export function createChatFollowUpHandler({
  getApi,
  windowState,
  toolRequests,
  notifyToolRequested,
  startFollowUp,
  showConversation,
  onSent = () => {},
}: {
  getApi: () => BrowserSidePanelApi | null
  windowState: ReturnType<typeof createSidePanelWindowState>
  toolRequests: ReturnType<typeof createSidePanelToolRequests>
  notifyToolRequested: () => void
  startFollowUp: (request: ChatFollowUpRequest, tab: ChatFollowUpTab | undefined) => Promise<string>
  /** Points the window's panel at the conversation (`sidePanelChatKey`). */
  showConversation: (windowId: number, chatId: string) => Promise<void>
  onSent?: (request: ChatFollowUpRequest, shown: boolean) => void
}) {
  return async (message: ChatFollowUpMessage): Promise<ChatFollowUpResult> => {
    const browserSidePanel = getApi()
    const tab = message.sender?.tab
    const windowId = tab?.windowId
    if (!browserSidePanel || typeof windowId !== "number") {
      log.warn("A follow-up came with no side panel or window to show it in")
      return { ok: false }
    }

    const shown = showPanelForChat(browserSidePanel, windowId, windowState)

    try {
      // The conversation is saved with the question in it before the panel is
      // pointed at it: a panel that loaded it sooner would show the answer
      // without the question.
      const chatId = await startFollowUp(message.data, tab)
      await showConversation(windowId, chatId)
    } catch (error) {
      log.error("Could not start the conversation of a follow-up", { error })
      return { ok: false }
    }
    toolRequests.request("chat", windowId, "follow_up")
    notifyToolRequested()

    const isShown = await shown
    onSent(message.data, isShown)
    return { ok: true, shown: isShown }
  }
}

/**
 * Opens Chat for the words annotated on a page, from annotation mode's pill:
 * in a new conversation, which sends nothing. The panel reads the page's
 * highlights itself and offers them with the next message. Opened as a
 * follow-up's is (`showPanelForChat`): in Firefox with the sidebar closed, the
 * new conversation waits for the sidebar to be opened.
 */
export function createChatHighlightsHandler({
  getApi,
  windowState,
  toolRequests,
  notifyToolRequested,
  showConversation,
  newChatId = getRandomUUID,
  onOpened = () => {},
}: {
  getApi: () => BrowserSidePanelApi | null
  windowState: ReturnType<typeof createSidePanelWindowState>
  toolRequests: ReturnType<typeof createSidePanelToolRequests>
  notifyToolRequested: () => void
  /** Points the window's panel at the conversation (`sidePanelChatKey`). */
  showConversation: (windowId: number, chatId: string) => Promise<void>
  newChatId?: () => string
  onOpened?: (count: number, shown: boolean) => void
}) {
  return async (message: ChatHighlightsMessage): Promise<ChatHighlightsOpenResult> => {
    const browserSidePanel = getApi()
    const windowId = message.sender?.tab?.windowId
    if (!browserSidePanel || typeof windowId !== "number") {
      log.warn("Ask Chat came with no side panel or window to open Chat in")
      return { ok: false }
    }

    const shown = showPanelForChat(browserSidePanel, windowId, windowState)
    try {
      await showConversation(windowId, newChatId())
    } catch (error) {
      log.error("Could not start a conversation for the page's highlights", { error })
      return { ok: false }
    }
    toolRequests.request("chat", windowId, "annotation")
    notifyToolRequested()

    const isShown = await shown
    const count = message.data?.count
    onOpened(typeof count === "number" && count >= 0 ? Math.floor(count) : 0, isShown)
    return { ok: true, shown: isShown }
  }
}

export function setupSidePanelMessageHandler({
  extensionBrowser,
  registerMessageHandler,
  notifyToolRequested = () => {},
  startFollowUp,
  onFollowUpSent,
  onHighlightsChatOpened,
}: {
  extensionBrowser: typeof browser
  registerMessageHandler: typeof onMessage
  notifyToolRequested?: () => void
  startFollowUp?: (
    request: ChatFollowUpRequest,
    tab: ChatFollowUpTab | undefined,
  ) => Promise<string>
  onFollowUpSent?: (request: ChatFollowUpRequest, shown: boolean) => void
  onHighlightsChatOpened?: (count: number, shown: boolean) => void
}) {
  const browserSidePanel = getSidePanelApi(extensionBrowser)
  const windowTypes =
    browserSidePanel?.kind === "chromium-side-panel"
      ? createWindowTypes(extensionBrowser.windows)
      : undefined
  const getApi = () =>
    windowTypes
      ? onlyInBrowserWindows(getSidePanelApi(extensionBrowser), windowTypes.isBrowserWindow)
      : getSidePanelApi(extensionBrowser)
  const sidePanel = getApi()
  const session = extensionBrowser.storage?.session
  // Firefox's sidebar toggles itself; only Chrome's panel needs the record.
  const windowState = createSidePanelWindowState(
    sidePanel?.kind === "chromium-side-panel" && session
      ? {
          load: async () => {
            const windowIds: unknown = (await session.get(OPEN_WINDOWS_KEY))[OPEN_WINDOWS_KEY]
            return Array.isArray(windowIds) ? windowIds.filter(Number.isInteger) : []
          },
          save: (windowIds) => {
            session.set({ [OPEN_WINDOWS_KEY]: windowIds }).catch((error: unknown) => {
              log.warn("Failed to keep which side panels are open", { error })
            })
          },
        }
      : undefined,
  )
  const toolRequests = createSidePanelToolRequests()
  if (sidePanel?.kind === "chromium-side-panel") {
    sidePanel.api.onOpened?.addListener((info) => {
      windowState.markOpened(info)
    })
    sidePanel.api.onClosed?.addListener((info) => {
      windowState.markClosed(info)
    })
  }

  registerMessageHandler("toggleSidePanel", createToggleSidePanelHandler({ getApi, windowState }))
  registerMessageHandler("takeSidePanelTool", (message) => toolRequests.take(message.data.windowId))
  if (startFollowUp) {
    registerMessageHandler(
      "chatFollowUp",
      createChatFollowUpHandler({
        getApi,
        windowState,
        toolRequests,
        notifyToolRequested,
        startFollowUp,
        showConversation: async (windowId, chatId) => {
          await storage.setItem(sidePanelChatKey(windowId), chatId)
        },
        onSent: onFollowUpSent,
      }),
    )
  }
  registerMessageHandler(
    "openChatWithHighlights",
    createChatHighlightsHandler({
      getApi,
      windowState,
      toolRequests,
      notifyToolRequested,
      showConversation: async (windowId, chatId) => {
        await storage.setItem(sidePanelChatKey(windowId), chatId)
      },
      onOpened: onHighlightsChatOpened,
    }),
  )
  registerMessageHandler("getTabSidePanelSupport", async (message) => {
    if (!getApi()) return "no-side-panel"
    const windowId = message.sender?.tab?.windowId
    if (typeof windowId !== "number" || !extensionBrowser.windows) return "yes"
    const window = await extensionBrowser.windows.get(windowId).catch(() => undefined)
    return window?.type === undefined || window.type === "normal" ? "yes" : "not-browser-window"
  })
  registerMessageHandler("getSidePanelCommands", async () => {
    const commands = (await extensionBrowser.commands?.getAll()) ?? []
    return commands.map(({ name, shortcut }) => ({ name, shortcut }))
  })

  if (sidePanel) {
    extensionBrowser.commands?.onCommand.addListener(
      createSidePanelCommandHandler({ getApi, windowState, toolRequests, notifyToolRequested }),
    )
  }
}
