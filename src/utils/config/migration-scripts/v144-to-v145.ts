/**
 * Migration script from v144 to v145.
 *
 * A fallback voice (`tts.defaultVoice`) still on one of the defaults before
 * 2026-06-19 (#1711) moves to en-US-AndrewMultilingualNeural, the default
 * since. Those are en-US-GuyNeural, the default from the start of Edge TTS
 * (#993) and what v053-to-v054 gave older configs, and en-US-DavisNeural, the
 * default from 2026-04-09 (#1302). Both read English only, and read aloud
 * gives the fallback voice text whose language it can't tell, in any script.
 * A stored config cannot tell a voice the user picked from the one it started
 * on, so a picked Guy or Davis moves too. Every other fallback voice stays,
 * and so do the voices of each language (`tts.languageVoices`).
 *
 * The fallback voice is synced. A read conversion (`READ_CONVERSIONS`) reads a
 * Guy or Davis the cloud had before this migration as the migration leaves it,
 * so the update sends nothing (SYNC.md).
 *
 * Idempotent: a config with nothing to move is returned by identity. A missing
 * or malformed section is left for the schema parse that follows.
 *
 * IMPORTANT: The voices are hardcoded inline. Migration scripts are frozen
 * snapshots - never import constants, helpers, or shared types.
 */

const OLD_DEFAULT_VOICES: readonly unknown[] = ["en-US-GuyNeural", "en-US-DavisNeural"]

const NEW_DEFAULT_VOICE = "en-US-AndrewMultilingualNeural"

function isPlainObject(value: unknown): value is Record<string, any> {
  return !!value && typeof value === "object" && !Array.isArray(value)
}

export function migrate(oldConfig: any): any {
  if (
    !isPlainObject(oldConfig) ||
    !isPlainObject(oldConfig.tts) ||
    !OLD_DEFAULT_VOICES.includes(oldConfig.tts.defaultVoice)
  ) {
    return oldConfig
  }
  return { ...oldConfig, tts: { ...oldConfig.tts, defaultVoice: NEW_DEFAULT_VOICE } }
}
