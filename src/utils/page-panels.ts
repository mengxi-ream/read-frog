import { useSyncExternalStore } from "react"

/**
 * What is open over the page. The floating button and the selection toolbar are separate React
 * trees with stores of their own, and on a phone one has to make way for the other: there is no
 * room beside it.
 */
export type PagePanel = "floatingButtonPanel" | "selectionWindow"

const openCounts: Record<PagePanel, number> = { floatingButtonPanel: 0, selectionWindow: 0 }
const listeners = new Set<() => void>()

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

/** Says a panel is open, until what it returns is called: made to be an effect's return value. */
export function markPagePanelOpen(panel: PagePanel): () => void {
  openCounts[panel] += 1
  for (const listener of listeners) listener()
  return () => {
    openCounts[panel] -= 1
    for (const listener of listeners) listener()
  }
}

export function usePagePanelOpen(panel: PagePanel): boolean {
  const isOpen = () => openCounts[panel] > 0
  return useSyncExternalStore(subscribe, isOpen, isOpen)
}
