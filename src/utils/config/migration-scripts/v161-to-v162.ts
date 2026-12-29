/**
 * Migration script from v161 to v162.
 *
 * Adds `liveCaptions`: the language a tab's sound is heard as, English to start
 * with, whether the captions show the original beside its translation, and that
 * a sentence is translated while it is still being said.
 *
 * Added only where it is missing: a UI context that loaded ahead of this
 * migration and saved a setting has stored it already, with the config still
 * marked v161. A config that has it is returned by identity.
 *
 * IMPORTANT: The values are hardcoded inline. Migration scripts are frozen
 * snapshots - never import constants, helpers, or shared types.
 */

function isPlainObject(value: unknown): value is Record<string, any> {
  return !!value && typeof value === "object" && !Array.isArray(value)
}

export function migrate(oldConfig: any): any {
  if (!isPlainObject(oldConfig) || isPlainObject(oldConfig.liveCaptions)) {
    return oldConfig
  }

  return {
    ...oldConfig,
    liveCaptions: { sourceLanguage: "en", displayMode: "bilingual", translateWhileSpeaking: true },
  }
}
