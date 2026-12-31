import {
  collectTextNodes,
  findAnnotationBlock,
  getBlockText,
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

function caretAt(x: number, y: number): { node: Node; offset: number } | null {
  const position = document.caretPositionFromPoint?.(x, y)
  if (position) return { node: position.offsetNode, offset: position.offset }
  // Chromium before 128.
  const range = document.caretRangeFromPoint?.(x, y)
  return range ? { node: range.startContainer, offset: range.startOffset } : null
}

/**
 * The word at a point of the screen, read from its block's text: a word can be in several
 * elements, as one with a bold letter is. With `nearest`, a point between two words has the one
 * before it, or the block's first.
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

  let offset = 0
  let isInBlockText = false
  for (const node of collectTextNodes(block)) {
    if (node === caret.node) {
      isInBlockText = true
      break
    }
    offset += node.length
  }
  const text = getBlockText(block)
  // The caret is in something the block's text leaves out: furigana, or our own translation.
  if (!isInBlockText || text === "") return null

  const segments = new Intl.Segmenter(undefined, { granularity: "word" }).segment(text)
  const wordFrom = (index: number, step: -1 | 1) => {
    let segment = segments.containing(index)
    while (segment && !segment.isWordLike) {
      segment = segments.containing(
        step < 0 ? segment.index - 1 : segment.index + segment.segment.length,
      )
    }
    return segment
  }
  const index = Math.min(offset + caret.offset, text.length - 1)
  const word = nearest ? (wordFrom(index, -1) ?? wordFrom(index, 1)) : segments.containing(index)
  if (!word?.isWordLike) return null

  const span = { block, start: word.index, end: word.index + word.segment.length }
  if (nearest) return span
  // A caret is found for any point of the page: the end of a line for one right of it.
  const rects = offsetsToRange(block, span.start, span.end)?.getClientRects() ?? []
  const isOnWord = [...rects].some(
    (rect) =>
      x > rect.left - FINGER_SLOP_PX &&
      x < rect.right + FINGER_SLOP_PX &&
      y > rect.top - FINGER_SLOP_PX &&
      y < rect.bottom + FINGER_SLOP_PX,
  )
  return isOnWord ? span : null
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
