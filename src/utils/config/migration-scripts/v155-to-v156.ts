/**
 * Migration script from v155 to v156
 * - Adds `translationHub.noteSuggestion`, whether the Translation Hub suggests
 *   words to save after each translation. Off: the hub's switch is its own,
 *   apart from the selection popover's.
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
    !isPlainObject(oldConfig.translationHub) ||
    typeof oldConfig.translationHub.noteSuggestion === "boolean"
  ) {
    return oldConfig
  }

  return {
    ...oldConfig,
    translationHub: { ...oldConfig.translationHub, noteSuggestion: false },
  }
}
