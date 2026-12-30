import type { ExperimentVariant } from "@/types/analytics"
import {
  enrollNewInstall,
  markPopupModeSwitchExposed,
  POPUP_MODE_SWITCH_EXPERIMENT,
  readPopupModeSwitchEnrollment,
} from "@/utils/experiments/popup-mode-switch"
import { onMessage } from "@/utils/message"
import { captureExperimentExposedInBackground } from "./analytics"
import { refreshExtensionExperiments } from "./extension-experiments"

function captureExposure(variant: ExperimentVariant): Promise<boolean> {
  return captureExperimentExposedInBackground({
    event: "experiment_exposed",
    properties: {
      experiment: POPUP_MODE_SWITCH_EXPERIMENT,
      variant,
      "$feature/popup-mode-switch": variant,
    },
  })
}

let lastRecord: Promise<void> = Promise.resolve()

/**
 * Tells PostHog, once per install, that the popup showed the install its arm. With analytics
 * off nothing is sent or marked, so an install that turns it on later still counts from then.
 */
export function recordPopupModeSwitchExposure(): Promise<void> {
  // One at a time: two popups opened together would both find the install not yet exposed.
  lastRecord = lastRecord
    .catch(() => undefined)
    .then(async () => {
      const enrollment = await readPopupModeSwitchEnrollment()
      if (!enrollment || enrollment.exposed) return
      if (await captureExposure(enrollment.variant)) {
        await markPopupModeSwitchExposed(enrollment.variant)
      }
    })
  return lastRecord
}

/**
 * Draws a new install's arm and asks our API at once whether the experiment runs, so that the
 * answer is there when the popup first opens. The ask isn't waited for: it can take seconds.
 */
export async function joinPopupModeSwitch(): Promise<void> {
  await enrollNewInstall()
  if (await readPopupModeSwitchEnrollment()) void refreshExtensionExperiments()
}

/**
 * The popup sends this rather than the event: it can close before a request leaves it. Asking
 * here is how an install learns that the experiment has stopped: its next popup goes by it.
 */
export function setupPopupModeSwitchHandler(): void {
  onMessage("popupModeSwitchShown", async ({ data: { armShown } }) => {
    void refreshExtensionExperiments()
    if (armShown) await recordPopupModeSwitchExposure()
  })
}
