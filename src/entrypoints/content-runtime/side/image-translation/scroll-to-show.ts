import type { Box } from "../manga/page-geometry"
import { holdsFixed, isInTopLayer, layoutParent } from "../manga/page-geometry"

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
    const next = layoutParent(node)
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

/** How far `pane` can be scrolled up and down from where it is. */
function roomIn(pane: Element): [up: number, down: number] {
  const room = pane.scrollHeight - pane.clientHeight
  const { display, flexDirection } = getComputedStyle(pane)
  // A chat laid out from its end is at 0 there, and less than that further up.
  const isReversed =
    pane.scrollTop < 0 || (display.includes("flex") && flexDirection === "column-reverse")
  const top = isReversed ? -room : 0
  return [top - pane.scrollTop, top + room - pane.scrollTop]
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
    const [up, down] = roomIn(pane)
    const by = Math.max(up, Math.min(missing(pane.getBoundingClientRect()), down))
    // Not `scrollBy`, which has Firefox for Android draw the list off: see `keepAboveWindow`.
    if (by !== 0) pane.scrollTo({ top: pane.scrollTop + by, behavior: "smooth" })
    top -= by
  }
  const by = inWindow ? missing({ top: 0, height: bottom }) : 0
  if (by !== 0) window.scrollTo({ top: window.scrollY + by, behavior: "smooth" })
}
