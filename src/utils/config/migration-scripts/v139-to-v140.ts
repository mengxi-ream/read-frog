/**
 * Migration script from v139 to v140
 * - Adds `inputTranslation.hotkey`, what runs input translation: "tripleSpace",
 *   as every config before v140 did, or "custom".
 * - Adds `inputTranslation.shortcut` ("Alt+Shift+I"), the key combination
 *   "custom" listens for. No config chose "custom" before v140, so it is not
 *   checked against the reader's other shortcuts here; the Shortcuts page flags
 *   a clash once it is in use.
 *
 * Idempotent: values already stored are kept, and a config with nothing to add
 * is returned by identity.
 *
 * IMPORTANT: Migration scripts are frozen snapshots - never import constants,
 * helpers, or shared types.
 */

function isPlainObject(value: unknown): value is Record<string, any> {
  return !!value && typeof value === "object" && !Array.isArray(value)
}

export function migrate(oldConfig: any): any {
  if (!isPlainObject(oldConfig) || !isPlainObject(oldConfig.inputTranslation)) {
    return oldConfig
  }

  const inputTranslation = oldConfig.inputTranslation
  const hasHotkey = typeof inputTranslation.hotkey === "string"
  const hasShortcut = typeof inputTranslation.shortcut === "string"
  if (hasHotkey && hasShortcut) {
    return oldConfig
  }

  return {
    ...oldConfig,
    inputTranslation: {
      ...inputTranslation,
      hotkey: hasHotkey ? inputTranslation.hotkey : "tripleSpace",
      shortcut: hasShortcut ? inputTranslation.shortcut : "Alt+Shift+I",
    },
  }
}
