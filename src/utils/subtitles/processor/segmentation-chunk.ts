import type { SubtitlesFragment } from "../types"

// Stricter than SENTENCE_END_PATTERN, which also takes a comma.
const FULL_STOP_PATTERN = /[.?!…。．？！؟۔।॥።][\p{Pe}\p{Pf}"']*$/u

/**
 * A chunk with more fragments after it, ended where a sentence ends: the model sees one chunk at a
 * time, so a sentence that runs on into the next stays cut in two. Only the later half is
 * searched, so that a track with little punctuation is not sent in many small chunks.
 */
export function endChunkAtSentence(chunk: SubtitlesFragment[]): SubtitlesFragment[] {
  if (chunk.length === 0) return chunk
  const middle = (chunk[0]!.start + chunk.at(-1)!.end) / 2
  const last = chunk.findLastIndex(
    (fragment) => fragment.end > middle && FULL_STOP_PATTERN.test(fragment.text.trimEnd()),
  )
  return last < 0 ? chunk : chunk.slice(0, last + 1)
}
