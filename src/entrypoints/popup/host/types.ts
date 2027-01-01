import type { DifficultWordsTabState } from "@/utils/difficult-words/types"
import type { MangaTabState } from "@/utils/manga/protocol"

/**
 * The tab the popup is for: the window's active tab for the toolbar's popup, the tab whose page
 * shows it for the popup in a page.
 */
export interface PopupTab {
  id: number
  /** Empty where the browser doesn't say. */
  url: string
}

/** The window the popup's tab is in. */
export interface PopupTabWindow {
  id: number | null
  /** As `windows.Window.type`. */
  type: string | undefined
}

/**
 * Where the popup runs, and everything it asks the browser about its tab, which differs between
 * the toolbar's popup (`toolbarPopupHost`) and the popup in a page (`createPagePopupHost`): an
 * extension page in a web page's iframe has no `tabs`, `windows`, `scripting` or
 * `storage.session` in Firefox, and in Safari calling the first three takes the user's page down.
 * The popup reads it with `popupHost()` (host/index.ts).
 */
export interface PopupHost {
  readonly kind: "toolbar" | "page"
  /** Undefined where there is none, as in a window with no tabs. */
  readTab: () => Promise<PopupTab | undefined>
  readWindow: () => Promise<PopupTabWindow>
  readPageTranslationEnabled: (tabId: number) => Promise<boolean>
  reloadTab: (tabId: number) => Promise<void>
  getDifficultWordsState: (tabId: number) => Promise<DifficultWordsTabState>
  setDifficultWordsEnabled: (tabId: number, enabled: boolean) => Promise<DifficultWordsTabState>
  togglePageTranslationDiagnostics: (tabId: number) => Promise<void>
  getMangaTabState: (tabId: number) => Promise<MangaTabState>
  setMangaEnabled: (tabId: number, enabled: boolean) => Promise<MangaTabState>
  undoMangaAdaptation: (tabId: number) => Promise<void>
  /** Has the page outline its pictures, for the reader to pick the one to translate. */
  startPicturePicking: (tabId: number) => Promise<void>
  /** Whether the extension can run scripts in the tab's page, as it could after a refresh. */
  canScriptTab: (tabId: number) => Promise<boolean>
  /**
   * The toolbar's popup closes its window; the popup in a page asks the floating button to take it
   * off, and to put the focus back unless `returnFocus` is false. The browser gives the page the focus
   * itself as the toolbar's popup closes.
   */
  close: (options?: { returnFocus: boolean }) => void
}
