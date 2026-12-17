import type { Config } from "@/types/config/config"

/**
 * Whether the browser has a panel the extension can open beside the page:
 * Chrome's and Edge's side panel, or Firefox's sidebar. Safari has neither,
 * and its build leaves the panel page out.
 */
export function hasSidePanel(): boolean {
  return import.meta.env.BROWSER !== "safari"
}

/**
 * Whether there is a side panel for the user: the browser has one, and simple mode has not
 * turned it off.
 */
export function isSidePanelEnabled(config: Pick<Config, "sidePanel">): boolean {
  return hasSidePanel() && config.sidePanel.enabled
}

/**
 * Whether a click in the page can open the panel. Firefox opens its sidebar from the extension's
 * own controls only, never from a page's click (side-panel-commands.ts).
 */
export function canPageOpenSidePanel(): boolean {
  return hasSidePanel() && import.meta.env.BROWSER !== "firefox"
}
