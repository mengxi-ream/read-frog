import type { Config } from "@/types/config/config"

const FIRST_CHROMIUM_WITH_PANEL_OPEN = 116

interface NavigatorUaData {
  brands?: { brand: string; version: string }[]
  mobile?: boolean
  platform?: string
}

function navigatorUaData(): NavigatorUaData | undefined {
  return (globalThis.navigator as { userAgentData?: NavigatorUaData } | undefined)?.userAgentData
}

function isPhoneOrTabletBrowser(): boolean {
  const uaData = navigatorUaData()
  if (uaData?.mobile || uaData?.platform === "Android") return true
  return /\bAndroid\b/.test(globalThis.navigator?.userAgent ?? "")
}

function chromiumMajorVersion(): number | undefined {
  const chromium = navigatorUaData()?.brands?.find(({ brand }) => brand === "Chromium")
  const version =
    chromium?.version ?? /\bChrome\/(\d+)/.exec(globalThis.navigator?.userAgent ?? "")?.[1]
  return version === undefined ? undefined : Number.parseInt(version, 10)
}

function canChromiumOpenSidePanel(): boolean {
  const sidePanel = (globalThis as { chrome?: { sidePanel?: { open?: unknown } } }).chrome
    ?.sidePanel
  if (sidePanel) return typeof sidePanel.open === "function"
  // A content script has no `chrome.sidePanel` to look at, so it goes by the version.
  const version = chromiumMajorVersion()
  return version === undefined || version >= FIRST_CHROMIUM_WITH_PANEL_OPEN
}

/**
 * Whether the browser has a panel the extension can open beside the page: Chrome's and Edge's
 * side panel, or Firefox's sidebar. Safari has neither, and its build leaves the panel page out.
 * Neither do browsers on Android (Edge's `sidePanel.open()` there succeeds and shows nothing) or
 * Chromium browsers older than 116. Arc on the desktop also shows nothing, but it can't be told
 * from Chrome, so it counts as having one.
 */
export function hasSidePanel(): boolean {
  if (import.meta.env.BROWSER === "safari" || isPhoneOrTabletBrowser()) return false
  return import.meta.env.BROWSER === "firefox" || canChromiumOpenSidePanel()
}

/**
 * Whether the side panel is switched on: the browser has one, and simple mode's switch for it is
 * on. Chrome and Edge close their panel with the switch (`syncSidePanelEnabled`); Firefox's
 * sidebar stays while it is off (`FEATURES`).
 */
export function isSidePanelEnabled(config: Pick<Config, "sidePanel">): boolean {
  return hasSidePanel() && config.sidePanel.enabled
}

/**
 * Whether a click in the page can open the panel. Firefox opens its sidebar from the extension's
 * own controls only, never from a page's click (side-panel-commands.ts).
 */
export function canPageOpenSidePanel(): boolean {
  return hasSidePanel() && import.meta.env.BROWSER !== "firefox"
}
