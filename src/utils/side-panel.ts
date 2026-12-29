import type { Config } from "@/types/config/config"

interface NavigatorUaData {
  mobile?: boolean
  platform?: string
}

function navigatorUaData(): NavigatorUaData | undefined {
  return (globalThis.navigator as { userAgentData?: NavigatorUaData } | undefined)?.userAgentData
}

/** iPadOS asks for desktop pages as a Mac does: an iPad is a "Macintosh" with a touch screen. */
function isPhoneOrTabletBrowser(): boolean {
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
