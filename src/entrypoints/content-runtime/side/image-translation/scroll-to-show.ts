import type { Box } from "../manga/page-geometry"
import { holdsFixed, isInTopLayer } from "../manga/page-geometry"

/** The box around an element as the browser lays it out, in open shadow trees too. */
function around(element: Element): Element | null {
  const root = element.getRootNode()
  const host = root instanceof ShadowRoot ? root.host : null
  return element.assignedSlot ?? element.parentElement ?? host
}

/** Whether <body> leaves its scrolling to the window, and says how that goes. */
function isBodyWindow(): boolean {
  const { overflowX, overflowY } = getComputedStyle(document.documentElement)
  return overflowX === "visible" && overflowY === "visible"
}

/** Whether `element` is what the window scrolls. */
function isWindow(element: Element): boolean {
  if (element === document.documentElement || element === document.scrollingElement) return true
  return element === document.body && isBodyWindow()
}

/** A site holds its page still under a lightbox: moved by us, the reader couldn't move it back. */
function isWindowHeld(): boolean {
  const { overflowY } = getComputedStyle(isBodyWindow() ? document.body : document.documentElement)
  return /hidden|clip/.test(overflowY)
}

/** What `element` goes along with as the reader scrolls it, the innermost first. */
function scrollersOf(element: Element): { panes: Element[]; inWindow: boolean } {
  const panes: Element[] = []
  let node = element
  let { position } = getComputedStyle(element)
  while (position !== "fixed" && !isInTopLayer(node)) {
    const next = around(node)
    if (!next || isWindow(next)) return { panes, inWindow: !isWindowHeld() }
    node = next
    const style = getComputedStyle(node)
    // Something absolute goes by the first box that has a position, past those in between.
    if (position === "absolute" && style.position === "static" && !holdsFixed(style)) continue
    position = style.position
    if (/auto|scroll/.test(style.overflowY) && node.scrollHeight > node.clientHeight) {
      panes.push(node)
    }
  }
  return { panes, inWindow: false }
}

/**
 * Scrolls what `element` is in until `part` of it shows in the window above `bottom`: a lightbox or
 * a dialog with the picture in it, and not the page behind that.
 */
export function scrollToShow(element: Element, part: Element, bottom: number) {
  let { top, height } = part.getBoundingClientRect()
  /** How far it is from the middle of what shows of `pane`; zero where it is in there already. */
  const missing = (pane: Pick<Box, "top" | "height">) => {
    const end = pane.top + pane.height
    const [from, to] = [Math.max(0, pane.top), Math.min(bottom, end)]
    const [start, stop] = from < to ? [from, to] : [pane.top, end]
    return top >= start && top + height <= stop ? 0 : top + height / 2 - (start + stop) / 2
  }
  const { panes, inWindow } = scrollersOf(element)
  for (const pane of panes) {
    const left = pane.scrollHeight - pane.clientHeight - pane.scrollTop
    const by = Math.max(-pane.scrollTop, Math.min(missing(pane.getBoundingClientRect()), left))
    if (by !== 0) pane.scrollBy({ top: by, behavior: "smooth" })
    top -= by
  }
  const by = inWindow ? missing({ top: 0, height: bottom }) : 0
  if (by !== 0) window.scrollBy({ top: by, behavior: "smooth" })
}
