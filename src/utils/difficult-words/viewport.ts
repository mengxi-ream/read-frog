// Where the reader can see, for a document in a frame. A frame's own viewport
// can be far larger than what shows of it: the readfrog.app ebook reader lays a
// whole chapter out in one section iframe, as wide as all its pages (or as tall
// as the chapter, scrolled), and shows one page of it through a clipping box in
// the frame around it. So what is on screen in a frame is its viewport clipped
// by every box and viewport around it, up to the top window's. In the top
// window it is the window's viewport.
//
// Only same-origin frames can be measured: above a frame of another origin, its
// own viewport is taken as all there is to see.

/** A rect in some window's viewport, in its CSS px. */
export interface ViewportRect {
  left: number
  top: number
  right: number
  bottom: number
}

/** How a frame's viewport sits in its parent's: `parent = offset + own * scale`. */
interface FrameStep {
  parent: Window
  frameElement: Element
  offsetX: number
  offsetY: number
  scaleX: number
  scaleY: number
}

function frameElementOf(win: Window): Element | null {
  try {
    return win.frameElement
  } catch {
    return null
  }
}

function parentOf(win: Window): Window | null {
  try {
    return win.parent === win ? null : win.parent
  } catch {
    return null
  }
}

function stepOf(win: Window, frameElement: Element): FrameStep | null {
  const parent = parentOf(win)
  const view = frameElement.ownerDocument.defaultView
  if (!parent || !view) return null
  const box = frameElement.getBoundingClientRect()
  const element = frameElement as HTMLElement
  // A frame scaled by a transform measures larger or smaller than its layout.
  const scaleX = element.offsetWidth > 0 ? box.width / element.offsetWidth : 1
  const scaleY = element.offsetHeight > 0 ? box.height / element.offsetHeight : 1
  const style = view.getComputedStyle(frameElement)
  return {
    parent,
    frameElement,
    offsetX: box.left + (element.clientLeft + (Number.parseFloat(style.paddingLeft) || 0)) * scaleX,
    offsetY: box.top + (element.clientTop + (Number.parseFloat(style.paddingTop) || 0)) * scaleY,
    scaleX,
    scaleY,
  }
}

/** The frames between `win` and the top window, nearest first; empty in the top window. */
function frameSteps(win: Window): FrameStep[] {
  const steps: FrameStep[] = []
  for (let current = win; ;) {
    const frameElement = frameElementOf(current)
    if (!frameElement) return steps
    const step = stepOf(current, frameElement)
    if (!step) return steps
    steps.push(step)
    current = step.parent
  }
}

function intersect(a: ViewportRect, b: ViewportRect): ViewportRect {
  return {
    left: Math.max(a.left, b.left),
    top: Math.max(a.top, b.top),
    right: Math.min(a.right, b.right),
    bottom: Math.min(a.bottom, b.bottom),
  }
}

function isEmpty(rect: ViewportRect) {
  return rect.right <= rect.left || rect.bottom <= rect.top
}

/** The element or shadow host `node` sits in, across shadow roots. */
function composedParent(node: Node): Element | null {
  const parent = node.parentNode
  if (!parent) return null
  if (parent.nodeType === Node.DOCUMENT_FRAGMENT_NODE) return (parent as ShadowRoot).host ?? null
  return parent.nodeType === Node.ELEMENT_NODE ? (parent as Element) : null
}

/** Whether an overflow value clips: anything but `visible` (or nothing, where an engine leaves it unset). */
function clips(overflow: string | undefined) {
  return overflow !== undefined && overflow !== "" && overflow !== "visible"
}

/**
 * Whether `element` clips what overflows it. The body's overflow is the
 * viewport's instead while the root leaves its own visible (CSS Overflow 3,
 * §3.3): the ebook reader's frame document hides overflow on a body no taller
 * than its scripts, and shows the book in a fixed box over the whole viewport.
 */
function clipsOverflow(element: Element, view: Window) {
  const style = view.getComputedStyle(element)
  if ((style.contain ?? "").includes("paint")) return true
  if (!clips(style.overflowX) && !clips(style.overflowY)) return false
  const { body, documentElement } = element.ownerDocument
  if (element !== body) return true
  const root = view.getComputedStyle(documentElement)
  return clips(root.overflowX) || clips(root.overflowY)
}

/** `rect`, in the frame element's document, clipped by the boxes around the frame that clip what overflows them. */
function clipByAncestors(frameElement: Element, rect: ViewportRect): ViewportRect {
  const view = frameElement.ownerDocument.defaultView
  if (!view) return rect
  const root = frameElement.ownerDocument.documentElement
  let clipped = rect
  for (let element = composedParent(frameElement); element; element = composedParent(element)) {
    // The root's overflow is the viewport's, clipped below.
    if (element === root) break
    if (!clipsOverflow(element, view)) continue
    const box = element.getBoundingClientRect()
    const left = box.left + element.clientLeft
    const top = box.top + element.clientTop
    clipped = intersect(clipped, {
      left,
      top,
      right: left + element.clientWidth,
      bottom: top + element.clientHeight,
    })
    if (isEmpty(clipped)) return clipped
  }
  return clipped
}

function windowViewport(win: Window): ViewportRect {
  return { left: 0, top: 0, right: win.innerWidth, bottom: win.innerHeight }
}

/**
 * The part of `win`'s viewport the reader can see, in its own px; `null` when
 * none of it shows. The whole viewport in the top window.
 */
export function visibleViewport(win: Window = window): ViewportRect | null {
  const steps = frameSteps(win)
  let rect = windowViewport(win)
  for (const step of steps) {
    rect = {
      left: step.offsetX + rect.left * step.scaleX,
      top: step.offsetY + rect.top * step.scaleY,
      right: step.offsetX + rect.right * step.scaleX,
      bottom: step.offsetY + rect.bottom * step.scaleY,
    }
    rect = intersect(clipByAncestors(step.frameElement, rect), windowViewport(step.parent))
    if (isEmpty(rect)) return null
  }
  for (let index = steps.length - 1; index >= 0; index -= 1) {
    const step = steps[index]!
    rect = {
      left: (rect.left - step.offsetX) / step.scaleX,
      top: (rect.top - step.offsetY) / step.scaleY,
      right: (rect.right - step.offsetX) / step.scaleX,
      bottom: (rect.bottom - step.offsetY) / step.scaleY,
    }
  }
  return rect
}

/** Maps a point in `win`'s viewport to the top window's. */
export function toTopViewport(
  point: { x: number; y: number },
  win: Window = window,
): { x: number; y: number } {
  let { x, y } = point
  for (const step of frameSteps(win)) {
    x = step.offsetX + x * step.scaleX
    y = step.offsetY + y * step.scaleY
  }
  return { x, y }
}

/**
 * Where `win`'s viewport sits in the top window's, as a key that changes when
 * it moves: a page turned in the ebook reader moves the section frame, with no
 * scroll in the frame's own document to tell.
 */
export function framePlacement(win: Window = window): string {
  return frameSteps(win)
    .map((step) => `${step.offsetX},${step.offsetY},${step.scaleX},${step.scaleY}`)
    .join(";")
}
