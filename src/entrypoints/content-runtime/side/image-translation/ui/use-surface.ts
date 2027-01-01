import { createContext, use } from "react"
import { shadowWrapper } from "../../main"

/** The root of the controller's surface (../surface.ts); null while the side UI will do. */
export const SurfaceContext = createContext<HTMLElement | null>(null)

/** What dialogs, cards, lists and hints of picture translation are drawn in. */
export function useSurface(): HTMLElement {
  return use(SurfaceContext) ?? shadowWrapper ?? document.body
}
