import type { PopupHost } from "./types"
import { browser } from "#imports"
import { sendMessage } from "@/utils/message"
import { getPageTranslationEnabled } from "@/utils/page-translation-state"

const TOP_FRAME = { frameId: 0 } as const

/** The popup the browser opens from Read Frog's toolbar button, for the window's active tab. */
export const toolbarPopupHost: PopupHost = {
  kind: "toolbar",
  readTab: async () => {
    const [tab] = await browser.tabs.query({ active: true, currentWindow: true })
    return tab?.id === undefined ? undefined : { id: tab.id, url: tab.url ?? "" }
  },
  readWindow: async () => {
    // Firefox on Android has no `windows`.
    const window = await (browser.windows as typeof browser.windows | undefined)?.getCurrent()
    return { id: window?.id ?? null, type: window?.type }
  },
  readPageTranslationEnabled: getPageTranslationEnabled,
  reloadTab: async (tabId) => {
    await browser.tabs.reload(tabId)
  },
  getDifficultWordsState: (tabId) =>
    sendMessage("getDifficultWordsState", undefined, { tabId, ...TOP_FRAME }),
  setDifficultWordsEnabled: (tabId, enabled) =>
    sendMessage("setDifficultWordsEnabled", { enabled }, { tabId, ...TOP_FRAME }),
  togglePageTranslationDiagnostics: (tabId) =>
    sendMessage("togglePageTranslationDiagnostics", undefined, { tabId, ...TOP_FRAME }),
  getMangaTabState: (tabId) => sendMessage("getMangaTabState", undefined, { tabId, ...TOP_FRAME }),
  setMangaEnabled: (tabId, enabled) =>
    sendMessage("setMangaEnabled", { enabled }, { tabId, ...TOP_FRAME }),
  undoMangaAdaptation: (tabId) =>
    sendMessage("undoMangaAdaptation", undefined, { tabId, ...TOP_FRAME }),
  startPicturePicking: (tabId) =>
    sendMessage("startPicturePicking", undefined, { tabId, ...TOP_FRAME }),
  canScriptTab: async (tabId) => {
    try {
      await browser.scripting.executeScript({ target: { tabId, frameIds: [0] }, func: () => {} })
      return true
    } catch {
      return false
    }
  },
  close: () => window.close(),
}
