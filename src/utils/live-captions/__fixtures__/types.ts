/** One result of a recognizer, timed from the start of the capture. */
export interface RecordedTranscript {
  atMs: number
  kind: "partial" | "final"
  text: string
  /** The recognizer's own translation, on a stream captured with it on. */
  translation?: string
}
