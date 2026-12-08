import { THEME_SETTING } from "@/utils/config/moved-settings"
import { createMovedSettingAtoms } from "./moved-setting"

const atoms = createMovedSettingAtoms(THEME_SETTING)

// Only export this for top-level hydration before ThemeProvider mounts.
export const baseThemeModeAtom = atoms.base

export const themeModeAtom = atoms.setting
