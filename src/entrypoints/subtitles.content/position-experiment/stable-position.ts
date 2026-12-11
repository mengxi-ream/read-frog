/** How far above the controls the test arm keeps the subtitles' bottom edge, in px. */
export const STABLE_GAP_ABOVE_CONTROLS_PX = 8

/**
 * The test arm's bottom edge, in percent of the player's height: where the reader put it, but
 * never lower than just above the controls, so it covers the progress bar neither while the
 * controls show nor moves when they hide.
 */
export function getStableBottomPercent({
  userPercent,
  controlsHeight,
  playerHeight,
}: {
  userPercent: number
  controlsHeight: number
  playerHeight: number
}): number {
  if (playerHeight <= 0) {
    return userPercent
  }
  return Math.max(
    userPercent,
    ((controlsHeight + STABLE_GAP_ABOVE_CONTROLS_PX) / playerHeight) * 100,
  )
}
