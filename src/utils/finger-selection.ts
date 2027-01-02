import { getDeepActiveElement } from "@/utils/dom/active-element"
import { closestInPath } from "@/utils/dom/closest-in-path"

/** A selection has to hold still for this long: one made with a finger ends with no event. */
export const SELECTION_SETTLE_MS = 250
/** A page that selects text itself, as its "Copy" button may, does so right as it is tapped. */
const PAGE_SELECTS_WITHIN_MS = 300
/** A double tap selects after the finger has left, and Edge takes a held finger away as it does. */
const LIFTED_WITHIN_MS = 300
/** A browser gives a finger beside the text the nearest word. */
const FINGER_REACH_PX = 24

const PRESSED_CONTROLS = 'button, [role="button"], a[href], select, summary, video'

export interface SettledSelection {
  isInTextBox: boolean
  /** Where it is: by its boxes, or, in a text box, which has none, by the finger that made it. */
  x: number
  y: number
}

type TextBox = HTMLInputElement | HTMLTextAreaElement

type Selected = { textBox: TextBox; start: number; end: number } | { textBox: null; range: Range }

interface Finger {
  x: number
  y: number
  /** Null while it is on the screen. */
  liftedAt: number | null
}

function isTextBox(element: Element | null): element is TextBox {
  return element instanceof HTMLInputElement || element instanceof HTMLTextAreaElement
}

function readSelected(): Selected | null {
  const focused = getDeepActiveElement(document)
  if (isTextBox(focused)) {
    const { selectionStart, selectionEnd } = focused
    if (selectionStart !== null && selectionEnd !== null && selectionStart !== selectionEnd) {
      return { textBox: focused, start: selectionStart, end: selectionEnd }
    }
    // Edge leaves the focus in it as text of the page is selected.
  }
  const selection = window.getSelection()
  if (!selection || selection.rangeCount === 0) return null
  return { textBox: null, range: selection.getRangeAt(0).cloneRange() }
}

function isFingerOn(finger: Finger | null, selected: Selected): boolean {
  if (!finger) return false
  if (finger.liftedAt !== null && performance.now() - finger.liftedAt > LIFTED_WITHIN_MS) {
    return false
  }
  const { x, y } = finger
  const isNear = (rect: DOMRect, reach: number) =>
    x > rect.left - reach &&
    x < rect.right + reach &&
    y > rect.top - reach &&
    y < rect.bottom + reach
  if (selected.textBox) return isNear(selected.textBox.getBoundingClientRect(), 0)
  const rects = [...selected.range.getClientRects()]
  // Across shadow roots a selection can have no boxes here, and still text.
  return rects.length === 0 || rects.some((rect) => isNear(rect, FINGER_REACH_PX))
}

/**
 * Whether a selection was made out of another: a page hears nothing of a finger on a handle or on
 * the system's "Select all" but the selection. A handle leaves the other end where it was.
 */
function continues(next: Selected, previous: Selected | null): boolean {
  if (!previous) return false
  if (next.textBox || previous.textBox) {
    if (!next.textBox || next.textBox !== previous.textBox) return false
    const ends = [previous.start, previous.end]
    return (
      ends.includes(next.start) ||
      ends.includes(next.end) ||
      (next.start < previous.start && next.end > previous.end)
    )
  }
  // Out of a caret with no finger on it, it is taken for a script's. Firefox's "Select all" from the
  // caret's menu looks the same.
  if (previous.range.collapsed && !next.range.collapsed) return false
  if (next.range.startContainer.getRootNode() !== previous.range.startContainer.getRootNode()) {
    return false
  }
  const compare = (how: number) => next.range.compareBoundaryPoints(how, previous.range)
  const start = compare(Range.START_TO_START)
  const end = compare(Range.END_TO_END)
  return (
    start === 0 ||
    end === 0 ||
    // One handle was dragged past the other.
    compare(Range.START_TO_END) === 0 ||
    compare(Range.END_TO_START) === 0 ||
    (start < 0 && end > 0)
  )
}

function getPlace(selected: Selected, finger: Finger | null): SettledSelection {
  if (selected.textBox) {
    const box = selected.textBox.getBoundingClientRect()
    const isFingerIn = finger !== null && finger.y > box.top && finger.y < box.bottom
    return {
      isInTextBox: true,
      x: isFingerIn ? finger.x : box.left + box.width / 2,
      y: isFingerIn ? finger.y : box.top + box.height / 2,
    }
  }
  const last = [...selected.range.getClientRects()].findLast((rect) => rect.width > 0)
  return {
    isInTextBox: false,
    x: last ? last.left + last.width / 2 : (finger?.x ?? window.innerWidth / 2),
    y: last ? last.top + last.height / 2 : (finger?.y ?? window.innerHeight / 2),
  }
}

export interface FingerSelectionWatcher {
  /** Takes the selection there is now for the reader's, as one made before the watch began is. */
  adopt: () => void
  /** Whether a selection of the reader's has changed and not been told of yet. */
  isSettling: () => boolean
  stop: () => void
}

/**
 * Calls `onSettled` once a finger's selection has stopped changing: after the long press that made
 * it, and again after a handle was dragged. Not for what the page selects itself, as a dialog does
 * with the link it offers to copy.
 */
export function watchFingerSelection(
  onSettled: (selection: SettledSelection) => void,
): FingerSelectionWatcher {
  let timer: ReturnType<typeof setTimeout> | undefined
  /** The last one. Null after a mouse, whose selection ends with a mouseup. */
  let finger: Finger | null = null
  /** The last selection, where it was the reader's. */
  let readers: Selected | null = null
  let lastPressOnControl = Number.NEGATIVE_INFINITY

  const stopTimer = () => {
    clearTimeout(timer)
    timer = undefined
  }

  const settle = (selected: Selected) => {
    readers = selected
    stopTimer()
    timer = setTimeout(() => {
      timer = undefined
      const settled = readSelected()
      if (settled) onSettled(getPlace(settled, finger))
    }, SELECTION_SETTLE_MS)
  }

  const controller = new AbortController()
  const { signal } = controller
  const capture = { capture: true, passive: true, signal }

  document.addEventListener(
    "selectionchange",
    () => {
      stopTimer()
      const selected = readSelected()
      const isReaders =
        selected !== null &&
        performance.now() - lastPressOnControl >= PAGE_SELECTS_WITHIN_MS &&
        (continues(selected, readers) || isFingerOn(finger, selected))
      if (isReaders) settle(selected)
      else readers = null
    },
    { signal },
  )
  // A hold on what is selected already changes no selection. Edge takes it for the start of a drag,
  // and shows its menu as that ends where it began.
  for (const type of ["contextmenu", "dragend"] as const) {
    document.addEventListener(
      type,
      ({ clientX, clientY }) => {
        if (!finger) return
        const selected = readSelected()
        // A drag that went nowhere ends at 0, 0.
        const { x, y } = clientX === 0 && clientY === 0 ? finger : { x: clientX, y: clientY }
        if (selected && isFingerOn({ x, y, liftedAt: null }, selected)) settle(selected)
      },
      capture,
    )
  }
  const press = ({ clientX, clientY }: Pick<Touch, "clientX" | "clientY">) => {
    finger = { x: clientX, y: clientY, liftedAt: null }
  }
  document.addEventListener(
    "pointerdown",
    (event) => {
      if (event.pointerType === "mouse") {
        finger = null
        readers = null
      } else press(event)
    },
    capture,
  )
  // Edge for Android can send a finger's touch events alone: see fingers-down.ts.
  document.addEventListener(
    "touchstart",
    ({ changedTouches: [touch] }) => {
      if (touch) press(touch)
    },
    capture,
  )
  // The first of them counts: a finger that scrolls has its pointercancel long before it lifts.
  for (const type of ["pointerup", "pointercancel", "touchend", "touchcancel"] as const) {
    document.addEventListener(
      type,
      () => {
        if (finger) finger.liftedAt ??= performance.now()
      },
      capture,
    )
  }
  // A long press, which selects, ends with no click.
  document.addEventListener(
    "click",
    (event) => {
      if (closestInPath(event, PRESSED_CONTROLS)) lastPressOnControl = performance.now()
    },
    capture,
  )
  signal.addEventListener("abort", stopTimer)

  return {
    adopt: () => {
      readers = readSelected()
    },
    isSettling: () => timer !== undefined,
    stop: () => controller.abort(),
  }
}
