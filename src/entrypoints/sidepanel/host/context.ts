import type { PanelHost } from "./types"
import { createContext, use } from "react"
import { browserPanelHost } from "./browser"

/** The host of the panel the components are in: the browser's own panel unless one is given. */
export const PanelHostContext = createContext<PanelHost>(browserPanelHost)

export function usePanelHost(): PanelHost {
  return use(PanelHostContext)
}
