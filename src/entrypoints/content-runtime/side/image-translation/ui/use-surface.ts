import { createContext, use } from "react"

/** The root of the controller's surface (../surface.ts). */
export const SurfaceContext = createContext<HTMLElement | null>(null)

/** What dialogs, cards, lists and hints of picture translation are drawn in. */
export function useSurface(): HTMLElement {
  const root = use(SurfaceContext)
  if (!root) throw new Error("Nothing of picture translation is drawn outside its surface")
  return root
}
