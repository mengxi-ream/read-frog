import type { BlockSpan } from "./word-at-point"
import { ANNOTATION_HOST_ATTRIBUTE } from "@/utils/annotate/styles"
import { offsetsToRange } from "@/utils/annotate/text-offsets"
import { closestInPath } from "@/utils/dom/closest-in-path"
import { createFingersDown } from "@/utils/dom/fingers-down"
import { findOverlayHost, isInOverlayHost } from "@/utils/dom/overlay-host"
import { isUnderFinger } from "@/utils/dom/under-finger"
import { PageHighlight } from "@/utils/page-highlight"
import { wordAtPoint, wordOfLinkNear } from "./word-at-point"

const CONTROLS =
  'button, [role="button"], input, textarea, select, summary, label, video, audio, [contenteditable]:not([contenteditable="false"])'
/** What the layer of annotations has a finger for: the button that removes one, and a meaning. */
const LAYER_PARTS = ".x, .g"

export interface FingerPenOptions {
  isAnnotated: (span: BlockSpan) => boolean
  onMark: (span: BlockSpan) => void
}

function isPointIn(element: Element, x: number, y: number): boolean {
  const box = element.getBoundingClientRect()
  return x >= box.left && x <= box.right && y >= box.top && y <= box.bottom
}

function join(a: BlockSpan, b: BlockSpan): BlockSpan {
  return { block: a.block, start: Math.min(a.start, b.start), end: Math.max(a.end, b.end) }
}

/**
 * Annotation mode on a phone. A tap marks a word; a word held marks from there to where the finger
 * slides, as it lifts.
 *
 * The hold is the phone's own long press, heard as `contextmenu`, at whatever delay the phone has
 * for it. The selection, handles and menu it would bring are kept away: a page can't tell when a
 * reader lets go of a handle, so with them the mark would come too early, or need one more button.
 *
 * Not for a mouse, as a tablet can have: that one selects, and its selection is annotated as on a
 * computer.
 */
export function startFingerPen({ isAnnotated, onMark }: FingerPenOptions): () => void {
  const paint = new PageHighlight("read-frog-pen", "oklch(0.693 0.17 162.48 / 0.28)")
  const countDown = createFingersDown()
  /** The finger on the screen, where there is one only. */
  let finger: number | null = null
  /** The word under the finger as it came down. */
  let first: BlockSpan | null = null
  /** From the hold on: what the finger has slid over. */
  let drawn: BlockSpan | null = null
  /** Where the finger lifted, until the click that comes of it. */
  let lifted: { x: number; y: number } | null = null
  let isMouse = false
  /** The finger came down near one of our own buttons, and the browser gave it to that. */
  let isBesideOurs = false

  const draw = (span: BlockSpan) => {
    drawn = span
    const range = offsetsToRange(span.block, span.start, span.end)
    if (range) paint.paint(range)
  }
  const drop = () => {
    first = null
    if (drawn) paint.clear()
    drawn = null
  }

  const controller = new AbortController()
  const { signal } = controller
  const active = { capture: true, passive: false, signal }

  const preventSelection = (event: Event) => {
    if (!isMouse && !isInOverlayHost(event) && !closestInPath(event, CONTROLS))
      event.preventDefault()
  }

  document.addEventListener("selectstart", preventSelection, active)
  document.addEventListener(
    "touchstart",
    (event) => {
      drop()
      lifted = null
      isMouse = false
      finger = null
      const [touch] = event.changedTouches
      if (countDown(event) !== 1 || !touch) return
      finger = touch.identifier
      const { clientX: x, clientY: y } = touch
      // Now, as the button can move from under the finger once it lifts.
      const host = findOverlayHost(event)
      isBesideOurs = host !== undefined && !isUnderFinger(host, x, y)
      // Beside a button, ours or the page's, a hold is for the word.
      const button = host ?? closestInPath(event, CONTROLS)
      if (button && isUnderFinger(button, x, y)) return
      first = wordAtPoint(x, y)
      // `selectstart` doesn't leave a shadow root, and Edge takes the finger away as it selects.
      const [target] = event.composedPath()
      const touched = first?.block ?? target
      const root = touched instanceof Node ? touched.getRootNode() : document
      if (root !== document) root.addEventListener("selectstart", preventSelection, active)
    },
    { capture: true, passive: true, signal },
  )
  document.addEventListener(
    "contextmenu",
    (event) => {
      if (!first) return
      event.preventDefault()
      event.stopPropagation()
      draw(first)
    },
    active,
  )
  document.addEventListener(
    "touchmove",
    (event) => {
      const touch = Array.from(event.touches).find(({ identifier }) => identifier === finger)
      if (!drawn || !first || !touch) return
      event.preventDefault()
      const word = wordAtPoint(touch.clientX, touch.clientY, { nearest: true })
      // A mark is in one block.
      if (word && word.block === first.block) draw(join(first, word))
    },
    active,
  )
  document.addEventListener(
    "touchend",
    (event) => {
      countDown(event)
      const [touch] = event.changedTouches
      if (touch) lifted = { x: touch.clientX, y: touch.clientY }
      const span = drawn
      drop()
      if (!span) return
      // No click comes after it, which would mark the last word again or open its link.
      event.preventDefault()
      onMark(span)
    },
    active,
  )
  document.addEventListener(
    "touchcancel",
    (event) => {
      countDown(event)
      drop()
    },
    { capture: true, passive: true, signal },
  )
  document.addEventListener(
    "pointerdown",
    (event) => {
      isMouse = event.pointerType === "mouse"
    },
    { capture: true, passive: true, signal },
  )

  document.addEventListener(
    "click",
    (event) => {
      // A script or a key made it, as Enter in a form does.
      if (isMouse || event.detail === 0) return
      // The first click after a tap is the tap's own: a label sends its control another.
      const tap = lifted
      lifted = null
      const [target] = event.composedPath()
      const isOnOurs = isInOverlayHost(event)
      if (!tap || (isOnOurs && !isBesideOurs) || !(target instanceof Element)) return
      // Firefox gives a tap to the nearest thing it takes for a button, coordinates and all: a
      // link beside the word, our own button there, or the × of an annotation that this very tap
      // brought out.
      const { x, y } = tap

      const isInLayer = event
        .composedPath()
        .some((node) => node instanceof Element && node.hasAttribute(ANNOTATION_HOST_ATTRIBUTE))
      if (isInLayer) {
        const part = target.closest(LAYER_PARTS)
        if (part && isPointIn(part, x, y)) return
      }

      const control = closestInPath(event, CONTROLS)
      if (control && !isInLayer && isPointIn(control, x, y)) return

      const link = isOnOurs ? null : closestInPath(event, "a[href]")
      const word = wordAtPoint(x, y) ?? (link && wordOfLinkNear(link, x, y))
      // No word is there: it was meant for our button.
      if (isOnOurs && !word) return
      // The mode is for marking: a tap on a link stays on the page.
      if (isOnOurs || link || control) {
        event.preventDefault()
        event.stopPropagation()
      }
      if (!word || isAnnotated(word)) return
      event.preventDefault()
      event.stopPropagation()
      onMark(word)
    },
    active,
  )

  return () => {
    controller.abort()
    drop()
  }
}
