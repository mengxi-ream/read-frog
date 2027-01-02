/**
 * Migration script from v167 to v168
 * - Adds `videoSubtitles.sentenceCut`, whether a long sentence of the subtitles
 *   is broken into short lines ("short") or kept whole ("whole"). Short.
 * - Leaves `videoSubtitles.aiSegmentation` as it is: it is on by default from
 *   this version, but only for new installs.
 *
 * Idempotent: a config that already has the field is returned by identity.
 *
 * IMPORTANT: The default is hardcoded inline. Migration scripts are frozen
 * snapshots - never import constants, helpers, or shared types.
 */

function isPlainObject(value: unknown): value is Record<string, any> {
  return !!value && typeof value === "object" && !Array.isArray(value)
}

export function migrate(oldConfig: any): any {
  if (
    !isPlainObject(oldConfig) ||
    !isPlainObject(oldConfig.videoSubtitles) ||
    typeof oldConfig.videoSubtitles.sentenceCut === "string"
  ) {
    return oldConfig
  }

  return {
    ...oldConfig,
    videoSubtitles: { ...oldConfig.videoSubtitles, sentenceCut: "short" },
  }
}
