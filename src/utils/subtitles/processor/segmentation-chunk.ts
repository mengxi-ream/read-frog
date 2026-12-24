import type { SubtitlesFragment } from "../types"
import { endsSentence } from "./punctuation"

/**
 * A chunk with more fragments after it, the first of them `next`, ended where a sentence ends: the
 * model sees one chunk at a time, so a sentence that runs on into the next stays cut in two. Only
 * the later half is searched, so that a track with little punctuation is not sent in many small
 * chunks.
 *
 * The end is one that no fragment reaches past or shares its start with: `SegmentationPipeline`
 * tells what is done by its start, and drops every cue that overlaps the chunk it replaces.
 */
export function endChunkAtSentence(
  chunk: SubtitlesFragment[],
  next: SubtitlesFragment,
): SubtitlesFragment[] {
  if (chunk.length === 0) return chunk
  const middle = (chunk[0]!.start + chunk.at(-1)!.end) / 2
  let length = chunk.length
  let latestEnd = Number.NEGATIVE_INFINITY
  chunk.forEach((fragment, index) => {
    latestEnd = Math.max(latestEnd, fragment.end)
    const following = chunk[index + 1] ?? next
    const isCleanBreak = following.start > fragment.start && following.start >= latestEnd
    if (isCleanBreak && fragment.end > middle && endsSentence(fragment.text)) length = index + 1
  })
  return chunk.slice(0, length)
}
