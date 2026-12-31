/**
 * Migration script from v161 to v162.
 *
 * Adds `manga`: `enabled`, simple mode's switch for manga translation, on, and
 * `autoTranslatePatterns`, the sites whose manga is translated as it opens,
 * none.
 *
 * Each is added only where it is missing: a UI context that loaded ahead of
 * this migration and saved a setting has stored it already, with the config
 * still marked v161.
 *
 * IMPORTANT: Migration scripts are frozen snapshots - never import constants,
 * helpers, or shared types.
 */

function isPlainObject(value: unknown): value is Record<string, any> {
  return !!value && typeof value === "object" && !Array.isArray(value)
}

export function migrate(oldConfig: any): any {
  if (!isPlainObject(oldConfig)) {
    return oldConfig
  }

  const manga = isPlainObject(oldConfig.manga) ? oldConfig.manga : {}

  return {
    ...oldConfig,
    manga: {
      ...manga,
      enabled: typeof manga.enabled === "boolean" ? manga.enabled : true,
      autoTranslatePatterns: Array.isArray(manga.autoTranslatePatterns)
        ? manga.autoTranslatePatterns
        : [],
    },
  }
}
