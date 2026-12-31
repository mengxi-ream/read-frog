import type { browser } from "#imports"
import type { ChatFollowUpTab } from "./chat/follow-up"
import type { InPagePanels } from "./in-page-panel"
import type { PanelTarget } from "@/entrypoints/sidepanel/host/types"
import type { SidePanelToolId, SidePanelToolRequest } from "@/entrypoints/sidepanel/tools"
import type { ActivePage } from "@/utils/chat/page-state"
import type {
  ChatActionSubject,
  ChatFollowUpRequest,
  ChatFollowUpResult,
  ChatHighlightsOpenResult,
} from "@/utils/chat/types"
import type { onMessage, SidePanelToggleResult } from "@/utils/message"
import { storage } from "#imports"
import { chatActionKey, sidePanelChatKey } from "@/utils/chat/current-conversation"
import { getRandomUUID } from "@/utils/crypto-polyfill"
import { createLogger } from "@/utils/logging/logger"
import { isPhoneOrTabletBrowser } from "@/utils/side-panel"

const log = createLogger("background/side-panel")

/** Chrome's and Edge's side panel API, from 116. */
export interface ChromiumSidePanelApi {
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

interface SidePanelEvent<TInfo> {
  addListener: (callback: (info: TInfo) => void) => void
}

interface SidePanelStateInfo {
  windowId?: number
}

/** The tab a page's message came from, or the one the popup names. */
interface SenderTab {
  id?: number
  windowId?: number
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
 * (brave/brave-browser#59256): there the panel opens in the page instead. A window this worker
 * has not heard of yet, as when the click woke it, counts as normal.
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
  sidePanel: ChromiumSidePanelApi | null,
  isBrowserWindow: (windowId: number) => boolean,
): ChromiumSidePanelApi | null {
  if (!sidePanel) return null
  return {
    open: (options) =>
      isBrowserWindow(options.windowId)
        ? sidePanel.open(options)
        : Promise.reject(new Error("The window is not a browser window, which has no side panel")),
    close: sidePanel.close?.bind(sidePanel),
    setOptions: sidePanel.setOptions?.bind(sidePanel),
    onOpened: sidePanel.onOpened,
    onClosed: sidePanel.onClosed,
  }
}

/**
 * Chrome's and Edge's side panel API; null in browsers without one, which show the panel in the
 * page, and in Edge on Android, whose `open()` succeeds and shows nothing.
 */
export function getSidePanelApi(extensionBrowser: typeof browser): ChromiumSidePanelApi | null {
  if (isPhoneOrTabletBrowser()) return null
  const { sidePanel } = extensionBrowser as { sidePanel?: Partial<ChromiumSidePanelApi> }
  if (typeof sidePanel?.open === "function") return sidePanel as ChromiumSidePanelApi

  const globalWithChrome = globalThis as typeof globalThis & {
    chrome?: { sidePanel?: Partial<ChromiumSidePanelApi> }
  }
  const chromeSidePanel = globalWithChrome.chrome?.sidePanel
  if (typeof chromeSidePanel?.open === "function") return chromeSidePanel as ChromiumSidePanelApi

  return null
}

type SidePanelWindowState = ReturnType<typeof createSidePanelWindowState>

/**
 * Opens the browser's own panel in the window, which Chrome and Edge do only while the click or
 * key that asked for it is being handled: called before anything is awaited. Resolves with whether
 * it opened, false where the browser turned it down (360's browsers turn every `open()` down, and
 * `onlyInBrowserWindows` the windows it can't show in); null where there is no panel to open.
 */
function openBrowserPanel(
  sidePanel: ChromiumSidePanelApi | null,
  windowId: number | undefined,
  windowState: SidePanelWindowState,
): Promise<boolean> | null {
  if (!sidePanel || typeof windowId !== "number") return null
  try {
    return Promise.resolve(sidePanel.open({ windowId })).then(
      () => {
        windowState.markOpened({ windowId })
        return true
      },
      (error: unknown) => {
        log.warn("The browser didn't open its side panel", { error })
        return false
      },
    )
  } catch (error) {
    log.warn("The browser didn't open its side panel", { error })
    return Promise.resolve(false)
  }
}

/**
 * Opens or closes the side panel for the tab a page's click or key came from, or the one the popup
 * names: the browser's own where it opens one, the one in the page elsewhere.
 */
export function createToggleSidePanelHandler({
  getApi,
  windowState = createSidePanelWindowState(),
  inPage,
}: {
  getApi: () => ChromiumSidePanelApi | null
  windowState?: SidePanelWindowState
  inPage: Pick<InPagePanels, "toggle" | "giveWay">
}) {
  return (message: {
    data?: { tab: SenderTab }
    sender?: { tab?: SenderTab }
  }): Promise<SidePanelToggleResult> => {
    const tab = message.data?.tab ?? message.sender?.tab
    if (typeof tab?.id !== "number") {
      log.warn("Cannot toggle the side panel without a tab", { sender: message.sender })
      return Promise.resolve({ ok: false, reason: "missing-tab" })
    }
    const tabId = tab.id
    const windowId = tab.windowId
    const sidePanel = getApi()
    if (!sidePanel || typeof windowId !== "number") return inPage.toggle(tabId)

    const close = (): Promise<SidePanelToggleResult> => {
      try {
        return Promise.resolve(sidePanel.close?.({ windowId }))
          .then(() => {
            windowState.markClosed({ windowId })
            return { ok: true, action: "closed" } as const
          })
          .catch((error: unknown) => {
            windowState.markClosed({ windowId })
            log.error("Failed to close side panel", { error })
            return { ok: false, reason: "toggle-failed" } as const
          })
      } catch (error) {
        windowState.markClosed({ windowId })
        log.error("Failed to close side panel", { error })
        return Promise.resolve({ ok: false, reason: "toggle-failed" })
      }
    }

    // Before Chrome 141 there is no close(), nor an event when the user closes the panel: opening
    // it again is all the toggle can do, and it reopens one closed with the panel's own button.
    const canClose = typeof sidePanel.close === "function"
    if (canClose && windowState.isOpen(windowId)) return close()

    const knownClosed = !canClose || windowState.isLoaded()
    const opened = openBrowserPanel(sidePanel, windowId, windowState)!
    return opened.then(async (ok): Promise<SidePanelToggleResult> => {
      if (!ok) return await inPage.toggle(tabId)
      // A worker this toggle woke can't tell yet whether the panel was open already, and
      // opening an open panel does nothing: close it if the last worker had it open.
      if (!knownClosed && (await windowState.openAtStart).has(windowId)) return await close()
      // A tab moved in from a popup or an app's window gives up the panel in its page. Before
      // Chrome 141, which brought `onOpened`, nothing else takes it off.
      void inPage.giveWay([tabId])
      return { ok: true, action: "opened" }
    })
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
  if (typeof sidePanel?.setOptions !== "function") return

  try {
    await sidePanel.setOptions({ enabled })
  } catch (error) {
    log.warn("Failed to sync side panel enabled state", { enabled, error })
  }
}

/** In `storage.session`: the windows whose panel is open, for the next service worker. */
const OPEN_WINDOWS_KEY = "sidePanelOpenWindowIds"

/** Long enough for a panel to load and ask, short enough not to steer a later opening. */
const TOOL_REQUEST_TTL_MS = 10_000

/**
 * The tool the browser's own panel was asked to show: by a shortcut, by a question asked under a
 * selection toolbar card or by a page of readfrog.app, which Chat answers, by annotation mode's Ask
 * Chat, or by the options page, to change or make an AI action in Chat. The panel takes it when it
 * loads, or at once when it is already open and told so; only the panel of the window the request
 * came from. The panel in a page is handed it instead (`InPagePanels.show`).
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

interface PanelRouting {
  getApi: () => ChromiumSidePanelApi | null
  windowState: SidePanelWindowState
  toolRequests: ReturnType<typeof createSidePanelToolRequests>
  /** Tells the browser's open panels a tool was asked for. */
  notifyToolRequested: () => void
  inPage: Pick<InPagePanels, "show" | "showConversation" | "giveWay">
}

/**
 * Shows a tool in the side panel for the tab a page's key or press came from: opens the
 * browser's own panel before anything is awaited, and the one in the page where that doesn't
 * open. `chatId`, when given, is the conversation Chat shows, resolved after the panel was told
 * to open; the panel is pointed at it only once it is there. Resolves with whether a panel shows
 * the tool now.
 */
function showToolForTab(
  { getApi, windowState, toolRequests, notifyToolRequested, inPage }: PanelRouting,
  tab: SenderTab & { id: number },
  request: SidePanelToolRequest,
  chatId?: () => Promise<string>,
): Promise<boolean> {
  const opened = openBrowserPanel(getApi(), tab.windowId, windowState)
  // Asked for before the panel loads, which takes it as it does.
  if (opened && !chatId) toolRequests.request(request.tool, tab.windowId, request.via)
  const conversation = chatId?.()

  return (async () => {
    const id = await conversation
    if (opened && (await opened) && typeof tab.windowId === "number") {
      // As the toggle's: before Chrome 141 nothing else takes the panel off the tab's page.
      void inPage.giveWay([tab.id])
      if (id !== undefined) {
        await storage.setItem(sidePanelChatKey(tab.windowId), id)
        toolRequests.request(request.tool, tab.windowId, request.via)
      }
      notifyToolRequested()
      return true
    }
    if (id !== undefined) await inPage.showConversation(tab.id, id)
    return await inPage.show(tab.id, [
      ...(id !== undefined ? [{ kind: "conversation" as const, chatId: id }] : []),
      { kind: "tool", request },
    ])
  })()
}

/** Shows a tool in the side panel for the page's key: the Translate shortcut's. */
export function createOpenSidePanelToolHandler(routing: PanelRouting) {
  return async (message: {
    data: { tool: SidePanelToolId }
    sender?: { tab?: SenderTab }
  }): Promise<boolean> => {
    const tab = message.sender?.tab
    if (typeof tab?.id !== "number") return false
    return await showToolForTab(
      routing,
      { ...tab, id: tab.id },
      {
        tool: message.data.tool,
        via: "shortcut",
      },
    )
  }
}

interface ChatFollowUpMessage {
  data: ChatFollowUpRequest
  sender?: { tab?: ChatFollowUpTab & { windowId?: number } }
}

interface ChatHighlightsMessage {
  data: { count: number }
  sender?: { tab?: SenderTab }
}

/**
 * Takes a question asked under a selection toolbar card, or by a page of readfrog.app, to Chat:
 * starts its conversation, and shows it in Chat in the side panel for the sender's tab (`showToolForTab`). The conversation is
 * saved with the question in it before the panel is pointed at it: a panel that loaded it sooner
 * would show the answer without the question.
 */
export function createChatFollowUpHandler({
  startFollowUp,
  onSent = () => {},
  ...routing
}: PanelRouting & {
  startFollowUp: (request: ChatFollowUpRequest, tab: ChatFollowUpTab | undefined) => Promise<string>
  onSent?: (request: ChatFollowUpRequest, shown: boolean) => void
}) {
  return async (message: ChatFollowUpMessage): Promise<ChatFollowUpResult> => {
    const tab = message.sender?.tab
    if (typeof tab?.id !== "number") {
      log.warn("A follow-up came with no tab to show it in")
      return { ok: false }
    }

    let shown: boolean
    try {
      shown = await showToolForTab(
        routing,
        { ...tab, id: tab.id },
        { tool: "chat", via: message.data.card ? "follow_up" : "website" },
        () => startFollowUp(message.data, tab),
      )
    } catch (error) {
      log.error("Could not start the conversation of a follow-up", { error })
      return { ok: false }
    }
    onSent(message.data, shown)
    return { ok: true, shown }
  }
}

/** Opens Chat in the side panel for the sender's tab, on a new conversation, which sends nothing. */
async function openNewChat(
  routing: PanelRouting,
  sender: { tab?: SenderTab } | undefined,
  via: SidePanelToolRequest["via"],
  newChat: () => Promise<string>,
): Promise<ChatHighlightsOpenResult> {
  const tab = sender?.tab
  if (typeof tab?.id !== "number") {
    log.warn("There is no tab to open Chat in", { via })
    return { ok: false }
  }
  try {
    const request: SidePanelToolRequest = { tool: "chat", via }
    return {
      ok: true,
      shown: await showToolForTab(routing, { ...tab, id: tab.id }, request, newChat),
    }
  } catch (error) {
    log.error("Could not open Chat on a new conversation", { via, error })
    return { ok: false }
  }
}

/**
 * Opens Chat for a page's highlights, from annotation mode's pill. The panel
 * reads the highlights itself and offers them with the next message.
 */
export function createChatHighlightsHandler({
  newChatId = getRandomUUID,
  onOpened = () => {},
  ...routing
}: PanelRouting & {
  newChatId?: () => string
  onOpened?: (count: number, shown: boolean) => void
}) {
  return async (message: ChatHighlightsMessage): Promise<ChatHighlightsOpenResult> => {
    const result = await openNewChat(routing, message.sender, "annotation", async () => newChatId())
    if (result.ok) {
      const count = message.data?.count
      onOpened(typeof count === "number" && count >= 0 ? Math.floor(count) : 0, result.shown)
    }
    return result
  }
}

/**
 * Opens Chat for an AI action, from the options page. The panel asks what the
 * action should do, and the user's first message takes it along (`chatActionKey`).
 */
export function createChatActionHandler(routing: PanelRouting) {
  return async (message: {
    data: { subject: ChatActionSubject }
    sender?: { tab?: SenderTab }
  }): Promise<ChatHighlightsOpenResult> =>
    await openNewChat(routing, message.sender, "action_settings", async () => {
      const chatId = getRandomUUID()
      await storage.setItem(chatActionKey(chatId), message.data.subject)
      return chatId
    })
}

interface SidePanelFollowUpMessage {
  data: { request: ChatFollowUpRequest; page: ActivePage | null; target: PanelTarget }
}

/**
 * Points a side panel that is open at a conversation and shows Chat in it, as `showToolForTab`
 * does a panel it opened: the browser's own panel of a window, or the one in a tab's page.
 * Resolves with whether the panel shows it.
 */
async function showConversationInPanel(
  { toolRequests, notifyToolRequested, inPage }: PanelRouting,
  target: PanelTarget,
  chatId: string,
): Promise<boolean> {
  const request: SidePanelToolRequest = { tool: "chat", via: "follow_up" }
  if (target.kind === "window") {
    await storage.setItem(sidePanelChatKey(target.windowId), chatId)
    toolRequests.request(request.tool, target.windowId, request.via)
    notifyToolRequested()
    return true
  }
  await inPage.showConversation(target.tabId, chatId)
  return await inPage.show(target.tabId, [
    { kind: "conversation", chatId },
    { kind: "tool", request },
  ])
}

/**
 * Takes a question asked under a selection toolbar card in the side panel to Chat in that
 * panel: starts its conversation as a page's card's (`createChatFollowUpHandler`), about the page
 * beside the panel, which the panel names, then shows it there.
 */
export function createSidePanelFollowUpHandler({
  startFollowUp,
  onSent = () => {},
  ...routing
}: PanelRouting & {
  startFollowUp: (request: ChatFollowUpRequest, tab: ChatFollowUpTab | undefined) => Promise<string>
  onSent?: (request: ChatFollowUpRequest, shown: boolean) => void
}) {
  return async ({
    data: { request, page, target },
  }: SidePanelFollowUpMessage): Promise<ChatFollowUpResult> => {
    let shown: boolean
    try {
      const chatId = await startFollowUp(
        request,
        page ? { id: page.tabId, title: page.title, url: page.url } : undefined,
      )
      shown = await showConversationInPanel(routing, target, chatId)
    } catch (error) {
      log.error("Could not start the conversation of a follow-up in the side panel", { error })
      return { ok: false }
    }
    onSent(request, shown)
    return { ok: true, shown }
  }
}

export function setupSidePanelMessageHandler({
  extensionBrowser,
  registerMessageHandler,
  inPage,
  notifyToolRequested = () => {},
  startFollowUp,
  onFollowUpSent,
  onHighlightsChatOpened,
}: {
  extensionBrowser: typeof browser
  registerMessageHandler: typeof onMessage
  inPage: InPagePanels
  notifyToolRequested?: () => void
  startFollowUp?: (
    request: ChatFollowUpRequest,
    tab: ChatFollowUpTab | undefined,
  ) => Promise<string>
  onFollowUpSent?: (request: ChatFollowUpRequest, shown: boolean) => void
  onHighlightsChatOpened?: (count: number, shown: boolean) => void
}) {
  const sidePanel = getSidePanelApi(extensionBrowser)
  const windowTypes = sidePanel ? createWindowTypes(extensionBrowser.windows) : undefined
  const getApi = () =>
    windowTypes
      ? onlyInBrowserWindows(getSidePanelApi(extensionBrowser), windowTypes.isBrowserWindow)
      : null
  const session = extensionBrowser.storage?.session
  const windowState = createSidePanelWindowState(
    sidePanel && session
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
  // Chrome's panel serves every tab in its window: one that came into the window from a popup or
  // an app's window with the panel open in its page gives that panel up for it.
  const giveWayIn = (windowId: number) => {
    if (!windowTypes?.isBrowserWindow(windowId)) return
    void extensionBrowser.tabs?.query({ windowId }).then(
      (tabs) => inPage.giveWay(tabs.flatMap((tab) => (typeof tab.id === "number" ? [tab.id] : []))),
      (error: unknown) => log.warn("Failed to read the window's tabs", { error }),
    )
  }
  sidePanel?.onOpened?.addListener((info) => {
    windowState.markOpened(info)
    if (typeof info.windowId === "number") giveWayIn(info.windowId)
  })
  sidePanel?.onClosed?.addListener((info) => windowState.markClosed(info))
  // Before Chrome 142 nothing says the user closed the panel (`onClosed`): a window whose panel was
  // opened once would count as open, and a tab moved into it would give up its panel for none.
  if (sidePanel?.onClosed) {
    extensionBrowser.tabs?.onAttached.addListener((tabId, { newWindowId }) => {
      // A worker the move woke reads back first where the last one had the panel open.
      void windowState.openAtStart.then(() => {
        if (windowState.isOpen(newWindowId)) void inPage.giveWay([tabId])
      })
    })
  }
  const routing: PanelRouting = { getApi, windowState, toolRequests, notifyToolRequested, inPage }

  registerMessageHandler(
    "toggleSidePanel",
    createToggleSidePanelHandler({ getApi, windowState, inPage }),
  )
  registerMessageHandler("openSidePanelTool", createOpenSidePanelToolHandler(routing))
  registerMessageHandler("takeSidePanelTool", (message) => toolRequests.take(message.data.windowId))
  if (startFollowUp) {
    registerMessageHandler(
      "chatFollowUp",
      createChatFollowUpHandler({ ...routing, startFollowUp, onSent: onFollowUpSent }),
    )
    registerMessageHandler(
      "sidePanelChatFollowUp",
      createSidePanelFollowUpHandler({ ...routing, startFollowUp, onSent: onFollowUpSent }),
    )
  }
  registerMessageHandler(
    "openChatWithHighlights",
    createChatHighlightsHandler({ ...routing, onOpened: onHighlightsChatOpened }),
  )
  registerMessageHandler("openChatForAction", createChatActionHandler(routing))
}
