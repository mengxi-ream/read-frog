import type {
  SelectionVerticalBounds,
  ViewportPoint,
  ViewportRect,
} from "@/entrypoints/content-runtime/selection/selection-toolbar/positioning"
import {
  getToolbarViewportPosition,
  SelectionDirection,
} from "@/entrypoints/content-runtime/selection/selection-toolbar/positioning"

const TOOLBAR_MARGIN = 4

interface VerticalRange {
  top: number
  bottom: number
}

/**
 * Where the toolbar's top left corner goes, in the coordinates of the box's wrapper: by the
 * selected lines, in the rows of the box that show above its bottom bar. Where those have no
 * room, as in the side panel's box with a line or two in it, or in a box scrolled mostly out of
 * sight, the toolbar goes above the box, or below it, in the rows of the page that show.
 */
export function placeHubSelectionToolbar({
  anchor,
  toolbar,
  inside,
  lines,
  box,
  shown,
}: {
  /** The caret at the selection's end, in the middle of its line. */
  anchor: ViewportPoint
  toolbar: { width: number; height: number }
  /** The part of the box the toolbar may cover: all of it above the bottom bar. */
  inside: ViewportRect
  lines: SelectionVerticalBounds
  /** The whole box, its bottom bar included. */
  box: VerticalRange
  shown: VerticalRange
}) {
  const top = Math.max(inside.top, shown.top)
  const bottom = Math.min(inside.bottom, shown.bottom)
  const position = getToolbarViewportPosition(
    SelectionDirection.BOTTOM_RIGHT,
    anchor,
    toolbar,
    { ...inside, top, bottom, height: bottom - top },
    TOOLBAR_MARGIN,
    "below",
    lines,
  )
  if (position.y >= lines.bottom || position.y + toolbar.height <= lines.top) return position
  // Next to the box, not to a caret scrolled out of it.
  const anchorInBox = { x: anchor.x, y: Math.min(Math.max(anchor.y, box.top), box.bottom) }
  return getToolbarViewportPosition(
    SelectionDirection.BOTTOM_RIGHT,
    anchorInBox,
    toolbar,
    { ...inside, top: shown.top, bottom: shown.bottom, height: shown.bottom - shown.top },
    TOOLBAR_MARGIN,
    "above",
    box,
  )
}

/**
 * The rows of `element` that show, in its own coordinates: those inside the window and inside
 * its nearest ancestor that clips, such as the side panel's scroll area.
 */
export function getShownRows(element: HTMLElement): VerticalRange {
  let top = 0
  let bottom = window.innerHeight
  for (let ancestor = element.parentElement; ancestor; ancestor = ancestor.parentElement) {
    if (getComputedStyle(ancestor).overflowY === "visible") continue
    const rect = ancestor.getBoundingClientRect()
    top = Math.max(top, rect.top)
    bottom = Math.min(bottom, rect.bottom)
    break
  }
  const offset = element.getBoundingClientRect().top
  return { top: top - offset, bottom: bottom - offset }
}
