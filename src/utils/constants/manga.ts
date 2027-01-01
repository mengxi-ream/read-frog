/**
 * Held down, it shows the originals of the manga pages and pictures translated on the page. C for
 * "compare"; Chrome, Edge, Firefox and ChromeOS have no Alt+Shift+C of their own.
 */
export const DEFAULT_ORIGINAL_SHORTCUT_KEY = "Alt+Shift+C"

/**
 * One key for manga pages and pictures. Missing means the default key; empty means the user
 * cleared it, or that another shortcut had the default already (v163-to-v164).
 */
export function getOriginalShortcut(manga: { originalShortcut?: string }): string {
  return manga.originalShortcut ?? DEFAULT_ORIGINAL_SHORTCUT_KEY
}
