export type SidePanelShortcutId = "panel" | "translate"

/**
 * The side panel's keys, which the page listens for as it does for Read Frog's other shortcuts
 * (content-runtime/host/bind-side-panel-shortcuts.ts), and the panel while it has the focus.
 * ChromeOS keeps Alt+Shift+S and Alt+Shift+L for itself: a page there never hears them.
 */
export const DEFAULT_SIDE_PANEL_SHORTCUT_KEYS: Record<SidePanelShortcutId, string> = {
  /** Opens the panel as it opens anywhere, on Chat; closes it when it is open. */
  panel: "Alt+Shift+S",
  /** Opens the panel on Translate. */
  translate: "Alt+Shift+L",
}

/**
 * The side panel's keys. Missing means the default key; empty means the user cleared it, or that
 * another shortcut had the default already (v156-to-v157).
 */
export function getSidePanelShortcuts(sidePanel: {
  shortcut?: string
  translateShortcut?: string
}): Record<SidePanelShortcutId, string> {
  return {
    panel: sidePanel.shortcut ?? DEFAULT_SIDE_PANEL_SHORTCUT_KEYS.panel,
    translate: sidePanel.translateShortcut ?? DEFAULT_SIDE_PANEL_SHORTCUT_KEYS.translate,
  }
}
