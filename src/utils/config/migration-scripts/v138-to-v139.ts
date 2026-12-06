/**
 * Migration script from v138 to v139
 * - Adds `tts.useReadFrogVoice`: whether a Pro or Ultra account reads aloud
 *   with Read Frog's own speech service instead of Edge TTS. Off for every
 *   config, as for a fresh install.
 *
 * Idempotent: a value already stored is kept, and a config with nothing to
 * add is returned by identity.
 *
 * IMPORTANT: Migration scripts are frozen snapshots - never import constants,
 * helpers, or shared types.
 */

function isPlainObject(value: unknown): value is Record<string, any> {
  return !!value && typeof value === "object" && !Array.isArray(value)
}

export function migrate(oldConfig: any): any {
  if (!isPlainObject(oldConfig) || !isPlainObject(oldConfig.tts)) {
    return oldConfig
  }

  const tts = oldConfig.tts
  if (typeof tts.useReadFrogVoice === "boolean") {
    return oldConfig
  }

  return { ...oldConfig, tts: { ...tts, useReadFrogVoice: false } }
}
