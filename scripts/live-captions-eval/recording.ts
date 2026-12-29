/** A stretch of a recording with what is said in it, from a reference subtitle file. */
export interface Segment {
  startMs: number
  endMs: number
  text: string
}

export interface Term {
  source: string
  /** Every translation of it that counts as right. */
  accepted: string[]
}

export interface Recording {
  id: string
  sourceLanguage: string
  targetLanguage: string
  reference: Segment[]
  /** Aligned with nothing: scored as one text. Absent when no person has translated it. */
  translation?: Segment[]
  terms: Term[]
}

export interface TranslationEvent {
  type: "translation"
  atMs: number
  /** Counts up in the order the sentences were said, whichever is translated first. */
  line: number
  /** The sentence that the line stands for. */
  source: string
  /** The whole translated line as shown. */
  text: string
  /** Whether `text` translates all of `source`, and is not still being generated. */
  complete: boolean
  /** The last event of the line. */
  final: boolean
}

/**
 * What one run wrote down while the recording played at normal speed. `atMs` counts from the
 * first audio sample sent, so that it can be set against the reference's own times.
 */
export type RunEvent =
  /** `text` is the whole utterance so far. A final one ends the utterance. */
  | { type: "transcript"; atMs: number; utterance: string; text: string; final: boolean }
  | TranslationEvent

const TIME_LINE_PATTERN =
  /^(\d+):(\d{2}):(\d{2})[,.](\d{3})\s*-->\s*(\d+):(\d{2}):(\d{2})[,.](\d{3})/

export function parseSrt(content: string): Segment[] {
  return content
    .replace(/^\uFEFF/, "")
    .split(/\r?\n\s*\r?\n/)
    .flatMap((block) => {
      const lines = block.trim().split(/\r?\n/)
      const timeIndex = lines.findIndex((line) => TIME_LINE_PATTERN.test(line))
      if (timeIndex < 0) return []
      const [h1, m1, s1, ms1, h2, m2, s2, ms2] = TIME_LINE_PATTERN.exec(lines[timeIndex]!)!
        .slice(1)
        .map(Number) as [number, number, number, number, number, number, number, number]
      const text = lines
        .slice(timeIndex + 1)
        .join(" ")
        .trim()
      if (!text) return []
      return [
        {
          startMs: ((h1 * 60 + m1) * 60 + s1) * 1000 + ms1,
          endMs: ((h2 * 60 + m2) * 60 + s2) * 1000 + ms2,
          text,
        },
      ]
    })
}

export function parseRun(jsonl: string): RunEvent[] {
  return jsonl
    .split(/\r?\n/)
    .filter((line) => line.trim())
    .map((line, index) => {
      const event = JSON.parse(line) as RunEvent
      if (
        (event.type !== "transcript" && event.type !== "translation") ||
        !Number.isFinite(event.atMs) ||
        typeof event.text !== "string" ||
        (event.type === "translation" && !Number.isInteger(event.line))
      ) {
        throw new Error(`Line ${index + 1} of the run is not a transcript or translation event`)
      }
      return event
    })
    .sort((a, b) => a.atMs - b.atMs)
}
