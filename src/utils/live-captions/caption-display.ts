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
   * The furthest-forward sentence's translation. It only ever advances: once a
   * sentence's translation has shown, the row never falls back to an earlier one,
   * and it keeps the last translation it showed until a newer sentence has one, so
   * it never blanks while a just-committed sentence is still being translated.
   */
  translation: CaptionRow | null
}

// A caption line's key is `f<n>` while forming and `c<n>` once committed, with the
// same number across the two, so the sentence's ordinal is that number and the row
// identity is one `s<n>` for both phases — the box rewrites in place instead of
// treating a commit as a new sentence. "listening" and other non-sentence keys have
// no ordinal.
const SENTENCE_KEY_RE = /^[cfs](\d+)$/

function sentenceOrdinal(key: string): number {
  const match = SENTENCE_KEY_RE.exec(key)
  return match ? Number(match[1]) : -1
}

function sentenceKey(key: string): string {
  const match = SENTENCE_KEY_RE.exec(key)
  return match ? `s${match[1]}` : key
}

/**
 * Picks the two rows from the committed-plus-forming lines, given what was shown
 * last frame so the translation row can advance without ever going backward or
 * blanking. The original row is always the latest sentence; the translation row is
 * the latest sentence in view that has a translation, but never an earlier sentence
 * than the one already shown, and never empty once something has shown — it holds
 * the previous translation until a newer, non-empty one arrives.
 */
export function selectLiveCaptionDisplay(
  lines: CaptionDisplayLine[],
  previous?: LiveCaptionDisplay,
): LiveCaptionDisplay {
  const current = lines.at(-1)
  if (!current) return { original: null, translation: previous?.translation ?? null }

  const original: CaptionRow = { key: sentenceKey(current.key), text: current.text }

  // A listening/placeholder line is a fresh start: show it and reset the held translation.
  if (sentenceOrdinal(current.key) < 0) return { original, translation: null }

  let candidate: CaptionDisplayLine | undefined
  for (let i = lines.length - 1; i >= 0; i--) {
    if (lines[i]!.translation) {
      candidate = lines[i]
      break
    }
  }
  const held = previous?.translation ?? null
  const heldOrdinal = held ? sentenceOrdinal(held.key) : -1
  const translation =
    candidate && sentenceOrdinal(candidate.key) >= heldOrdinal
      ? { key: sentenceKey(candidate.key), text: candidate.translation }
      : held
  return { original, translation }
}

/** What the box paints: a row is null when its mode hides it or it has nothing to say yet. */
export function selectVisibleRows(
  display: LiveCaptionDisplay,
  displayMode: "bilingual" | "translationOnly",
): LiveCaptionDisplay {
  if (displayMode === "bilingual") return display
  // A status such as "listening" is no original: with the original hidden it still shows.
  const status =
    display.original && sentenceOrdinal(display.original.key) < 0 ? display.original : null
  return { original: null, translation: status ?? display.translation }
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
