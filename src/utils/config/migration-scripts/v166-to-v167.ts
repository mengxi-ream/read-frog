/**
 * Migration script from v166 to v167.
 *
 * Adds `pageTranslation.gestures`: what a phone or a tablet translates a
 * paragraph with, a two-finger tap, and the whole page with, a four-finger tap,
 * which they had before there was a setting for it.
 *
 * Each is added only where it is missing: a UI context that loaded ahead of
 * this migration and saved a setting has stored it already, with the config
 * still marked v166.
 *
 * IMPORTANT: Migration scripts are frozen snapshots - never import constants,
 * helpers, or shared types.
 */

function isPlainObject(value: unknown): value is Record<string, any> {
  return !!value && typeof value === "object" && !Array.isArray(value)
}

export function migrate(oldConfig: any): any {
  if (!isPlainObject(oldConfig) || !isPlainObject(oldConfig.pageTranslation)) {
    return oldConfig
  }

  const { pageTranslation } = oldConfig
  const gestures = isPlainObject(pageTranslation.gestures) ? pageTranslation.gestures : {}

  return {
    ...oldConfig,
    pageTranslation: {
      ...pageTranslation,
      gestures: {
        ...gestures,
        paragraph: typeof gestures.paragraph === "string" ? gestures.paragraph : "twoFingerTap",
        page: typeof gestures.page === "string" ? gestures.page : "fourFingerTap",
      },
    },
  }
}
