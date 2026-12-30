import type { ExperimentVariant } from "@/types/analytics"
import { z } from "zod"
import { storage } from "#imports"
import { EXPERIMENT_VARIANTS } from "@/types/analytics"
import { DEFAULT_ANALYTICS_ENABLED } from "@/utils/constants/analytics"
import { isExtensionExperimentRunning } from "./extension-experiments"

/**
 * The popup-mode-switch experiment: how the popup says that page translation has two modes.
 * `control` keeps the icon beside the Translate button. `test` puts the mode's name in the
 * button's right half, which opens a menu of the two.
 *
 * Only new installs take part, and each draws its arm once, on the device, as it is installed.
 * Whether the experiment runs comes from our API, which knows it by this name. Don't ask PostHog
 * for a flag instead: it bills each request, and the versions that did (1.42.0 to 1.45.1) asked
 * on every start of the service worker.
 */
export const POPUP_MODE_SWITCH_EXPERIMENT = "popup-mode-switch"

/**
 * The start of 2027-02-21 UTC. Installs from then on draw no arm and keep the icon; an install
 * that has an arm keeps it until the experiment stops.
 */
export const POPUP_MODE_SWITCH_ENROLLMENT_ENDS_AT = Date.UTC(2027, 1, 21)

const ENROLLMENT_KEY = "local:popupModeSwitch" as const

const enrollmentSchema = z.object({
  variant: z.enum(EXPERIMENT_VARIANTS),
  /** Whether PostHog has been told that this install saw its arm. */
  exposed: z.boolean(),
})

export type PopupModeSwitchEnrollment = z.infer<typeof enrollmentSchema>

/** Null for an install that has no arm: it keeps the icon, as `control` does. */
export async function readPopupModeSwitchEnrollment(): Promise<PopupModeSwitchEnrollment | null> {
  const parsed = enrollmentSchema.safeParse(await storage.getItem(ENROLLMENT_KEY))
  return parsed.success ? parsed.data : null
}

async function writeEnrollment(enrollment: PopupModeSwitchEnrollment): Promise<void> {
  await storage.setItem(ENROLLMENT_KEY, enrollment)
}

export async function markPopupModeSwitchExposed(variant: ExperimentVariant): Promise<void> {
  await writeEnrollment({ variant, exposed: true })
}

/** What the popup goes by. Until the experiment is known to run, an arm is not shown. */
export interface PopupModeSwitch {
  variant: ExperimentVariant
  running: boolean
}

export async function readPopupModeSwitch(): Promise<PopupModeSwitch | null> {
  const [enrollment, running] = await Promise.all([
    readPopupModeSwitchEnrollment(),
    isExtensionExperimentRunning(POPUP_MODE_SWITCH_EXPERIMENT),
  ])
  return enrollment && { variant: enrollment.variant, running }
}

/** Draws a new install's arm. Call it for a fresh install only, never for an update. */
export async function enrollNewInstall(now = Date.now(), draw = Math.random): Promise<void> {
  // Firefox has analytics off until someone turns it on, so its installs would not be counted.
  if (!DEFAULT_ANALYTICS_ENABLED || now >= POPUP_MODE_SWITCH_ENROLLMENT_ENDS_AT) return
  // Safari reports an install again each time the extension is switched off and on.
  if (await readPopupModeSwitchEnrollment()) return
  await writeEnrollment({ variant: draw() < 0.5 ? "control" : "test", exposed: false })
}
