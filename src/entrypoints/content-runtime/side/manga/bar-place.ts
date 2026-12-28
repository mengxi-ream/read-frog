import type { Box, MangaPageElement } from "./page-geometry"
import { OVERLAY_HOST_ATTRIBUTE } from "@/utils/constants/dom-labels"
import { isShown, stackingIndex } from "./page-geometry"

/** Between the bar and the page's edges, the window's, and the site's things. */
export const BAR_GAP = 8
/** Things of the site's the bar goes below, one after the other, before it gives up. */
const MAX_STEPS = 12
/** From this on, what lies over a page dims it. */
const DIM_ALPHA = 0.2
/** A picture smaller than this, stretched over a page, is there to catch clicks. */
const SPACER_PX = 100
/** The site's things are looked for this far apart: a button is hardly smaller. */
const SAMPLE_PX = 26

/** Whether a picture over a page is known to be no page itself, such as a see-through one. */
export type LayerCheck = (picture: HTMLImageElement) => boolean

export interface BarPlace {
  /** The bar stays this far from the window's top, `BAR_GAP` more to its edge. */
  top: number
  /** The z-index that has it above whatever takes the clicks there. */
  zIndex: string
  /** Something hides the whole page, such as a dialog's backdrop. */
  covered: boolean
}

/** What of the site's lies over the page at any of these points. */
function elementsOver(element: MangaPageElement, xs: number[], ys: number[]): Element[] {
  const over = new Set<Element>()
  for (const x of xs) {
    for (const y of ys) {
      for (const hit of document.elementsFromPoint(x, y)) {
        // The page itself, or what holds it, where it lets the pointer through.
        if (hit.contains(element)) break
        if (!hit.hasAttribute(OVERLAY_HOST_ATTRIBUTE)) over.add(hit)
      }
    }
  }
  return [...over]
}

/** Whether the page can't be seen, or only dimly, under `layer`. */
function hides(layer: Element, isLayer: LayerCheck): boolean {
  if (!isShown(layer)) return false
  if (layer instanceof HTMLImageElement) {
    return layer.naturalWidth >= SPACER_PX && !isLayer(layer)
  }
  const color = getComputedStyle(layer).backgroundColor
  const alpha = color.match(/^rgba\(.*,\s*([\d.]+)\)$|\/\s*([\d.]+)\)$/)
  return Number(alpha?.[1] ?? alpha?.[2] ?? 1) >= DIM_ALPHA
}

/**
 * Where a bar of `size` can be seen and clicked on a page: at the top of what shows of it
 * (`seen`), or below what the site has over the page there. Most readers have a header that is
 * see-through until the pointer comes to it, and takes the clicks all the same: the bar stays
 * clear of it from the start, or it would jump away from under the pointer. What is taller than
 * half of what shows of the page is no such thing but a layer over it, to turn pages with, and the
 * bar goes above it. `zIndex` is the page's own in `container`, where the bar is.
 */
export function placeForBar(
  element: MangaPageElement,
  seen: Box,
  size: { width: number; height: number },
  zIndex: string,
  container: Element,
  isLayer: LayerCheck,
): BarPlace {
  const bottom = Math.min(seen.top + seen.height, window.innerHeight)
  const right = seen.left + seen.width - BAR_GAP
  const left = Math.max(seen.left, right - size.width)
  const count = Math.max(1, Math.ceil((right - left - 4) / SAMPLE_PX))
  const xs = Array.from(
    { length: count + 1 },
    (_, index) => left + 2 + ((right - left - 4) * index) / count,
  )
  const tall = (bottom - Math.max(seen.top, 0)) / 2
  let top = BAR_GAP
  for (let step = 0; step < MAX_STEPS; step++) {
    const edge = Math.max(seen.top, top) + BAR_GAP
    if (edge + size.height > bottom) break
    const over = elementsOver(element, xs, [edge + 2, edge + size.height - 2])
    const things = over
      .map((other) => other.getBoundingClientRect())
      .filter((box) => box.height < tall)
    if (things.length > 0) {
      top = Math.max(...things.map((box) => box.bottom))
      continue
    }
    const layers = over.filter((layer) => !hides(layer, isLayer))
    const highest = Math.max(
      0,
      ...layers.map((layer) => Number(stackingIndex(layer, container)) || 0),
    )
    return {
      top,
      zIndex: highest > (Number(zIndex) || 0) ? String(highest) : zIndex,
      covered: layers.length < over.length,
    }
  }
  return { top: BAR_GAP, zIndex, covered: false }
}
