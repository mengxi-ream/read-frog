import type { LiveCaptionsEvent } from "./protocol"

/**
 * Turns a recognizer's growing partials and late finals into short, stable
 * sentences, so a speaker who never pauses does not pile one unbounded line on
 * screen while its translation waits for a final that never comes. A segment is
 * committed — and so can be translated — as soon as a sentence ends or the tail
 * grows past a limit, rather than only when the recognizer finalizes.
 */

/** Terminal punctuation (Latin and CJK) with any closing quote or bracket after it. */
const TERMINAL_PUNCTUATION = /[.!?。！？…]+["')\]»”’]*/

export type RecognizerEvent = Extract<LiveCaptionsEvent, { kind: "partial" | "final" }>

export interface CaptionSegment {
  /** Stable across pushes, so a consumer translates each segment once. */
  id: number
  text: string
}

export interface SegmenterSnapshot {
  /** Every sentence committed so far, oldest first. */
  committed: CaptionSegment[]
  /** The sentence still forming; empty between utterances. */
  pending: string
  /** Segments committed by the push that returned this snapshot. */
  newlyCommitted: CaptionSegment[]
}

export interface SegmenterOptions {
  /** A tail with no sentence end is cut once it reaches this many characters. */
  maxSegmentChars: number
}

/** Where the first sentence in `text` ends, or -1; the index is exclusive. */
function sentenceEnd(text: string): number {
  const match = TERMINAL_PUNCTUATION.exec(text)
  return match ? match.index + match[0].length : -1
}

/** Where to force a cut in an over-long tail: the last space in reach, else the limit. */
function forcedCut(text: string, maxSegmentChars: number): number {
  const spaceBeforeLimit = text.lastIndexOf(" ", maxSegmentChars)
  return spaceBeforeLimit > 0 ? spaceBeforeLimit + 1 : maxSegmentChars
}

/**
 * Carves the sentences ready to commit out of a tail. A sentence ends at
 * terminal punctuation, or is forced out once the tail passes the limit with
 * none. `consumed` is how much of the tail the sentences took, so the caller
 * can advance its committed-length mark without re-cutting the same prefix.
 */
function carve(tail: string, maxSegmentChars: number): { segments: string[]; consumed: number } {
  const segments: string[] = []
  let index = 0
  while (true) {
    const rest = tail.slice(index)
    const end = sentenceEnd(rest)
    const cut =
      end !== -1 ? end : rest.length > maxSegmentChars ? forcedCut(rest, maxSegmentChars) : -1
    if (cut === -1) break
    const segment = rest.slice(0, cut).trim()
    if (segment) segments.push(segment)
    index += cut
  }
  return { segments, consumed: index }
}

/**
 * Follows one recognizer's events. Partials for the current utterance grow from
 * its start, so the committed prefix is tracked by length and never re-cut; a
 * final closes the utterance and the next events start a new one. Early words
 * that a later partial revises are left as first shown — the recognizer corrects
 * them by the final, but re-editing a line already read and translated flickers.
 */
export function createSegmenter({ maxSegmentChars }: SegmenterOptions) {
  const committed: CaptionSegment[] = []
  let committedLen = 0
  let nextId = 0

  const commitFrom = (full: string): CaptionSegment[] => {
    const { segments, consumed } = carve(full.slice(committedLen), maxSegmentChars)
    committedLen += consumed
    const newlyCommitted = segments.map((text) => ({ id: nextId++, text }))
    committed.push(...newlyCommitted)
    return newlyCommitted
  }

  return {
    push(event: RecognizerEvent): SegmenterSnapshot {
      const full = event.text
      // A shrinking hypothesis cannot un-commit what was shown; hold the prefix.
      if (full.length < committedLen) committedLen = full.length
      const newlyCommitted = commitFrom(full)
      const pending = full.slice(committedLen).trim()
      if (event.kind !== "final") {
        return { committed: [...committed], pending, newlyCommitted }
      }
      // The final closes the utterance: commit whatever still forms, then reset.
      const tail = pending ? [{ id: nextId++, text: pending }] : []
      committed.push(...tail)
      committedLen = 0
      return {
        committed: [...committed],
        pending: "",
        newlyCommitted: [...newlyCommitted, ...tail],
      }
    },
  }
}
