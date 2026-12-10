/**
 * The browser keyboard shortcuts that open the side panel, as `commands` in the manifest
 * (wxt.config.ts). They are the browser's, not keys the page listens for: Firefox opens its
 * sidebar only from an extension's own command, toolbar button, menu item or page, never from
 * a page's key or click (checked in Firefox 162). Users change them in the browser's shortcut
 * settings.
 */
export const SIDE_PANEL_COMMANDS = {
  /** Opens the panel as it opens anywhere, on Chat; closes it when it is open. */
  panel: "open-side-panel",
  /** Opens the panel on Translate. */
  translate: "open-side-panel-translate",
} as const

export type SidePanelCommandId = keyof typeof SIDE_PANEL_COMMANDS

/** The keys the manifest suggests; a browser leaves one unset when another extension has it. */
export const DEFAULT_SIDE_PANEL_COMMAND_KEYS: Record<SidePanelCommandId, string> = {
  panel: "Alt+Shift+S",
  translate: "Alt+Shift+L",
}

/**
 * A command's suggested keys, on Windows, macOS and Linux only. ChromeOS keeps Alt+Shift+S and
 * Alt+Shift+L for itself (see BUILT_IN_ACTION_DEFAULT_SHORTCUTS), and with no `default` a
 * Chromebook starts these commands with no key, which the user sets in Chrome's settings.
 */
export function getSidePanelSuggestedKeys(key: string) {
  return { windows: key, mac: key, linux: key }
}
