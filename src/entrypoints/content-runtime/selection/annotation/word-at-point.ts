import { ANNOTATION_HOST_ATTRIBUTE } from "@/utils/annotate/styles"
import {
  collectTextAndBreaks,
  findAnnotationBlock,
  offsetsToRange,
} from "@/utils/annotate/text-offsets"

/** Text of one block, by its offsets there. */
export interface BlockSpan {
  block: Element
  start: number
  end: number
}

/** A finger is wider than the letters: this far off a word still is on it. */
const FINGER_SLOP_PX = 8

const KANA = /[\p{Script=Hiragana}\p{Script=Katakana}]/u

/** Firefox says that a Chinese or Japanese word right before punctuation is not like a word. */
function isWord({ segment, isWordLike }: Intl.SegmentData): boolean {
  return isWordLike === true || /\p{L}/u.test(segment)
}

/**
 * The open shadow roots at a point, outermost first: a caret stops at them unless it is given them.
 * Not the layer's of annotations: a meaning is no word of the page.
 */
function getShadowRootsAt(x: number, y: number): ShadowRoot[] {
  const roots: ShadowRoot[] = []
  let element = document.elementFromPoint(x, y)
  while (element?.shadowRoot && !element.hasAttribute(ANNOTATION_HOST_ATTRIBUTE)) {
    const root = element.shadowRoot
    if (roots.includes(root)) break
    roots.push(root)
    element = root.elementFromPoint(x, y)
  }
  return roots
}

function caretAt(x: number, y: number): { node: Node; offset: number } | null {
  const position = document.caretPositionFromPoint?.(x, y, { shadowRoots: getShadowRootsAt(x, y) })
  if (position) return { node: position.offsetNode, offset: position.offset }
  // Chromium before 128.
  const range = document.caretRangeFromPoint?.(x, y)
  return range ? { node: range.startContainer, offset: range.startOffset } : null
}

function getDistanceToText({ block, start, end }: BlockSpan, x: number, y: number) {
  const rects = offsetsToRange(block, start, end)?.getClientRects() ?? []
  return Math.min(
    ...[...rects].map((rect) =>
      Math.hypot(
        Math.max(rect.left - x, 0, x - rect.right),
        Math.max(rect.top - y, 0, y - rect.bottom),
      ),
    ),
  )
}

/**
 * The word at a point of the screen, read from its block's text: a word can be in several
 * elements, as one with a bold letter is. With `nearest`, a point beside the words has one too,
 * however far off: the nearer of those at the caret, or else the last before it in the text, or
 * the first of all.
 */
export function wordAtPoint(
  x: number,
  y: number,
  { nearest = false }: { nearest?: boolean } = {},
): BlockSpan | null {
  const caret = caretAt(x, y)
  if (!caret || !(caret.node instanceof Text)) return null
  const block = findAnnotationBlock(caret.node)
  if (!block) return null

  // The offsets count nothing for a <br>, and the words on both sides of it would be one.
  let text = ""
  let index: number | null = null
  const breaks: number[] = []
  for (const node of collectTextAndBreaks(block)) {
    if (!(node instanceof Text)) {
      breaks.push(text.length)
      text += "\n"
      continue
    }
    if (node === caret.node) index = text.length + caret.offset
    text += node.data
  }
  // Furigana and our own translation inside a line had no block above. What the block's text can
  // still lack is a CDATA section of an XHTML page, which is a `Text` too.
  if (index === null || text === "") return null
  const toSpan = ({ index: from, segment }: Intl.SegmentData): BlockSpan => {
    const start = from - breaks.filter((at) => at < from).length
    return { block, start, end: start + segment.length }
  }

  // Edge on Android has no dictionary of Japanese. It takes every letter for a word, unless it is
  // told the language: it has another way to find words then.
  const language = KANA.test(text) ? "ja" : undefined
  const segments = new Intl.Segmenter(language, { granularity: "word" }).segment(text)
  // The caret is between two letters, on whichever side of the one under the finger is nearer: past
  // the middle of a word's last letter it has the next word after it.
  let word: Intl.SegmentData | undefined
  let distance = Number.POSITIVE_INFINITY
  for (const segment of [segments.containing(index - 1), segments.containing(index)]) {
    if (!segment || !isWord(segment) || segment.index === word?.index) continue
    const segmentDistance = getDistanceToText(toSpan(segment), x, y)
    if (segmentDistance < distance) {
      word = segment
      distance = segmentDistance
    }
  }

  if (nearest && !word) {
    const wordFrom = (from: number, step: -1 | 1) => {
      let segment = segments.containing(from)
      while (segment && !isWord(segment)) {
        segment = segments.containing(
          step < 0 ? segment.index - 1 : segment.index + segment.segment.length,
        )
      }
      return segment
    }
    const from = Math.min(index, text.length - 1)
    word = wordFrom(from, -1) ?? wordFrom(from, 1)
  }
  // A caret is found for any point of the page: the end of a line for one right of it.
  if (!word || (!nearest && distance > FINGER_SLOP_PX)) return null
  return toSpan(word)
}

/** The word of a link nearest to a point beside it. */
export function wordOfLinkNear(link: Element, x: number, y: number): BlockSpan | null {
  let nearest: { x: number; y: number; distance: number } | null = null
  for (const rect of link.getClientRects()) {
    if (rect.width < 2 || rect.height < 2) continue
    const inside = {
      x: Math.min(Math.max(x, rect.left + 1), rect.right - 1),
      y: Math.min(Math.max(y, rect.top + 1), rect.bottom - 1),
    }
    const distance = Math.hypot(inside.x - x, inside.y - y)
    if (!nearest || distance < nearest.distance) nearest = { ...inside, distance }
  }
  return nearest && wordAtPoint(nearest.x, nearest.y)
}
