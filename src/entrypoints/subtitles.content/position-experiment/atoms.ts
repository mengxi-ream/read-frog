import type { ExperimentVariant } from "@/types/analytics"
import { atom } from "jotai"
import { currentVideoIdAtom } from "../atoms"

/**
 * One video's part in the subtitle-position experiment (utils/experiments/subtitle-position.ts),
 * settled when its subtitles first come on and kept until the next video, so the subtitles
 * never change rules halfway through.
 */
export interface SubtitlePositionSession {
  videoId: string
  /** False while the background is asked; the arm can't change after. */
  settled: boolean
  /** The arm, or null when the experiment doesn't take this video: the subtitles as they were. */
  variant: ExperimentVariant | null
  /** The subtitles have shown in the experiment's place under its arm's rule; use is counted. */
  exposed: boolean
}

export const subtitlePositionSessionAtom = atom<SubtitlePositionSession | null>(null)

/**
 * The player's controls' height, in px, as last measured while they showed. The test arm
 * keeps the subtitles above it while the controls are hidden too, so until it has been
 * measured the subtitles are placed as in control.
 */
export const shownControlsHeightAtom = atom<number | null>(null)

/** This video's session, or null while there is none for the video now playing. */
export const currentSubtitlePositionSessionAtom = atom((get) => {
  const session = get(subtitlePositionSessionAtom)
  return session && session.videoId === get(currentVideoIdAtom) ? session : null
})

/**
 * Whether the subtitles hold still above the controls when in the lower half: the test arm,
 * once the controls' height is known.
 */
export const stableSubtitlePositionAtom = atom(
  (get) =>
    get(currentSubtitlePositionSessionAtom)?.variant === "test" &&
    get(shownControlsHeightAtom) !== null,
)
