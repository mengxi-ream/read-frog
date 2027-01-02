/**
 * Migration script from v167 to v168
 * - Adds `videoSubtitles.skipLanguages`, the languages whose captions are shown
 *   without a translation. Empty: the list for web pages is not copied.
 * - Adds `videoSubtitles.preferTargetLanguageTrack`, whether a video's own
 *   captions in the target language are shown in place of a translation. Off.
 *
 * Idempotent: a config that already has both is returned by identity.
 *
 * IMPORTANT: The defaults are hardcoded inline. Migration scripts are frozen
 * snapshots - never import constants, helpers, or shared types.
 */

function isPlainObject(value: unknown): value is Record<string, any> {
  return !!value && typeof value === "object" && !Array.isArray(value)
}

export function migrate(oldConfig: any): any {
  if (!isPlainObject(oldConfig) || !isPlainObject(oldConfig.videoSubtitles)) return oldConfig

  const { videoSubtitles } = oldConfig
  const hasList = Array.isArray(videoSubtitles.skipLanguages)
  const hasSwitch = typeof videoSubtitles.preferTargetLanguageTrack === "boolean"
  if (hasList && hasSwitch) return oldConfig

  return {
    ...oldConfig,
    videoSubtitles: {
      ...videoSubtitles,
      skipLanguages: hasList ? videoSubtitles.skipLanguages : [],
      preferTargetLanguageTrack: hasSwitch ? videoSubtitles.preferTargetLanguageTrack : false,
    },
  }
}
