/**
 * Whether the browser has a panel the extension can open beside the page:
 * Chrome's and Edge's side panel, or Firefox's sidebar. Safari has neither,
 * and its build leaves the panel page out.
 */
export function hasSidePanel(): boolean {
  return import.meta.env.BROWSER !== "safari"
}

/**
 * Whether the side panel's Translate tool follows the page: on, every page sends each new
 * text selection to the panel. An iframe sends only where the content runtime runs in it (see
 * bindSidePanelSelectionForwarding). A setting of this browser, not of the account, so it
 * stays out of the synced config.
 */
export const SIDE_PANEL_FOLLOW_SELECTION_STORAGE_KEY = "sidePanelFollowSelection"
