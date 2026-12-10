import type { browser } from "#imports"
import type { SidePanelToolId } from "@/entrypoints/sidepanel/tools"
import type { onMessage } from "@/utils/message"
import { SIDE_PANEL_COMMANDS } from "@/utils/constants/side-panel-commands"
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

export function createSidePanelWindowState() {
  const activeWindowIds = new Set<number>()

  return {
    isOpen(windowId: number) {
      return activeWindowIds.has(windowId)
    },
    markClosed(info: SidePanelStateInfo) {
      if (typeof info.windowId === "number") {
        activeWindowIds.delete(info.windowId)
      }
    },
    markOpened(info: SidePanelStateInfo) {
      if (typeof info.windowId === "number") {
        activeWindowIds.add(info.windowId)
      }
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

    if (windowState.isOpen(windowId)) {
      if (typeof sidePanel.close !== "function") {
        log.warn("Side panel close API is unavailable in this browser")
        return Promise.resolve({ ok: false, reason: "unsupported" } as const)
      }

      try {
        const closeResult = sidePanel.close({ windowId })
        return Promise.resolve(closeResult)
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

    try {
      // Chrome requires sidePanel.open() to run directly in the user-gesture
      // task. Do not await other async APIs before this call.
      const openResult = sidePanel.open({ windowId })
      return Promise.resolve(openResult)
        .then(() => {
          windowState.markOpened({ windowId })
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

/** Long enough for a panel to load and ask, short enough not to steer a later opening. */
const TOOL_REQUEST_TTL_MS = 10_000

/**
 * The tool a shortcut asked the panel to show. The panel takes it when it loads, or at once
 * when it is already open and told so; only the panel of the window the key was pressed in.
 */
export function createSidePanelToolRequests(now: () => number = Date.now) {
  let request: { tool: SidePanelToolId; windowId: number | undefined; at: number } | null = null

  return {
    request(tool: SidePanelToolId, windowId: number | undefined) {
      request = { tool, windowId, at: now() }
    },
    take(windowId: number): SidePanelToolId | null {
      if (!request || now() - request.at > TOOL_REQUEST_TTL_MS) {
        request = null
        return null
      }
      if (request.windowId !== undefined && request.windowId !== windowId) return null
      const { tool } = request
      request = null
      return tool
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

export function setupSidePanelMessageHandler({
  extensionBrowser,
  registerMessageHandler,
  notifyToolRequested = () => {},
}: {
  extensionBrowser: typeof browser
  registerMessageHandler: typeof onMessage
  notifyToolRequested?: () => void
}) {
  const windowState = createSidePanelWindowState()
  const toolRequests = createSidePanelToolRequests()
  const getApi = () => getSidePanelApi(extensionBrowser)
  const sidePanel = getApi()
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
