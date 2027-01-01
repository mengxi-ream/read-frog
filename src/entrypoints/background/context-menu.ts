import type { Browser } from "#imports"
import type { InPagePanels } from "./in-page-panel"
import type { Config } from "@/types/config/config"
import type { SelectionMenuAction } from "@/utils/context-menu"
import type { ImageTranslationKind } from "@/utils/image-translation/contract"
import { browser, storage } from "#imports"
import { env } from "@/env"
import { ANALYTICS_FEATURE, ANALYTICS_SURFACE } from "@/types/analytics"
import { createFeatureUsageContext } from "@/utils/analytics"
import { CONFIG_STORAGE_KEY } from "@/utils/constants/config"
import {
  getTranslationStateKey,
  parseTabIdFromStorageKey,
  TRANSLATION_STATE_KEY_PREFIX,
} from "@/utils/constants/storage-keys"
import {
  getSelectionContextMenuItems,
  getSelectionMenuAction,
  MENU_ID_TRANSLATE,
  PAGE_CONTEXT_MENU_ITEM_FEATURES,
  PICTURE_CONTEXT_MENU_ITEM_FEATURES,
  PICTURE_CONTEXT_MENU_ITEMS,
} from "@/utils/context-menu"
import { isFeatureOn, isShown } from "@/utils/features"
import { i18n } from "@/utils/i18n"
import { IN_PAGE_PANEL_PAGE } from "@/utils/in-page-panel"
import { createLogger } from "@/utils/logging/logger"
import { readMangaAccess, watchMangaAccess } from "@/utils/manga/access"
import { onMessage, sendMessage } from "@/utils/message"
import {
  getPageTranslationEnabled,
  setPageTranslationEnabled,
} from "@/utils/page-translation-state"
import { sleep } from "@/utils/sleep"
import { ensureInitializedConfig } from "./config"
import { queryTabsWithoutAccessPrompt } from "./tabs-without-access-prompt"

const log = createLogger("background/context-menu")

/** The browser's own side panel (Chrome's and Edge's); Firefox and Safari show the one in a page. */
const SIDE_PANEL_PAGE = "/sidepanel.html"

/** There while the tab's page has manga translation on. */
const getMangaPageKey = (tabId: number) => `session:mangaPage.${tabId}` as const
const MANGA_PAGE_KEY_PREFIX = "mangaPage."

/** Not our own pages, where nothing could translate a picture: one in Chat is on such a page. */
const PICTURE_ITEM_PAGES = ["http://*/*", "https://*/*", "file:///*"]

/** A page shows its pictures before our script in it listens: it is told again for this long. */
const PICTURE_RESEND = { everyMs: 250, times: 40 }

/**
 * Register all context menu event listeners synchronously
 * This must be called during main() execution to ensure listeners are registered
 * before Chrome completes initialization
 */
export function registerContextMenuListeners(
  waitUntilReady: () => Promise<void>,
  inPagePanels: Pick<InPagePanels, "push">,
) {
  // Firefox for Android has no contextMenus, and an error here would leave out everything
  // index.ts sets up after this, the sign-in check included (startup.test.ts).
  if (!browser.contextMenus) return

  // Listen for config changes to update context menu
  storage.watch<Config>(`local:${CONFIG_STORAGE_KEY}`, async (newConfig) => {
    if (newConfig) {
      // On first start after an update, config migration writes the config before
      // i18n is initialized; Chrome rejects a menu item with title "".
      await waitUntilReady()
      await updateContextMenuItems(newConfig)
    }
  })

  watchMangaAccess(async (allowed) => {
    // The first menu goes by the access it finds.
    if (allowedInMenu === undefined || allowed === allowedInMenu) return
    await waitUntilReady()
    const config = await ensureInitializedConfig()
    if (config) await updateContextMenuItems(config)
  })

  // Listen for tab activation to update menu title
  browser.tabs.onActivated.addListener(async (activeInfo) => {
    await updateTranslateMenuTitle(activeInfo.tabId)
    await updatePictureItems()
  })
  browser.windows.onFocusChanged.addListener(() => updatePictureItems())

  // Listen for tab updates (e.g., navigation)
  browser.tabs.onUpdated.addListener(async (tabId, changeInfo) => {
    if (changeInfo.status === "complete") {
      await updateTranslateMenuTitle(tabId)
      await updatePictureItems()
    }
  })

  // Listen for translation state changes in storage
  // This ensures menu updates when translation is toggled from any UI
  // (floating button, auto-translate, etc.) without interfering with
  // the translation logic in translation-signal.ts
  browser.storage.session.onChanged.addListener(async (changes) => {
    if (Object.keys(changes).some((key) => key.startsWith(MANGA_PAGE_KEY_PREFIX))) {
      await updatePictureItems()
    }
    for (const [key, change] of Object.entries(changes)) {
      // Check if this is a translation state change
      if (key.startsWith(TRANSLATION_STATE_KEY_PREFIX.replace("session:", ""))) {
        const tabId = parseTabIdFromStorageKey(key)

        if (!Number.isNaN(tabId)) {
          // Only update menu if this is the active tab
          const [activeTab] = await queryTabsWithoutAccessPrompt({
            active: true,
            currentWindow: true,
          })
          if (activeTab?.id === tabId) {
            const newValue = change.newValue as { enabled: boolean } | undefined
            await updateTranslateMenuTitle(tabId, newValue?.enabled)
          }
        }
      }
    }
  })

  onMessage("sidePanelMenuOpened", (message) => {
    panelMenuWindowId = message.data.windowId
  })

  onMessage("mangaPageChanged", async ({ data, sender }) => {
    const tabId = sender.tab?.id
    if (tabId === undefined) return
    if (data.on) await storage.setItem(getMangaPageKey(tabId), true)
    else await storage.removeItem(getMangaPageKey(tabId))
  })
  browser.tabs.onRemoved.addListener((tabId) => {
    void storage.removeItem(getMangaPageKey(tabId))
  })

  // Handle menu item clicks
  browser.contextMenus.onClicked.addListener((info, tab) =>
    handleContextMenuClick(info, tab, inPagePanels),
  )
}

/**
 * The window of the browser's own panel last right-clicked, until a menu item picked there takes
 * it. A menu is open in one place at a time, so the last panel to open one is where its item was
 * picked.
 */
let panelMenuWindowId: number | null = null

/**
 * Initialize context menu items based on config
 * This can be called asynchronously after listeners are registered
 */
export async function initializeContextMenu() {
  if (!browser.contextMenus) return

  // Ensure config is initialized before setting up context menu
  const config = await ensureInitializedConfig()
  if (!config) {
    return
  }

  await updateContextMenuItems(config)
}

/** Whether the account may translate pictures, as the menu was last made; undefined before. */
let allowedInMenu: boolean | undefined
let menuUpdate: Promise<unknown> = Promise.resolve()

/**
 * Update context menu items based on config, one update after another: two at once would each
 * create every item.
 */
function updateContextMenuItems(config: Config): Promise<void> {
  const update = menuUpdate.then(() => createContextMenuItems(config))
  menuUpdate = update.catch(() => undefined)
  return update
}

async function createContextMenuItems(config: Config) {
  allowedInMenu = (await readMangaAccess())?.allowed ?? false
  // Remove all existing menu items first
  await browser.contextMenus.removeAll()

  if (isFeatureOn(config, "contextMenu")) {
    if (isShown(config, PAGE_CONTEXT_MENU_ITEM_FEATURES)) {
      browser.contextMenus.create({
        id: MENU_ID_TRANSLATE,
        title: i18n.t("contextMenu.translate"),
        contexts: ["page"],
      })
    }

    for (const item of getSelectionContextMenuItems(config)) {
      browser.contextMenus.create({ ...item, contexts: ["selection"] })
    }

    if (allowedInMenu && isShown(config, PICTURE_CONTEXT_MENU_ITEM_FEATURES)) {
      for (const { id, titleKey } of PICTURE_CONTEXT_MENU_ITEMS) {
        browser.contextMenus.create({
          id,
          title: i18n.t(titleKey),
          contexts: ["image"],
          documentUrlPatterns: PICTURE_ITEM_PAGES,
        })
      }
    }
  }

  // Update translate menu title for current tab
  const [activeTab] = await queryTabsWithoutAccessPrompt({ active: true, currentWindow: true })
  if (activeTab?.id) {
    await updateTranslateMenuTitle(activeTab.id)
  }
  await updatePictureItems()
}

let pictureItemsUpdate = 0

/**
 * Takes the items for pictures out of the menu, which all tabs share, while manga translation is
 * on in the page in front.
 */
async function updatePictureItems() {
  if (!allowedInMenu) return
  const update = ++pictureItemsUpdate
  const [tab] = await queryTabsWithoutAccessPrompt({ active: true, currentWindow: true })
  const visible = tab?.id === undefined || !(await storage.getItem(getMangaPageKey(tab.id)))
  // One that began later has read what is newer.
  if (update !== pictureItemsUpdate) return
  for (const { id } of PICTURE_CONTEXT_MENU_ITEMS) {
    try {
      await browser.contextMenus.update(id, { visible })
    } catch {
      // Not there while its feature is off.
    }
  }
}

/**
 * Update translate menu title based on current translation state
 * @param tabId - The tab ID to check translation state for
 * @param enabled - Optional: if provided, use this value instead of reading from storage
 */
async function updateTranslateMenuTitle(tabId: number, enabled?: boolean) {
  const config = await ensureInitializedConfig()
  if (!config || !isShown(config, PAGE_CONTEXT_MENU_ITEM_FEATURES)) {
    return
  }

  try {
    let isTranslated: boolean
    if (enabled !== undefined) {
      isTranslated = enabled
    } else {
      const state = await storage.getItem<{ enabled: boolean }>(getTranslationStateKey(tabId))
      isTranslated = state?.enabled ?? false
    }

    await browser.contextMenus.update(MENU_ID_TRANSLATE, {
      title: isTranslated ? i18n.t("contextMenu.showOriginal") : i18n.t("contextMenu.translate"),
    })
  } catch {
    // Menu item might not exist if translateEnabled is false
  }
}

/**
 * Handle context menu item click
 */
async function handleContextMenuClick(
  info: Browser.contextMenus.OnClickData,
  tab: Browser.tabs.Tab | undefined,
  inPagePanels: Pick<InPagePanels, "push">,
) {
  const action = getSelectionMenuAction(info.menuItemId, info.selectionText)
  if (action) {
    const panel = await findMenuSidePanel(info, tab)
    if (panel) {
      handSidePanelMenuAction(panel, action, inPagePanels)
      return
    }
  }

  // A menu opened outside any tab, as in the browser's own side panel: Chrome gives it a tab
  // whose id is TAB_ID_NONE, Firefox none at all.
  if (typeof tab?.id !== "number" || tab.id < 0) {
    return
  }

  if (info.menuItemId === MENU_ID_TRANSLATE) {
    await handleTranslateClick(tab.id, tab.url)
    return
  }

  if (action) {
    sendSelectionMenuAction(info, tab.id, action)
    return
  }

  const pictureItem = PICTURE_CONTEXT_MENU_ITEMS.find(({ id }) => id === info.menuItemId)
  if (pictureItem) {
    const picture = {
      kind: pictureItem.kind,
      address: info.srcUrl ?? "",
      inFrame: (info.frameId ?? 0) !== 0,
    }
    void sendPicture(picture, tab.id, tab.url).catch(warnMenuActionNotDelivered)
  }
}

/** Sends the picture an item was picked on to its page, at `url`, once that listens. */
async function sendPicture(
  picture: { kind: ImageTranslationKind; address: string; inFrame: boolean },
  tabId: number,
  url: string | undefined,
) {
  for (let left = PICTURE_RESEND.times; ; left--) {
    try {
      await sendMessage("translatePictureFromContextMenu", picture, { tabId, frameId: 0 })
      return
    } catch (error) {
      await sleep(PICTURE_RESEND.everyMs)
      const isStillThere = left > 0 && (await browser.tabs.get(tabId)).url === url
      if (!isStillThere) throw error
    }
  }
}

/**
 * A menu click can land on a tab with no content script to receive it: a
 * browser page, the Web Store, or a tab left open across an extension update.
 */
function warnMenuActionNotDelivered(error: unknown) {
  log.warn("Failed to deliver context menu action to the tab", { error })
}

/**
 * Whether the menu was opened in a book section of the readfrog.app ebook
 * reader: a blob: frame the site made (see isReadFrogEbookSection). Only its
 * URL is known here.
 */
function isReadFrogEbookSectionFrame(frameUrl: string | undefined) {
  if (!frameUrl?.startsWith("blob:")) {
    return false
  }

  try {
    return env.WXT_OFFICIAL_SITE_ORIGINS.includes(new URL(frameUrl).origin)
  } catch {
    return false
  }
}

/**
 * A selection action goes to the frame the menu was opened in, whose toolbar
 * holds the selection. A book section has no toolbar: the reader relays its
 * selections to the top frame's, so the action goes there, marked as coming
 * from the book. The top frame never saw that right-click, so it acts on the
 * relayed selection, not on its own.
 */
function getSelectionActionDelivery(
  info: Browser.contextMenus.OnClickData,
  tabId: number,
  selectionText: string,
) {
  if (typeof info.frameId !== "number") {
    return { target: tabId, data: { selectionText } }
  }

  if (isReadFrogEbookSectionFrame(info.frameUrl)) {
    return { target: { tabId, frameId: 0 }, data: { selectionText, fromEbookSection: true } }
  }

  return { target: { tabId, frameId: info.frameId }, data: { selectionText } }
}

/** Sends a selection's menu item to the toolbar in the tab that acts on it. */
function sendSelectionMenuAction(
  info: Browser.contextMenus.OnClickData,
  tabId: number,
  action: SelectionMenuAction,
) {
  const { target, data } = getSelectionActionDelivery(info, tabId, action.selectionText)
  const sent =
    action.kind === "translate"
      ? sendMessage("openSelectionTranslationFromContextMenu", data, target)
      : action.kind === "readAloud"
        ? sendMessage("readAloudSelectionFromContextMenu", data, target)
        : sendMessage(
            "openSelectionCustomActionFromContextMenu",
            { actionId: action.actionId, ...data },
            target,
          )
  void sent.catch(warnMenuActionNotDelivered)
}

function isExtensionPage(
  url: string | undefined,
  path: Parameters<typeof browser.runtime.getURL>[0],
) {
  return url !== undefined && url.split(/[?#]/, 1)[0] === browser.runtime.getURL(path)
}

type MenuSidePanel = { kind: "window"; windowId: number } | { kind: "tab"; tabId: number }

/**
 * The side panel the menu was opened in, if it was: the browser's own, which is in no tab, or the
 * one in a page, which is a frame of its tab. It is an extension page, where the content runtime
 * that acts on the menu elsewhere doesn't run. The browser's own says which window it is in as it
 * is right-clicked; without word from it (the background restarted while the menu was open), it is
 * the focused window's.
 */
async function findMenuSidePanel(
  info: Browser.contextMenus.OnClickData,
  tab: Browser.tabs.Tab | undefined,
): Promise<MenuSidePanel | null> {
  // A frame's own URL, or the page's for its top frame.
  const menuUrl = info.frameUrl ?? info.pageUrl
  if (isExtensionPage(menuUrl, IN_PAGE_PANEL_PAGE)) {
    return typeof tab?.id === "number" && tab.id >= 0 ? { kind: "tab", tabId: tab.id } : null
  }
  if (isExtensionPage(menuUrl, SIDE_PANEL_PAGE)) {
    const windowId = panelMenuWindowId
    panelMenuWindowId = null
    if (windowId !== null) return { kind: "window", windowId }
    const window = await browser.windows.getLastFocused().catch((error: unknown) => {
      log.warn("Failed to read the window of the side panel's menu", { error })
      return null
    })
    return typeof window?.id === "number" ? { kind: "window", windowId: window.id } : null
  }
  return null
}

/**
 * A selection's menu item picked in the side panel, which acts on it itself as a page's toolbar
 * does: the browser's own panels all hear it, and the one in the window takes it; the panel in a
 * page is handed it by its shell.
 */
function handSidePanelMenuAction(
  panel: MenuSidePanel,
  action: SelectionMenuAction,
  inPagePanels: Pick<InPagePanels, "push">,
) {
  const handed =
    panel.kind === "tab"
      ? inPagePanels.push(panel.tabId, { kind: "menuAction", action })
      : sendMessage("sidePanelMenuAction", { windowId: panel.windowId, action })
  void handed.catch((error: unknown) =>
    log.warn("Failed to hand the menu's action to the side panel", { error }),
  )
}

/**
 * Handle translate menu click - toggle page translation
 */
async function handleTranslateClick(tabId: number, tabUrl?: string) {
  const isCurrentlyTranslated = await getPageTranslationEnabled(tabId)
  const newState = !isCurrentlyTranslated

  if (!newState) {
    await setPageTranslationEnabled(tabId, false, tabUrl, true)
    void sendMessage("notifyTranslationStateChanged", { enabled: false }, tabId).catch(
      warnMenuActionNotDelivered,
    )
  }

  // Notify content script in that specific tab
  void sendMessage(
    "askManagerToTogglePageTranslation",
    {
      enabled: newState,
      analyticsContext: newState
        ? createFeatureUsageContext(
            ANALYTICS_FEATURE.PAGE_TRANSLATION,
            ANALYTICS_SURFACE.CONTEXT_MENU,
          )
        : undefined,
    },
    tabId,
  ).catch(warnMenuActionNotDelivered)

  // Update menu title immediately
  await updateTranslateMenuTitle(tabId, newState)
}
