import type { SidePanelToolRequest } from "../tools"
import type { ActivePage, PageState } from "@/utils/chat/page-state"
import type { SelectionMenuAction } from "@/utils/context-menu"

export type PanelSide = "left" | "right"

/**
 * What the panel belongs to: a window for the browser's own panel, which shows beside every tab
 * of it, or one tab for the panel in a page.
 */
export type PanelTarget =
  | { kind: "window"; windowId: number }
  | { kind: "tab"; tabId: number; windowId: number }

export interface CurrentConversation {
  /** Null until the panel's conversation is known. */
  chatId: string | null
  open: (chatId: string) => void
  startNew: () => void
}

/** Where a panel keeps which conversation it shows, and hears of one the background points it at. */
export interface ConversationStore {
  read: () => Promise<string | null>
  keep: (chatId: string) => Promise<void>
  watch: (onChange: (chatId: string) => void) => () => void
}

/** A value read now and heard of as it changes, as `useSyncExternalStore` takes one. */
export interface PanelStore<T> {
  get: () => T
  subscribe: (onChange: () => void) => () => void
}

/**
 * Where the panel runs, and everything it asks the browser for, which differs between the
 * browser's own panel (`browserPanelHost`) and the panel in a page (`createPagePanelHost`): an
 * extension page in a web page's iframe has no `tabs`, `windows` or `scripting` in Firefox, and
 * in Safari calling them takes the user's page down. The panel's components read it with
 * `usePanelHost` (host/context.ts), or through the hooks in host/hooks.ts. Each `watch…` calls
 * back until the function it returns is called.
 */
export interface PanelHost {
  readonly kind: "browser" | "page"
  /** Null until it is known. */
  readonly target: PanelStore<PanelTarget | null>
  readSide: () => Promise<PanelSide>
  /** The page beside the panel, now and as it changes; null for one Chat has nothing to say about. */
  watchActivePage: (target: PanelTarget, onChange: (page: ActivePage | null) => void) => () => void
  readPageState: (tabId: number) => Promise<PageState>
  conversationStore: (target: PanelTarget) => ConversationStore
  /** Each tool a shortcut, a follow-up, Ask Chat or a page's question asks the panel for. */
  watchRequestedTools: (
    target: PanelTarget,
    show: (request: SidePanelToolRequest) => void,
  ) => () => void
  /** Each selection made on the panel's pages while the page sends them. */
  watchPageSelection: (target: PanelTarget, follow: (text: string) => void) => () => void
  /**
   * Each item of the right-click menu picked on a selection in the panel. The background sends a
   * menu's item to the page it was opened on, which the panel isn't: it hands these to the panel.
   */
  watchMenuAction: (
    target: PanelTarget,
    handle: (action: SelectionMenuAction) => void,
  ) => () => void
  /**
   * Called once the panel watches what it is handed (`usePanelReady`): what was handed to it
   * before reaches it then.
   */
  ready: () => void
  /** Asks the user to let Read Frog read sites; null where the panel can't ask from where it is. */
  readonly requestSiteAccess: ((origins: string[]) => Promise<boolean>) | null
  /**
   * Closes the panel, for the panel's key, and for the close button of the panel in a page: the
   * browser draws one on its own panel.
   */
  readonly close: () => void
}
