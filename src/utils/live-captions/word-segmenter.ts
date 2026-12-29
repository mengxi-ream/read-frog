import type { CaptionSegment, RecognizerEvent } from "./segmenter"
import { SentenceSplitter } from "./sentence-splitter"

/**
 * A two-layer take on the recognizer stream. Sentences are "committed" (locked,
 * ready to translate for good) once they have held across a few partials and a
 * sentence closes or the stable tail grows too long; the still-forming tail is
 * handed back so its tentative translation can be shown and refreshed without
 * waiting for a final. `SentenceSplitter` decides where sentences end.
 */

export interface TwoLayerSnapshot {
  /** Every locked sentence so far, oldest first; text never changes once here. */
  committed: CaptionSegment[]
  /** Locked by the push that returned this snapshot. */
  newlyCommitted: CaptionSegment[]
  /** Stable words past the last commit: safe to translate as a tentative line. */
  translatable: string
  /** All words past the last commit, stable or not: the forming line to show. */
  forming: string
}

export interface TwoLayerSegmenterOptions {
  /** Text counts as stable only after this many consecutive partials agree on it. */
  stableAfter: number
  /** Force a commit once the stable, uncommitted tail passes this many Latin letters, or as much speech in another script. */
  maxCommitChars: number
}

/** Follows one recognizer's events. A new utterance begins after every final. */
export function createTwoLayerSegmenter({ stableAfter, maxCommitChars }: TwoLayerSegmenterOptions) {
  const splitter = new SentenceSplitter({ stableAfter, maxLetters: maxCommitChars })
  const committed: CaptionSegment[] = []

  const commit = (sentences: string[]): CaptionSegment[] => {
    const segments = sentences.map((text, index) => ({ id: committed.length + index, text }))
    committed.push(...segments)
    return segments
  }

  return {
    push(event: RecognizerEvent): TwoLayerSnapshot {
      if (event.kind === "final") {
        const newlyCommitted = commit(splitter.finish(event.text))
        return { committed: [...committed], newlyCommitted, translatable: "", forming: "" }
      }
      const { sentences, tail, stableTail } = splitter.update(event.text)
      const newlyCommitted = commit(sentences)
      return {
        committed: [...committed],
        newlyCommitted,
        translatable: stableTail,
        forming: tail,
      }
    },
  }
}
