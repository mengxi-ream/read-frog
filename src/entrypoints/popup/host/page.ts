import type { PopupHost } from "./types"
import type { ShellConnection } from "@/utils/in-page-frame"
import type { InPagePopupHostInfo, InPagePopupMessage } from "@/utils/in-page-popup"
import { sendMessage } from "@/utils/message"

/**
 * The popup in a page (utils/in-page-popup.ts), beside the floating button. Its tab is the one
 * whose page shows it, which the background named as the popup opened. What it can't ask the
 * browser for from the page, the background does for it, and the floating button takes it off.
 */
export function createPagePopupHost({
  info,
  port,
}: ShellConnection<InPagePopupHostInfo>): PopupHost {
  const post = (message: InPagePopupMessage) => port.postMessage(message)

  return {
    kind: "page",
    readTab: async () => ({ id: info.tabId, url: info.url }),
    readWindow: async () => ({ id: info.windowId, type: info.windowType }),
    // Read by the background as the popup opened: Firefox gives the frame no `storage.session`.
    readPageTranslationEnabled: async () => info.pageTranslationEnabled,
    reloadTab: async () => post({ type: "reload" }),
    getDifficultWordsState: () => sendMessage("getOwnTabDifficultWordsState"),
    setDifficultWordsEnabled: (_tabId, enabled) =>
      sendMessage("setOwnTabDifficultWordsEnabled", { enabled }),
    togglePageTranslationDiagnostics: () => sendMessage("toggleOwnTabPageTranslationDiagnostics"),
    getMangaTabState: () => sendMessage("getOwnTabMangaState"),
    setMangaEnabled: (_tabId, enabled) => sendMessage("setOwnTabMangaEnabled", { enabled }),
    undoMangaAdaptation: () => sendMessage("undoOwnTabMangaAdaptation"),
    startPicturePicking: () => sendMessage("startOwnTabPicturePicking"),
    // The floating button that opened it runs in the page.
    canScriptTab: async () => true,
    close: (options) => post({ type: "close", ...options }),
  }
}

/**
 * Tells the floating button how tall the popup is as it changes (a drawer holds it taller while it
 * is open), and to take it off on Escape. A menu, a select or a drawer open in the popup takes the
 * Escape for itself: Base UI stops it there, before it reaches the window. An Escape that ends
 * typing with an input method (in the language search) is the input method's: Base UI lets it
 * through, and Safari sends it after the typing ended, with key code 229.
 */
export function followPopupInPage(port: MessagePort, root: HTMLElement): void {
  const post = (message: InPagePopupMessage) => port.postMessage(message)
  let height = 0
  new ResizeObserver(() => {
    const next = Math.ceil(root.getBoundingClientRect().height)
    if (next === height) return
    height = next
    post({ type: "size", height })
  }).observe(root)
  window.addEventListener("keydown", (event) => {
    if (event.key !== "Escape" || event.defaultPrevented) return
    if (event.isComposing || event.keyCode === 229) return
    post({ type: "close" })
  })
}
