/**
 * The pure logic behind the live-caption overlay: which sentence each of the two
 * rows shows, and how a row's text changed from the last frame so the box can
 * fade only what is new. The box component owns the DOM and the transforms; it
 * asks these functions what to render, so the decisions are unit-tested without a
 * browser.
 */

/** One sentence as the overlay sees it: a stable key plus its source and translation. */
export interface CaptionDisplayLine {
  key: string
  text: string
  translation: string
}

/** A row the box shows: the sentence key it belongs to, and the text to render. */
export interface CaptionRow {
  key: string
  text: string
}

export interface LiveCaptionDisplay {
  /** The latest sentence's source, always. */
  original: CaptionRow | null
  /**
   * The newest translation there is: the latest sentence's once it has one, else
   * the previous sentence's, so the translation row holds the last thing said
   * while the newest sentence is still being translated.
   */
  translation: CaptionRow | null
}

/**
 * Picks the two rows from the committed-plus-forming lines. The original row is
 * the last line; the translation row is the last line when it has a translation
 * (or there is nothing earlier), otherwise the line before it.
 */
export function selectLiveCaptionDisplay(lines: CaptionDisplayLine[]): LiveCaptionDisplay {
  const current = lines.at(-1)
  if (!current) return { original: null, translation: null }
  const previous = lines.at(-2)
  const translated = current.translation || !previous ? current : previous
  return {
    original: { key: current.key, text: current.text },
    translation: { key: translated.key, text: translated.translation },
  }
}

/** Source text splits on whitespace into words; empty text is no units. */
export function splitWords(text: string): string[] {
  const trimmed = text.trim()
  return trimmed ? trimmed.split(/\s+/) : []
}

const graphemeSegmenter =
  typeof Intl !== "undefined" && typeof Intl.Segmenter === "function"
    ? new Intl.Segmenter(undefined, { granularity: "grapheme" })
    : null

/** Translation text splits by grapheme, so it is not assumed to be any one script. */
export function splitGraphemes(text: string): string[] {
  if (!text) return []
  if (graphemeSegmenter) return Array.from(graphemeSegmenter.segment(text), (part) => part.segment)
  return Array.from(text)
}

/** Whether `prev` is the leading whole units of a strictly longer `next`. */
function isUnitPrefix(prev: string[], next: string[]): boolean {
  if (next.length <= prev.length) return false
  for (let i = 0; i < prev.length; i++) if (prev[i] !== next[i]) return false
  return true
}

/** Length of the shared leading characters of two strings. */
export function commonPrefixLength(a: string, b: string): number {
  const max = Math.min(a.length, b.length)
  let i = 0
  while (i < max && a[i] === b[i]) i++
  return i
}

/**
 * How a row's text changed from the frame before, so the box can animate the
 * minimum:
 *   - block: a different sentence (or the first paint) — render every unit anew;
 *   - append: the same sentence grew — only the trailing units are new;
 *   - rewrite: the tail was re-worded — keep the shared character prefix in place
 *     and fade only what follows it;
 *   - idle: nothing changed.
 */
export type RowPatch =
  | { kind: "block"; units: string[] }
  | { kind: "append"; units: string[] }
  | { kind: "rewrite"; keepChars: number; tail: string }
  | { kind: "idle" }

export function diffRow(
  prev: CaptionRow | null,
  next: CaptionRow,
  split: (text: string) => string[],
): RowPatch {
  if (!prev || prev.key !== next.key) return { kind: "block", units: split(next.text) }
  if (prev.text === next.text) return { kind: "idle" }
  const prevUnits = split(prev.text)
  const nextUnits = split(next.text)
  if (isUnitPrefix(prevUnits, nextUnits))
    return { kind: "append", units: nextUnits.slice(prevUnits.length) }
  const keepChars = commonPrefixLength(prev.text, next.text)
  return { kind: "rewrite", keepChars, tail: next.text.slice(keepChars) }
}
