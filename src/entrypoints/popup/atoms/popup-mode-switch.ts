import type { PopupModeSwitchEnrollment } from "@/utils/experiments/popup-mode-switch"
import { atom } from "jotai"

/** Hydrated before the first render, so no arm is ever swapped for the other on screen. */
export const popupModeSwitchAtom = atom<PopupModeSwitchEnrollment | null>(null)
