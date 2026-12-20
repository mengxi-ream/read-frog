import type { PanelTarget } from "./host/types"
import type { MenuReadAloudListener } from "@/entrypoints/content-runtime/selection/use-context-menu-read-aloud"
import { useMemo } from "react"
import { useContextMenuReadAloud } from "@/entrypoints/content-runtime/selection/use-context-menu-read-aloud"
import { usePanelHost } from "./host/context"

/**
 * Reads aloud a selection in the panel when Read aloud is picked in its right-click menu, as a
 * page reads one: while the panel's selection is still the one the menu was opened on, that
 * selection as the toolbar reads it (without furigana, never cut short), in the language of the
 * paragraph around it; once it has changed, the menu's text. A page's content runtime hears the
 * menu from the background; the panel has none, and its host hands it on (`watchMenuReadAloud`).
 */
export function useMenuReadAloud(target: PanelTarget | null) {
  const host = usePanelHost()
  const listen = useMemo<MenuReadAloudListener | null>(
    () =>
      target === null
        ? null
        : (read) => host.watchMenuReadAloud(target, (selectionText) => read(selectionText)),
    [host, target],
  )
  useContextMenuReadAloud(listen)
}
