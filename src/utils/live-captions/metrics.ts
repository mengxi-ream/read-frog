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
 * Tracks how much audio was captured against wall time, and how far a transcript
 * trails the audio it covers. Stream time zero is the first chunk handed over.
 */
export function createStreamClock() {
  let startedAt: number | null = null
  let capturedMs = 0

  return {
    track: (samples: Int16Array) => {
      startedAt ??= Date.now()
      capturedMs += (samples.length / LIVE_AUDIO.sampleRate) * 1000
    },
    capturedMs: () => capturedMs,
    wallMs: () => (startedAt === null ? 0 : Date.now() - startedAt),
    lagMs: ({ offsetMs, durationMs }: { offsetMs: number; durationMs: number }) =>
      Date.now() - ((startedAt ?? Date.now()) + offsetMs + durationMs),
  }
}
