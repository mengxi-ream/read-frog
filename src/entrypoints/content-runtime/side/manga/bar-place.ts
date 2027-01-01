import type { Box, MangaPageElement } from "./page-geometry"
import { OVERLAY_HOST_ATTRIBUTE } from "@/utils/constants/dom-labels"
import {
  alphaOf,
  DIM_ALPHA,
  elementsAt,
  hasBackdrop,
  holdersOf,
  isShown,
  pseudoLayers,
  stackingIndex,
} from "./page-geometry"

/** Between the bar and the page's edges, the window's, and the site's things. */
export const BAR_GAP = 8
/** Things of the site's the bar goes below, one after the other, before it gives up. */
const MAX_STEPS = 12
/** A picture smaller than this, stretched over a page, is there to catch clicks. */
const SPACER_PX = 100
/** The site's things are looked for this far apart: a button is hardly smaller. */
const SAMPLE_PX = 26

/** Whether something over a page is known not to hide it, such as a see-through picture. */
export type LayerCheck = (over: Element) => boolean

export interface BarPlace {
  /** The bar stays this far from the window's top, `BAR_GAP` more to its edge. */
  top: number
  /** The z-index that has it above whatever takes the clicks there. */
  zIndex: string
  /** Something hides the whole page, such as a dialog's backdrop. */
  covered: boolean
}

/** What of the site's lies over the page, which `holders` hold, at any of these points. */
function elementsOver(
  element: MangaPageElement,
  holders: ReadonlySet<Element>,
  xs: number[],
  ys: number[],
): Element[] {
  const over = new Set<Element>()
  for (const x of xs) {
    for (const y of ys) {
      const hits = elementsAt({ x, y })
      const isHit = hits.includes(element)
      for (const hit of hits) {
        if (hit === element) break
        const isHolder = holders.has(hit)
        // What holds the page may draw a layer over it too.
        if (isHolder && pseudoLayers(hit).length === 0) break
        if (!hit.hasAttribute(OVERLAY_HOST_ATTRIBUTE)) over.add(hit)
        // A page that lets the pointer through isn't found: the rest is behind what holds it.
        if (isHolder && !isHit) break
      }
    }
  }
  return [...over]
}

/** The z-index in `container` that shows right above `layer`, and above what it draws itself. */
function indexOver(layer: Element, container: Element): number {
  const drawn = Math.max(...pseudoLayers(layer).map(({ zIndex }) => Number(zIndex) || 0))
  const index = Number.isFinite(drawn) ? String(drawn) : undefined
  return Number(stackingIndex(layer, container, index)) || 0
}

/** Whether the page can't be seen, or only dimly, under `layer`. */
function hides(layer: Element, isLayer: LayerCheck): boolean {
  if (!isShown(layer) || isLayer(layer)) return false
  if (layer instanceof HTMLImageElement) return layer.naturalWidth >= SPACER_PX
  return alphaOf(getComputedStyle(layer).backgroundColor) >= DIM_ALPHA
}

/**
 * Where a bar of `size` can be seen and clicked on a page: at the top of what shows of it
 * (`seen`), or below what the site has over the page there. Most readers have a header that is
 * see-through until the pointer comes to it, and takes the clicks all the same: the bar stays
 * clear of it from the start, or it would jump away from under the pointer. What is taller than
 * half of what shows of the page is no such thing but a layer over it, to turn pages with, and the
 * bar goes above it. So is what isn't there itself, only a layer it draws (`pseudoLayers`).
 * `zIndex` is the page's own in `container`, where the bar is.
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
  // The other way round where less shows of the page than the gap.
  const [start, end] = [Math.min(left, right), Math.max(left, right)]
  const holders = holdersOf(element)
  let top = BAR_GAP
  for (let step = 0; step < MAX_STEPS; step++) {
    const edge = Math.max(seen.top, top) + BAR_GAP
    if (edge + size.height > bottom) break
    const over = elementsOver(element, holders, xs, [edge + 2, edge + size.height - 2])
    const isThere = (box: DOMRect) =>
      box.bottom > edge && box.top < edge + size.height && box.right > start && box.left < end
    const things = over
      .filter((other) => !holders.has(other))
      .map((other) => other.getBoundingClientRect())
      .filter((box) => box.height < tall && isThere(box))
    if (things.length > 0) {
      top = Math.max(...things.map((box) => box.bottom))
      continue
    }
    // Its own background is no more than where its box is, and behind the page in what holds that.
    const covers = (layer: Element) => {
      if (holders.has(layer)) return false
      return isThere(layer.getBoundingClientRect()) ? hides(layer, isLayer) : hasBackdrop(layer)
    }
    const layers = over.filter((layer) => !covers(layer))
    const highest = Math.max(0, ...layers.map((layer) => indexOver(layer, container)))
    return {
      top,
      zIndex: highest > (Number(zIndex) || 0) ? String(highest) : zIndex,
      covered: layers.length < over.length,
    }
  }
  return { top: BAR_GAP, zIndex, covered: false }
}
