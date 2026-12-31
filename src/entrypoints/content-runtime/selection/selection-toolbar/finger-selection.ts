import { getDeepActiveElement } from "@/utils/dom/active-element"

/** A selection has to hold still for this long: one made with a finger ends with no event. */
export const SELECTION_SETTLE_MS = 250
/** A page that selects text itself, as its "Copy" button may, does so right as it is tapped. */
const PAGE_SELECTS_WITHIN_MS = 300

const PRESSED_CONTROLS = 'button, [role="button"], a[href], select, summary, video'

export interface SettledSelection {
  isInTextBox: boolean
  /** Where it is: by its boxes, or, in a text box, which has none, by the finger that made it. */
  x: number
  y: number
}

function isTextBox(element: Element | null): element is HTMLInputElement | HTMLTextAreaElement {
  return element instanceof HTMLInputElement || element instanceof HTMLTextAreaElement
}

function readSettledSelection(finger: { x: number; y: number } | null): SettledSelection | null {
  const focused = getDeepActiveElement(document)
  if (isTextBox(focused)) {
    const { selectionStart, selectionEnd } = focused
    if (selectionStart === null || selectionStart === selectionEnd) return null
    const box = focused.getBoundingClientRect()
    const isFingerIn = finger !== null && finger.y > box.top && finger.y < box.bottom
    return {
      isInTextBox: true,
      x: isFingerIn ? finger.x : box.left + box.width / 2,
      y: isFingerIn ? finger.y : box.top + box.height / 2,
    }
  }

  const selection = window.getSelection()
  if (!selection || selection.rangeCount === 0) return null
  const last = [...selection.getRangeAt(0).getClientRects()].findLast((rect) => rect.width > 0)
  // Across shadow roots a selection can have no boxes here, and still text.
  return {
    isInTextBox: false,
    x: last ? last.left + last.width / 2 : (finger?.x ?? window.innerWidth / 2),
    y: last ? last.top + last.height / 2 : (finger?.y ?? window.innerHeight / 2),
  }
}

/**
 * Calls `onSettled` once a finger's selection has stopped changing: after the long press that made
 * it, and again after a handle was dragged.
 */
export function watchFingerSelection(onSettled: (selection: SettledSelection) => void): () => void {
  let timer: ReturnType<typeof setTimeout> | undefined
  let finger: { x: number; y: number } | null = null
  let lastPressOnControl = Number.NEGATIVE_INFINITY

  const controller = new AbortController()
  const { signal } = controller
  const capture = { capture: true, passive: true, signal }

  document.addEventListener(
    "selectionchange",
    () => {
      clearTimeout(timer)
      if (performance.now() - lastPressOnControl < PAGE_SELECTS_WITHIN_MS) return
      timer = setTimeout(() => {
        const selection = readSettledSelection(finger)
        if (selection) onSettled(selection)
      }, SELECTION_SETTLE_MS)
    },
    { signal },
  )
  document.addEventListener(
    "pointerdown",
    (event) => {
      finger = { x: event.clientX, y: event.clientY }
    },
    capture,
  )
  // A long press, which selects, ends with no click.
  document.addEventListener(
    "click",
    (event) => {
      const [target] = event.composedPath()
      if (target instanceof Element && target.closest(PRESSED_CONTROLS)) {
        lastPressOnControl = performance.now()
      }
    },
    capture,
  )
  signal.addEventListener("abort", () => clearTimeout(timer))

  return () => controller.abort()
}
