import type { ExperimentVariant } from "@/types/analytics"
import { EXPERIMENT_VARIANTS } from "@/types/analytics"
import { Sha256Hex } from "@/utils/hash"

/**
 * The subtitle-position experiment. With the subtitles in the lower half of a YouTube watch
 * page, `control` moves them up by the controls' height whenever the controls show and back
 * down when they hide; `test` keeps them still, never lower than just above the controls.
 * Other players, and subtitles dragged into the upper half, are the same in both arms and
 * take no part.
 *
 * The key names the experiment to our API, salts the hash, and is the PostHog flag key in
 * `$feature/subtitle-position`.
 */
export const SUBTITLE_POSITION_EXPERIMENT = "subtitle-position"

/**
 * The end of 2027-03-31 UTC. From then on no video gets an arm, whatever the API says, and
 * the API is no longer asked: the subtitles stay as they were (as in control), with no
 * exposure and no counts. Forgetting to stop the experiment can't keep it on.
 */
export const SUBTITLE_POSITION_EXPERIMENT_ENDS_AT = Date.UTC(2027, 3, 1)

export function hasSubtitlePositionExperimentEnded(now: number): boolean {
  return now >= SUBTITLE_POSITION_EXPERIMENT_ENDS_AT
}

/**
 * An install's arm: the first 32 bits of SHA-256 over the experiment key and the analytics
 * install ID (PostHog's distinct ID), even to `control` and odd to `test`. It depends on the
 * install ID alone, so an install keeps its arm across restarts and days.
 */
export function assignSubtitlePositionVariant(installId: string): ExperimentVariant {
  const bucket = Number.parseInt(Sha256Hex(SUBTITLE_POSITION_EXPERIMENT, installId).slice(0, 8), 16)
  return EXPERIMENT_VARIANTS[bucket % EXPERIMENT_VARIANTS.length]!
}
