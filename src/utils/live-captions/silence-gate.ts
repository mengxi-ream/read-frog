import { chunkDbfs } from "./metrics"
import { LIVE_AUDIO } from "./protocol"

/** Quieter than any speech worth captioning; a paused or muted player is digital silence. */
export const SILENCE_DBFS = -60
/** A microphone hears the room too: this is above its noise, and below quiet speech. */
export const MICROPHONE_SILENCE_DBFS = -50
/** Sent after the last sound, so the recognizer hears the pause that finishes a sentence. */
export const HANGOVER_MS = 1_500
/** Kept from before a sound, so a word that starts softly is not cut. */
export const PRE_ROLL_MS = 500

/** Drops silence from a run of chunks: `push` returns the chunks to send now, oldest first. */
export function createSilenceGate(silenceDbfs = SILENCE_DBFS) {
  let preRoll: ArrayBuffer[] = []
  let quietMs = Number.POSITIVE_INFINITY

  return {
    push(chunk: ArrayBuffer): ArrayBuffer[] {
      const level = chunkDbfs(new Int16Array(chunk))
      if (level !== null && level > silenceDbfs) {
        const sent = [...preRoll, chunk]
        preRoll = []
        quietMs = 0
        return sent
      }
      quietMs += LIVE_AUDIO.chunkMs
      if (quietMs <= HANGOVER_MS) return [chunk]
      // Digital silence holds no start of a word, so it is not worth a reader's minutes.
      preRoll = level === null ? [] : [...preRoll, chunk].slice(-PRE_ROLL_MS / LIVE_AUDIO.chunkMs)
      return []
    },
    isSilent: () => quietMs > HANGOVER_MS,
  }
}
