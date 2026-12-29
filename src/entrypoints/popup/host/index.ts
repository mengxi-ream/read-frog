import type { PopupHost } from "./types"
import { toolbarPopupHost } from "./toolbar"

let current: PopupHost = toolbarPopupHost

/**
 * Where this popup runs, set once before it renders (popup/render.tsx). A module's, not a React
 * context's: the popup's atoms read the tab outside React.
 */
export function setPopupHost(host: PopupHost): void {
  current = host
}

export function popupHost(): PopupHost {
  return current
}

/** The address of the page the popup is for; undefined where there is none. */
export async function readPopupTabUrl(): Promise<string | undefined> {
  return (await current.readTab())?.url || undefined
}
