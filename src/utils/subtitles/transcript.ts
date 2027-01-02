import type { SubtitlesFragment } from "./types"
import { lineKey } from "./line-key"

export interface TranscriptLine {
  start: number
  end: number
  text: string
  translation?: string
}

/**
 * The source track is the skeleton: it exists whether or not translation is
 * running, and it is the one the player re-segments.
 */
export function buildTranscript(
  source: SubtitlesFragment[],
  translated: SubtitlesFragment[],
): TranscriptLine[] {
  const translations = new Map(
    translated.filter((cue) => cue.translation).map((cue) => [lineKey(cue), cue.translation!]),
  )

  return source.map((cue) => {
    const translation = translations.get(lineKey(cue))
    return {
      start: cue.start,
      end: cue.end,
      text: cue.text,
      // Passthrough and the error fallback copy the source into `translation`,
      // which would print the line twice.
      translation: translation === cue.text ? undefined : translation,
    }
  })
}

export function formatTimestamp(ms: number): string {
  const total = Math.floor(ms / 1000)
  const seconds = String(total % 60).padStart(2, "0")
  const minutes = Math.floor(total / 60) % 60
  const hours = Math.floor(total / 3600)
  return hours > 0
    ? `${hours}:${String(minutes).padStart(2, "0")}:${seconds}`
    : `${minutes}:${seconds}`
}
