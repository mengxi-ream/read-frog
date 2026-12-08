import { createMovedSettingAtoms } from "@/utils/atoms/moved-setting"
import { FOLLOW_SELECTION_SETTING } from "@/utils/config/moved-settings"

/**
 * "Translate what I select on the page": `sidePanel.followSelection` in the
 * config, which the pages' content scripts read, since they are the ones that
 * send each selection over (bindSidePanelSelectionForwarding; an iframe sends
 * only where the content runtime runs in it).
 */
export const followSelectionAtom = createMovedSettingAtoms(FOLLOW_SELECTION_SETTING).setting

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
