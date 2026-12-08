/**
 * Migration script from v143 to v144.
 *
 * The fallback voice (`tts.defaultVoice`) still on en-US-DavisNeural, the
 * default before 2026-06-19 (#1711), moves to en-US-AndrewMultilingualNeural,
 * the default since. Davis reads English only, and read aloud gives the
 * fallback voice text whose language it can't tell, in any script. A stored
 * config cannot tell a voice the user picked from the one it started on, so a
 * picked Davis moves too. Every other fallback voice stays, and so do the
 * voices of each language (`tts.languageVoices`).
 *
 * `tts` is not synced to the cloud, so no read conversion is needed (SYNC.md).
 *
 * Idempotent: a config with nothing to move is returned by identity. A missing
 * or malformed section is left for the schema parse that follows.
 *
 * IMPORTANT: The voices are hardcoded inline. Migration scripts are frozen
 * snapshots - never import constants, helpers, or shared types.
 */

const OLD_DEFAULT_VOICE = "en-US-DavisNeural"

const NEW_DEFAULT_VOICE = "en-US-AndrewMultilingualNeural"

function isPlainObject(value: unknown): value is Record<string, any> {
  return !!value && typeof value === "object" && !Array.isArray(value)
}

export function migrate(oldConfig: any): any {
  if (
    !isPlainObject(oldConfig) ||
    !isPlainObject(oldConfig.tts) ||
    oldConfig.tts.defaultVoice !== OLD_DEFAULT_VOICE
  ) {
    return oldConfig
  }
  return { ...oldConfig, tts: { ...oldConfig.tts, defaultVoice: NEW_DEFAULT_VOICE } }
}
