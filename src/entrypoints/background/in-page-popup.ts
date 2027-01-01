import type { InPagePopupHostInfo } from "@/utils/in-page-popup"
import type { onMessage } from "@/utils/message"
import { storage } from "#imports"
import { getRandomUUID } from "@/utils/crypto-polyfill"
import { sendMessage } from "@/utils/message"
import { getPageTranslationEnabled } from "@/utils/page-translation-state"
import { createTabTurns } from "./tab-turns"

/** In `storage.session` while the tab's popup is open: the token the gear says hello to it with. */
function openPopupKey(tabId: number) {
  return `session:inPagePopup:${tabId}` as const
}

/** To the tab's top frame, where the popup's own tab answers what the toolbar's popup asks it. */
const TOP_FRAME = { frameId: 0 } as const

function senderTabId(sender: { tab?: { id?: number } }): number {
  const tabId = sender.tab?.id
  if (typeof tabId !== "number") throw new Error("The popup's tab is unknown")
  return tabId
}

interface WindowsApi {
  get: (windowId: number) => Promise<{ type?: string }>
}

interface TabsApi {
  onRemoved: { addListener: (callback: (tabId: number) => void) => void }
}

/**
 * The popup in a tab's page (utils/in-page-popup.ts): the gear opens it with a token, which the
 * popup's frame takes the gear's hello by, and tells the background as it closes. What the
 * popup can't ask the browser for from the page, the background does for the tab that asks.
 */
export function setupInPagePopupMessageHandler({
  registerMessageHandler,
  windows,
  tabs,
}: {
  registerMessageHandler: typeof onMessage
  windows: WindowsApi | undefined
  tabs: TabsApi | undefined
}) {
  /**
   * The tab's open or close in progress. A close reads the token before it removes it, so an open
   * between the two would have its new token removed, and its popup would never connect.
   */
  const inTurn = createTabTurns()

  registerMessageHandler("openInPagePopup", async ({ sender }) => {
    const tabId = sender.tab?.id
    if (typeof tabId !== "number" || sender.frameId !== 0) return null
    return inTurn(tabId, async () => {
      const token = getRandomUUID()
      await storage.setItem(openPopupKey(tabId), token)
      return token
    })
  })
  registerMessageHandler("inPagePopupClosed", async ({ sender, data }) => {
    const tabId = sender.tab?.id
    if (typeof tabId !== "number") return
    return inTurn(tabId, async () => {
      // The gear may have opened it again since, with a new token.
      if ((await storage.getItem<string>(openPopupKey(tabId))) === data.token) {
        await storage.removeItem(openPopupKey(tabId))
      }
    })
  })
  registerMessageHandler(
    "getInPagePopupHost",
    async ({ sender }): Promise<InPagePopupHostInfo | null> => {
      const tab = sender.tab
      if (typeof tab?.id !== "number" || typeof tab.windowId !== "number") return null
      const token = await storage.getItem<string>(openPopupKey(tab.id))
      if (!token) return null
      const [windowType, pageTranslationEnabled] = await Promise.all([
        windows?.get(tab.windowId).then(
          (window) => window.type,
          () => undefined,
        ),
        getPageTranslationEnabled(tab.id),
      ])
      return {
        tabId: tab.id,
        windowId: tab.windowId,
        windowType,
        url: tab.url ?? "",
        pageTranslationEnabled,
        token,
      }
    },
  )
  registerMessageHandler("getOwnTabDifficultWordsState", ({ sender }) =>
    sendMessage("getDifficultWordsState", undefined, { tabId: senderTabId(sender), ...TOP_FRAME }),
  )
  registerMessageHandler("setOwnTabDifficultWordsEnabled", ({ sender, data }) =>
    sendMessage("setDifficultWordsEnabled", data, { tabId: senderTabId(sender), ...TOP_FRAME }),
  )
  registerMessageHandler("getOwnTabMangaState", ({ sender }) =>
    sendMessage("getMangaTabState", undefined, { tabId: senderTabId(sender), ...TOP_FRAME }),
  )
  registerMessageHandler("setOwnTabMangaEnabled", ({ sender, data }) =>
    sendMessage("setMangaEnabled", data, { tabId: senderTabId(sender), ...TOP_FRAME }),
  )
  registerMessageHandler("undoOwnTabMangaAdaptation", ({ sender }) =>
    sendMessage("undoMangaAdaptation", undefined, { tabId: senderTabId(sender), ...TOP_FRAME }),
  )
  registerMessageHandler("startOwnTabPicturePicking", ({ sender }) =>
    sendMessage("startPicturePicking", undefined, { tabId: senderTabId(sender), ...TOP_FRAME }),
  )
  registerMessageHandler("toggleOwnTabPageTranslationDiagnostics", ({ sender }) =>
    sendMessage("togglePageTranslationDiagnostics", undefined, {
      tabId: senderTabId(sender),
      ...TOP_FRAME,
    }),
  )

  tabs?.onRemoved.addListener((tabId) => {
    void storage.removeItem(openPopupKey(tabId))
  })
}
