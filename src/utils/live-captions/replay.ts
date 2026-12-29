import type { LiveCaptionsEvent } from "./protocol"

/** One recorded recognizer result, timed from the start of the capture. */
export interface ReplayEvent {
  atMs: number
  kind: "partial" | "final"
  text: string
  /** The recognizer's own translation, present only on streams captured with Azure built-in on. */
  translation?: string
}

/** A short pause after the last result before the overlay is told the stream ended. */
const REPLAY_TAIL_MS = 4_000

/**
 * Feeds a recorded recognizer stream into `onEvent` at its original pace, framed
 * by the same `listening` and `ended` events a live capture sends, so the
 * overlay behaves exactly as under real transcription but spends no minutes.
 * Returns a function that cancels any results not yet delivered.
 */
export function replayLiveCaptions({
  events,
  onEvent,
}: {
  events: ReplayEvent[]
  onEvent: (event: LiveCaptionsEvent) => void
}): () => void {
  const timers: ReturnType<typeof setTimeout>[] = []
  const at = (ms: number, run: () => void) => timers.push(setTimeout(run, ms))

  onEvent({ kind: "listening", language: "en" })
  for (const { atMs, kind, text, translation } of events) {
    at(atMs, () => onEvent({ kind, text, translation }))
  }
  const lastAt = events.length > 0 ? events[events.length - 1]!.atMs : 0
  at(lastAt + REPLAY_TAIL_MS, () => onEvent({ kind: "ended", reason: "stopped" }))

  return () => timers.forEach(clearTimeout)
}
