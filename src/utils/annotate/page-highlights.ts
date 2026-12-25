import type { AnnotationRegistry } from "./registry"
import type { PageHighlight } from "@/utils/chat/types"
import { sentenceAround, sentenceWith } from "@/utils/difficult-words/sentence"
import { getBlockText } from "./text-offsets"

/**
 * How much of its sentence marked text goes with on each side, to Chat and to
 * what looks up its meaning, in characters: a whole sentence nearly always, and
 * not a whole paragraph where the page has no full stops.
 */
export const SENTENCE_SIDE_MAX = 160

/** The language the block is written in, as the page says; none where it says nothing. */
export function langOf(block: Element): string | undefined {
  return block.closest("[lang]")?.getAttribute("lang")?.trim() || undefined
}

/** Marked text with what is around it: what a meaning is looked up for. */
export interface MarkedText {
  text: string
  paragraph: string
  /** The rest of its sentence, on each side. */
  sentence: { before: string; after: string }
}

export function readMarkedText(block: Element, start: number, end: number): MarkedText {
  const paragraph = getBlockText(block)
  const marked = paragraph.slice(start, end)
  const text = marked.trim()
  // A double-click on Windows takes the space after the word too: it is the sentence's.
  const textStart = start + marked.length - marked.trimStart().length
  return {
    text,
    paragraph,
    sentence: sentenceAround(
      paragraph,
      textStart,
      textStart + text.length,
      langOf(block),
      SENTENCE_SIDE_MAX,
    ),
  }
}

/**
 * The reader's annotations as the side panel's Chat takes them, in the order
 * they were made: the text as it was marked, the meaning shown under it once
 * it came, and the sentence it is in. The marks a page handed over are not
 * among them, drawn or not (`PageMarks.highlights`).
 */
export function readPageHighlights(registry: AnnotationRegistry): PageHighlight[] {
  return registry
    .all()
    .filter((record) => record.sourceId === "manual")
    .map((record) => ({
      id: record.id,
      text: record.surface,
      ...(record.gloss && { shown: record.gloss }),
      sentence: sentenceWith(
        getBlockText(record.block),
        record.start,
        record.end,
        langOf(record.block),
        SENTENCE_SIDE_MAX,
      ),
    }))
}
