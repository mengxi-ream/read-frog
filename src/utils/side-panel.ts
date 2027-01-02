import type { Config } from "@/types/config/config"
import { browser } from "#imports"

interface NavigatorUaData {
  mobile?: boolean
  platform?: string
}

function navigatorUaData(): NavigatorUaData | undefined {
  return (globalThis.navigator as { userAgentData?: NavigatorUaData } | undefined)?.userAgentData
}

/**
 * What Edge and Firefox on Android both say, on every phone, and the only thing left that says it
 * once a tab asks for the desktop site: the rest is then a Linux computer's. An ARM Linux computer
 * is `aarch64`.
 */
const ANDROID_PLATFORM = "Linux armv81"

/** iPadOS asks for desktop pages as a Mac does: an iPad is a "Macintosh" with a touch screen. */
export function isPhoneOrTabletBrowser(): boolean {
  const uaData = navigatorUaData()
  if (uaData?.mobile || uaData?.platform === "Android") return true
  const userAgent = globalThis.navigator?.userAgent ?? ""
  if (/\b(?:Android|iPhone|iPad|iPod)\b/.test(userAgent)) return true
  const hasTouchScreen = (globalThis.navigator?.maxTouchPoints ?? 0) > 1
  return (
    hasTouchScreen &&
    (/\bMacintosh\b/.test(userAgent) || globalThis.navigator?.platform === ANDROID_PLATFORM)
  )
}

/**
 * Whether the side panel is switched on: simple mode's switch for it. Every browser shows it: one
 * with a panel of its own (`hasBrowserSidePanel`) in that, in its normal windows, and in the page
 * everywhere else (background/in-page-panel.ts). Arc on the desktop shows nothing (its
 * `sidePanel.open()` succeeds), but it can't be told from Chrome.
 */
export function isSidePanelEnabled(config: Pick<Config, "sidePanel">): boolean {
  return config.sidePanel.enabled
}

/**
 * Whether the browser has a side panel of its own (Chrome's and Edge's from 116), which also shows
 * beside the extension's pages. The one in a page, for the other browsers, shows only in a web page.
 * Not on phones and tablets: Edge's `sidePanel.open()` on Android succeeds and shows nothing.
 */
export function hasBrowserSidePanel(): boolean {
  if (isPhoneOrTabletBrowser()) return false
  const { sidePanel } = browser as { sidePanel?: { open?: unknown } }
  return typeof sidePanel?.open === "function"
}
