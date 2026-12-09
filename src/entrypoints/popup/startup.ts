import type { Config } from "@/types/config/config"
import type { ThemeMode } from "@/types/config/theme"
import { browser } from "#imports"
import { DEFAULT_THEME_MODE } from "@/types/config/theme"
import { getLocalConfig } from "@/utils/config/storage"
import { DEFAULT_CONFIG } from "@/utils/constants/config"
import { createLogger } from "@/utils/logging/logger"
import { getPageTranslationEnabled } from "@/utils/page-translation-state"
import { getLocalThemeMode } from "@/utils/theme"
import { getIsInPatterns } from "./atoms/auto-translate"
import { isIgnoreUrl } from "./atoms/ignore"
import { isInSiteControlList } from "./atoms/site-control"

const log = createLogger("popup/startup")

export interface PopupStartupState {
  config: Config
  themeMode: ThemeMode
  isPageTranslated: boolean
  isInPatterns: boolean
  isIgnoreTab: boolean
  isInWhitelist: boolean
  isInBlacklist: boolean
}

/**
 * The popup renders nothing until every startup read is in, and Chrome keeps an
 * empty 25×25 popup open until it is closed. So a read that fails is logged and
 * taken as its fallback instead of stopping the render.
 */
async function readOr<T>(name: string, read: () => Promise<T>, fallback: T): Promise<T> {
  try {
    return await read()
  } catch (error) {
    log.warn("Popup startup read failed; using the fallback", { name, error })
    return fallback
  }
}

/**
 * What the popup needs before its first render, from storage and the tabs API
 * only: a message to the background would hold the render while the service
 * worker wakes up, or for as long as it is busy (tested).
 */
export async function readPopupStartupState(): Promise<PopupStartupState> {
  const [storedConfig, themeMode, activeTab] = await Promise.all([
    readOr("config", getLocalConfig, null),
    readOr("theme", getLocalThemeMode, DEFAULT_THEME_MODE),
    readOr(
      "active tab",
      async () => (await browser.tabs.query({ active: true, currentWindow: true }))[0],
      undefined,
    ),
  ])
  const config = storedConfig ?? DEFAULT_CONFIG

  const tabId = activeTab?.id
  const [isPageTranslated, isInPatterns] =
    tabId === undefined
      ? [false, false]
      : await Promise.all([
          readOr("page translation state", () => getPageTranslationEnabled(tabId), false),
          readOr("auto-translate patterns", () => getIsInPatterns(config.pageTranslation), false),
        ])

  const activeTabUrl = activeTab?.url || ""
  return {
    config,
    themeMode,
    isPageTranslated,
    isInPatterns,
    isIgnoreTab: isIgnoreUrl(activeTabUrl),
    isInWhitelist: activeTabUrl
      ? isInSiteControlList(config.siteControl.whitelistPatterns, activeTabUrl)
      : false,
    isInBlacklist: activeTabUrl
      ? isInSiteControlList(config.siteControl.blacklistPatterns, activeTabUrl)
      : false,
  }
}
