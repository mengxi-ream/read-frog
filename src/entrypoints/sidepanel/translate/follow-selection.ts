import { createMovedSettingAtoms } from "@/utils/atoms/moved-setting"
import { FOLLOW_SELECTION_SETTING } from "@/utils/config/moved-settings"

/**
 * "Translate what I select on the page": `sidePanel.followSelection` in the
 * config, which the pages' content scripts read, since they are the ones that
 * send each selection over (bindSidePanelSelectionForwarding; an iframe sends
 * only where the content runtime runs in it).
 */
export const followSelectionAtom = createMovedSettingAtoms(FOLLOW_SELECTION_SETTING).setting
