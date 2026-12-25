import type { Browser } from "#imports"
import type { SidePanelToolRequest } from "../tools"
import type { ConversationStore, PanelHost, PanelSide, PanelStore, PanelTarget } from "./types"
import type { ActivePage } from "@/utils/chat/page-state"
import type { SelectionMenuAction } from "@/utils/context-menu"
import { browser, storage } from "#imports"
import { sidePanelChatKey } from "@/utils/chat/current-conversation"
import { readPageState } from "@/utils/chat/page-state"
import { createLogger } from "@/utils/logging/logger"
import { onMessage, sendMessage } from "@/utils/message"
import { toActivePage } from "../chat/use-active-page"

const log = createLogger("sidepanel/browser-host")

/** The window the panel is in, which the browser is asked for when the panel first wants it. */
function createWindowTarget(): PanelStore<PanelTarget | null> {
  let target: PanelTarget | null = null
  let asked = false
  const listeners = new Set<() => void>()
  return {
    get: () => target,
    subscribe(onChange) {
      listeners.add(onChange)
      if (!asked) {
        asked = true
        browser.windows
          .getCurrent()
          .then((window) => {
            if (typeof window.id !== "number") return
            target = { kind: "window", windowId: window.id }
            for (const listener of listeners) listener()
          })
          .catch((error: unknown) => log.warn("Failed to read the panel's window", { error }))
      }
      return () => {
        listeners.delete(onChange)
      }
    },
  }
}

interface ChromiumSidePanelLayoutApi {
  getLayout?: () => Promise<{ side?: PanelSide }>
}

/**
 * Which side of the window the panel is on. Chrome 140 and later say (users pick the side in
 * Chrome's settings); elsewhere it is taken to be the right.
 */
async function readPanelSide(): Promise<PanelSide> {
  const { sidePanel } = browser as unknown as { sidePanel?: ChromiumSidePanelLayoutApi }
  if (typeof sidePanel?.getLayout !== "function") return "right"
  try {
    return (await sidePanel.getLayout())?.side === "left" ? "left" : "right"
  } catch (error) {
    log.warn("Failed to read the side panel's layout", { error })
    return "right"
  }
}

/** The active tab of the panel's window, followed as the user switches tabs and the tab navigates. */
function watchWindowActivePage(target: PanelTarget, onChange: (page: ActivePage | null) => void) {
  const { windowId } = target
  let stopped = false

  const read = () => {
    browser.tabs.query({ active: true, windowId }).then(
      ([tab]) => {
        if (!stopped) onChange(toActivePage(tab))
      },
      (error: unknown) => log.warn("Could not read the active tab", { error }),
    )
  }
  const handleActivated = (info: { windowId: number }) => {
    if (info.windowId === windowId) read()
  }
  const handleUpdated = (
    _tabId: number,
    changeInfo: { title?: string; url?: string; status?: string },
    tab: Browser.tabs.Tab,
  ) => {
    if (tab.windowId !== windowId || !tab.active) return
    if (changeInfo.title !== undefined || changeInfo.url !== undefined || changeInfo.status) {
      onChange(toActivePage(tab))
    }
  }

  read()
  browser.tabs.onActivated.addListener(handleActivated)
  browser.tabs.onUpdated.addListener(handleUpdated)
  return () => {
    stopped = true
    browser.tabs.onActivated.removeListener(handleActivated)
    browser.tabs.onUpdated.removeListener(handleUpdated)
  }
}

/**
 * The browser's own panel keeps it for the browser session, by window (`sidePanelChatKey`): a
 * panel closed and opened again is a new page, and it has to come back to the conversation it was
 * in. Edge 158 and Chrome 158 keep the page across a tab switch; earlier versions of Edge have
 * loaded some panels anew on one as well (MicrosoftEdge-Extensions #222).
 */
function windowConversationStore(target: PanelTarget): ConversationStore {
  const key = sidePanelChatKey(target.windowId)
  return {
    read: () => storage.getItem<string>(key),
    keep: (chatId) => storage.setItem(key, chatId),
    watch: (onChange) =>
      storage.watch<string>(key, (next) => {
        if (next) onChange(next)
      }),
  }
}

/**
 * The tool a keyboard shortcut, a follow-up, annotation mode's Ask Chat or a page's question
 * asked for (background/side-panel.ts): taken as the panel loads after the request opened it, and
 * when the background says one was asked for while the panel is open.
 */
function watchWindowRequestedTools(
  target: PanelTarget,
  show: (request: SidePanelToolRequest) => void,
) {
  let stopped = false
  const take = () => {
    sendMessage("takeSidePanelTool", { windowId: target.windowId }).then(
      (request) => {
        if (request && !stopped) show(request)
      },
      () => {},
    )
  }
  take()
  const stopListening = onMessage("sidePanelToolRequested", take)
  return () => {
    stopped = true
    stopListening()
  }
}

/** Every open panel hears every page's selection: each follows the tabs of its own window. */
function watchWindowPageSelection(target: PanelTarget, follow: (text: string) => void) {
  return onMessage("sidePanelSelectionChanged", (message) => {
    if (message.sender.tab?.windowId === target.windowId) follow(message.data.text)
  })
}

/**
 * Every open panel hears every panel's menu: each takes those opened in its own window. A menu's
 * click names no window, so the panel says it is right-clicked, before its menu opens: on macOS a
 * right-click doesn't focus its window, and the focused window can be another with a panel.
 */
function watchWindowMenuAction(target: PanelTarget, handle: (action: SelectionMenuAction) => void) {
  const sayMenuOpened = () => {
    sendMessage("sidePanelMenuOpened", { windowId: target.windowId }).catch((error: unknown) =>
      log.warn("Failed to say the panel's menu opened", { error }),
    )
  }
  // In the capture phase, ahead of any part of the panel that stops the event.
  window.addEventListener("contextmenu", sayMenuOpened, true)
  const stopListening = onMessage("sidePanelMenuAction", (message) => {
    if (message.data.windowId === target.windowId) handle(message.data.action)
  })
  return () => {
    window.removeEventListener("contextmenu", sayMenuOpened, true)
    stopListening()
  }
}

interface ClosableSidePanelApi {
  close?: (options: { windowId: number }) => Promise<void>
}

/** Chrome closes its panel for an extension from 141; before, only the panel's own button does. */
function closeBrowserPanel() {
  const { sidePanel } = browser as unknown as { sidePanel?: ClosableSidePanelApi }
  const close = sidePanel?.close?.bind(sidePanel)
  if (!close) return
  browser.windows
    .getCurrent()
    .then((window) => (typeof window.id === "number" ? close({ windowId: window.id }) : undefined))
    .catch((error: unknown) => log.warn("Could not close the side panel", { error }))
}

/** The browser's own panel: Chrome's and Edge's side panel, beside every tab of its window. */
export function createBrowserPanelHost(): PanelHost {
  return {
    kind: "browser",
    target: createWindowTarget(),
    readSide: readPanelSide,
    watchActivePage: watchWindowActivePage,
    readPageState,
    conversationStore: windowConversationStore,
    watchRequestedTools: watchWindowRequestedTools,
    watchPageSelection: watchWindowPageSelection,
    watchMenuAction: watchWindowMenuAction,
    // Nothing is handed to it: it asks the background for what it missed.
    ready: () => {},
    requestSiteAccess: (origins) => browser.permissions.request({ origins }),
    close: closeBrowserPanel,
  }
}

export const browserPanelHost = createBrowserPanelHost()
