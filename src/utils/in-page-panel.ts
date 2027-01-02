import type { SidePanelToolRequest } from "@/entrypoints/sidepanel/tools"
import type { SelectionMenuAction } from "@/utils/context-menu"

/**
 * The side panel where the browser can't open its own panel beside the page: Firefox, Safari, Edge
 * on Android, Chromium before 116, Opera before 135, a popup window or an installed app's, and a
 * browser that turns `sidePanel.open()` down (360's). The page's top frame shows it at the right,
 * or on a phone over the page, in an iframe of this page (content-runtime/side/in-page-panel.ts),
 * which is the side panel's own app. Listed in web_accessible_resources.
 */
export const IN_PAGE_PANEL_PAGE = "/in-page-panel.html" as const

export interface InPagePanelPage {
  title: string
  url: string
}

/**
 * The panel's width on `<html>` while it is open, for our UI fixed to the right edge to keep clear
 * of. Not set on a phone, where the panel is over the page rather than beside it. Zero in an
 * element other than `<html>` that is full screen: the panel is under it then, and our UI that
 * follows it there (the selection's, the subtitles sidebar) has the whole screen.
 */
export const IN_PAGE_PANEL_WIDTH_VAR = "--read-frog-in-page-panel-width"

/**
 * A `margin-right` for our UI fixed to the window's right edge: the panel's width while it is
 * open, which moves the UI left of it, and nothing while it is closed or the UI is in an element
 * that is full screen.
 */
export const CLEAR_OF_IN_PAGE_PANEL = `var(${IN_PAGE_PANEL_WIDTH_VAR}, 0px)`

/**
 * A `left` for our dialogs centred in the window, which with the panel open centres them in the
 * part of the window left of it. They keep their own `translate` back by half their width.
 */
export const CENTERED_LEFT_OF_IN_PAGE_PANEL = `calc((100% - ${CLEAR_OF_IN_PAGE_PANEL}) / 2)`

/**
 * Where the panel starts, in the page's window coordinates, while it is open in this page: our UI
 * laid out in the window in script keeps left of it. Null while it is closed, on a phone, whose
 * panel is over the page, and while another element than the whole page is full screen: the panel
 * is under that then.
 */
export function readInPagePanelLeft(): number | null {
  const fullscreen = document.fullscreenElement
  if (fullscreen && fullscreen !== document.documentElement) return null
  const width = Number.parseFloat(
    getComputedStyle(document.documentElement).getPropertyValue(IN_PAGE_PANEL_WIDTH_VAR),
  )
  // Fixed to the right of the window's content, which a page's scroll bar is beside.
  return width > 0 ? document.documentElement.clientWidth - width : null
}

/** What the panel is handed while it is open: things the page or the background asked for. */
export type InPagePanelPush =
  | { kind: "selection"; text: string }
  | { kind: "tool"; request: SidePanelToolRequest }
  | { kind: "conversation"; chatId: string }
  | { kind: "page"; page: InPagePanelPage }
  /** An item of the right-click menu of a selection in the panel was picked. */
  | { kind: "menuAction"; action: SelectionMenuAction }

/** What the background tells a panel about the tab it is open in. */
export interface InPagePanelHostInfo {
  tabId: number
  windowId: number
  /** What the shell's hello carries. */
  token: string
  page: InPagePanelPage
}

/** From the shell to the panel, over the port. `back`: a phone's Back button was pressed. */
export type InPagePanelShellMessage = { type: "push"; push: InPagePanelPush } | { type: "back" }

/**
 * From the panel to the shell, over the port. From a phone's: `stay`, as Back closed something in
 * the panel, and `touch`, for each time the user touches it.
 */
export type InPagePanelMessage = { type: "ready" | "close" | "stay" | "touch" }
