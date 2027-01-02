/**
 * The popup's page as the floating button shows it in the page's top frame, beside its gear or, on
 * a phone, from its Toolkit (content-runtime/side/components/floating-button/settings-popover.tsx):
 * in an iframe of this page, which is the popup's own app. Listed in web_accessible_resources.
 */
export const IN_PAGE_POPUP_PAGE = "/in-page-popup.html" as const

/** What the background tells the popup in a page about the tab it is open in. */
export interface InPagePopupHostInfo {
  tabId: number
  windowId: number
  /** As `windows.Window.type`; undefined where the browser has no windows to ask. */
  windowType: string | undefined
  url: string
  pageTranslationEnabled: boolean
  /** What the shell's hello carries. */
  token: string
}

/** From the popup to the shell, over the port. */
export type InPagePopupMessage =
  /** The focus goes back to where it was, unless `returnFocus` is false: then the page has it. */
  | { type: "close"; returnFocus?: boolean }
  /** The popup's content is this tall now: the frame takes the height. */
  | { type: "size"; height: number }
  /** The page loads again, as after the site is turned off or on for Read Frog. */
  | { type: "reload" }
