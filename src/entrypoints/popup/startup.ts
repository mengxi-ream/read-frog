import type { Config } from "@/types/config/config"
import type { ThemeMode } from "@/types/config/theme"
import type { PopupModeSwitch } from "@/utils/experiments/popup-mode-switch"
import type { MangaTabState } from "@/utils/manga/protocol"
import { DEFAULT_THEME_MODE } from "@/types/config/theme"
import { getLocalConfig } from "@/utils/config/storage"
import { DEFAULT_CONFIG } from "@/utils/constants/config"
import { readPopupModeSwitch } from "@/utils/experiments/popup-mode-switch"
import { createLogger } from "@/utils/logging/logger"
import { readMangaAccess } from "@/utils/manga/access"
import { getLocalThemeMode } from "@/utils/theme"
import { getIsInPatterns } from "./atoms/auto-translate"
import { isIgnoreUrl } from "./atoms/ignore"
import { NO_MANGA_TAB } from "./atoms/manga"
import { isInSiteControlList } from "./atoms/site-control"
import { popupHost } from "./host"

const log = createLogger("popup/startup")

/** A page answers in a few milliseconds, also while it translates. One that is stuck never does. */
const MANGA_TAB_WAIT_MS = 150

export interface PopupStartupState {
  config: Config
  themeMode: ThemeMode
  isPageTranslated: boolean
  isInPatterns: boolean
  isIgnoreTab: boolean
  isInWhitelist: boolean
  isInBlacklist: boolean
  popupModeSwitch: PopupModeSwitch | null
  mangaTab: MangaTabState
  mangaAllowed: boolean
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
 * Whether the tab shows a manga page, as the page says. An answer that comes too late is dropped:
 * the first tile would change under a pointer on its way to it. The next popup asks again.
 */
async function readMangaTab(tabId: number): Promise<MangaTabState> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const tooLate = new Promise<MangaTabState>((resolve) => {
    timer = setTimeout(() => {
      log.warn("The page did not say in time whether it is a manga page")
      resolve(NO_MANGA_TAB)
    }, MANGA_TAB_WAIT_MS)
  })
  // Not worth a log: Read Frog doesn't run in every page, such as the browser's own.
  const answer = popupHost()
    .getMangaTabState(tabId)
    .catch(() => NO_MANGA_TAB)
  try {
    return await Promise.race([answer, tooLate])
  } finally {
    clearTimeout(timer)
  }
}

/**
 * What the popup needs before its first render, from storage and the tabs API:
 * a message to the background would hold the render while the service worker
 * wakes up, or for as long as it is busy (tested). The popup in a page has it
 * from the background already, as it connected. Only the page itself knows
 * about manga, and `readMangaTab` waits for it no longer than its limit.
 */
export async function readPopupStartupState(): Promise<PopupStartupState> {
  const host = popupHost()
  const [storedConfig, themeMode, activeTab, popupModeSwitch, mangaAccess] = await Promise.all([
    readOr("config", getLocalConfig, null),
    readOr("theme", getLocalThemeMode, DEFAULT_THEME_MODE),
    readOr("active tab", host.readTab, undefined),
    readOr("popup mode switch", readPopupModeSwitch, null),
    readOr("manga access", readMangaAccess, null),
  ])
  const config = storedConfig ?? DEFAULT_CONFIG

  const tabId = activeTab?.id
  const [isPageTranslated, isInPatterns, mangaTab] =
    tabId === undefined
      ? [false, false, NO_MANGA_TAB]
      : await Promise.all([
          readOr("page translation state", () => host.readPageTranslationEnabled(tabId), false),
          readOr("auto-translate patterns", () => getIsInPatterns(config.pageTranslation), false),
          readMangaTab(tabId),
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
    popupModeSwitch,
    mangaTab,
    mangaAllowed: mangaAccess?.allowed ?? false,
  }
}
