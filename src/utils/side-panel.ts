import type { Config } from "@/types/config/config"
import { browser } from "#imports"

interface NavigatorUaData {
  mobile?: boolean
  platform?: string
}

function navigatorUaData(): NavigatorUaData | undefined {
  return (globalThis.navigator as { userAgentData?: NavigatorUaData } | undefined)?.userAgentData
}

/** iPadOS asks for desktop pages as a Mac does: an iPad is a "Macintosh" with a touch screen. */
export function isPhoneOrTabletBrowser(): boolean {
  const uaData = navigatorUaData()
  if (uaData?.mobile || uaData?.platform === "Android") return true
  const userAgent = globalThis.navigator?.userAgent ?? ""
  if (/\b(?:Android|iPhone|iPad|iPod)\b/.test(userAgent)) return true
  return /\bMacintosh\b/.test(userAgent) && (globalThis.navigator?.maxTouchPoints ?? 0) > 1
}

/**
 * Whether the side panel can show on this device. On the desktop it can: in the browser's own
 * panel where the background can open one (Chrome's and Edge's from 116, in a normal window), and
 * in the page everywhere else (background/in-page-panel.ts). Arc on the desktop shows nothing (its
 * `sidePanel.open()` succeeds), but it can't be told from Chrome, so it counts too. Not on phones
 * and tablets, which have no room beside the page (Edge's `sidePanel.open()` on Android succeeds
 * and shows nothing).
 */
export function hasSidePanel(): boolean {
  return !isPhoneOrTabletBrowser()
}

/** Whether the side panel is switched on: it can show here, and simple mode's switch for it is on. */
export function isSidePanelEnabled(config: Pick<Config, "sidePanel">): boolean {
  return hasSidePanel() && config.sidePanel.enabled
}

/**
 * Whether the browser has a side panel of its own (Chrome's and Edge's from 116), which also shows
 * beside the extension's pages. The one in a page, for the other browsers, shows only in a web page.
 */
export function hasBrowserSidePanel(): boolean {
  const { sidePanel } = browser as { sidePanel?: { open?: unknown } }
  return typeof sidePanel?.open === "function"
}
