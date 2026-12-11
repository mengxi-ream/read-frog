/**
 * Migration script from v145 to v146
 * - Adds `videoSubtitles.style.blurTranslation`, whether the translated line
 *   stays blurred until the pointer is on it. Off.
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
  const style = oldConfig?.videoSubtitles?.style
  if (
    !isPlainObject(oldConfig) ||
    !isPlainObject(oldConfig.videoSubtitles) ||
    !isPlainObject(style) ||
    typeof style.blurTranslation === "boolean"
  ) {
    return oldConfig
  }

  return {
    ...oldConfig,
    videoSubtitles: {
      ...oldConfig.videoSubtitles,
      style: { ...style, blurTranslation: false },
    },
  }
}
