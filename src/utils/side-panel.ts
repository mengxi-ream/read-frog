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
 * Whether the side panel feature is currently enabled for the user: the browser
 * must support a side panel / sidebar and the Side panel beta toggle must be on.
 */
export function isSidePanelEnabled(config: Pick<Config, "betaExperience">): boolean {
  return hasSidePanel() && config.betaExperience.sidePanel
}
