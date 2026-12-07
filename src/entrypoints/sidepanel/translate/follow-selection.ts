import { atom } from "jotai"
import { z } from "zod"
import { storageAdapter } from "@/utils/atoms/storage-adapter"
import { createLogger } from "@/utils/logging/logger"
import { SIDE_PANEL_FOLLOW_SELECTION_STORAGE_KEY } from "@/utils/side-panel"

const log = createLogger("sidepanel/follow-selection")
const followSelectionSchema = z.boolean()

const baseFollowSelectionAtom = atom(false)

baseFollowSelectionAtom.onMount = (setAtom) => {
  void storageAdapter
    .get(SIDE_PANEL_FOLLOW_SELECTION_STORAGE_KEY, false, followSelectionSchema)
    .then(setAtom)
  return storageAdapter.watch<boolean>(SIDE_PANEL_FOLLOW_SELECTION_STORAGE_KEY, setAtom)
}

/**
 * "Translate what I select on the page". Stored where the pages' content scripts read it,
 * since they are the ones that send each selection over.
 */
export const followSelectionAtom = atom(
  (get) => get(baseFollowSelectionAtom),
  async (get, set, next: boolean) => {
    const previous = get(baseFollowSelectionAtom)
    set(baseFollowSelectionAtom, next)
    try {
      await storageAdapter.set(SIDE_PANEL_FOLLOW_SELECTION_STORAGE_KEY, next, followSelectionSchema)
    } catch (error) {
      log.error("Failed to save the follow-selection switch", { error })
      set(baseFollowSelectionAtom, previous)
    }
  },
)

/**
 * Whether a selection should land in this panel: the Translate tool is the one showing, its
 * switch is on, and the selection came from a tab in the panel's own window, since every open
 * panel hears every page.
 */
export function shouldFollowSelection({
  shown,
  followSelection,
  panelWindowId,
  senderWindowId,
}: {
  shown: boolean
  followSelection: boolean
  panelWindowId: number | null
  senderWindowId: number | undefined
}): boolean {
  return shown && followSelection && panelWindowId !== null && senderWindowId === panelWindowId
}
