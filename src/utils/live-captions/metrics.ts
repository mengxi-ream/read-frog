import type { LagSummary } from "./protocol"
import { LIVE_AUDIO } from "./protocol"

const INT16_FULL_SCALE = 0x8000

/** A chunk's level in dBFS (RMS); null for digital silence. */
export function chunkDbfs(samples: Int16Array): number | null {
  const meanSquare = samples.reduce((sum, sample) => sum + sample * sample, 0) / samples.length
  return meanSquare === 0 ? null : 10 * Math.log10(meanSquare / INT16_FULL_SCALE ** 2)
}

export function percentile({ values, p }: { values: readonly number[]; p: number }): number | null {
  if (values.length === 0) return null
  const sorted = values.toSorted((a, b) => a - b)
  return Math.round(sorted[Math.min(sorted.length - 1, Math.floor((p / 100) * sorted.length))]!)
}

export function summarizeLag(values: readonly number[]): LagSummary {
  return {
    count: values.length,
    p50: percentile({ values, p: 50 }),
    p90: percentile({ values, p: 90 }),
  }
}

/**
 * How far a transcript trails the audio it covers. The server counts only the audio it was sent,
 * so each run of sent chunks is tied to when it was heard.
 */
export function createStreamClock() {
  let runs: { offsetMs: number; heardAt: number }[] = []
  let sentMs = 0

  return {
    /** `chunks` go out together, the last one heard just now. */
    track: (chunks: number, startsRun: boolean) => {
      const heardAt = Date.now() - chunks * LIVE_AUDIO.chunkMs
      if (startsRun) runs.push({ offsetMs: sentMs, heardAt })
      sentMs += chunks * LIVE_AUDIO.chunkMs
    },
    /** A new connection counts from zero. */
    reset: () => {
      runs = []
      sentMs = 0
    },
    sentMs: () => sentMs,
    lagMs: ({ offsetMs, durationMs }: { offsetMs: number; durationMs: number }) => {
      const endMs = offsetMs + durationMs
      const run = runs.findLast((candidate) => candidate.offsetMs < endMs)
      return run ? Date.now() - (run.heardAt + endMs - run.offsetMs) : 0
    },
  }
}

const START_STEPS = [
  "start",
  "audio-open",
  "ready",
  "first-sound",
  "first-sent",
  "first-partial",
  "first-final",
] as const
type StartStep = (typeof START_STEPS)[number]

/**
 * Marks when the latest session first reached each step, as `live-captions:<step>` in the
 * document's performance timeline, where a test or DevTools can read how long a start took.
 */
export function createStartMarks() {
  const ahead = new Set<StartStep>(START_STEPS)
  for (const step of START_STEPS) performance.clearMarks(`live-captions:${step}`)
  return (step: StartStep) => {
    if (ahead.delete(step)) performance.mark(`live-captions:${step}`)
  }
}
