import type { Point } from "@/types/dom"
import { OVERLAY_HOST_ATTRIBUTE } from "@/utils/constants/dom-labels"

// Where a manga page is on screen, and what of the site's is around and over it. In viewport
// pixels, but for `ownSize`, in the picture's own, and `layoutOffset`, `layoutPlace` and
// `pseudoLayers`, in the page's.

/** A page: its `<img>` or `<canvas>`, or the box of one that its reader shows in strips. */
export type MangaPageElement = HTMLElement

export type Size = Pick<DOMRect, "width" | "height">

export interface Box {
  left: number
  top: number
  width: number
  height: number
}

/** How large a page's file or canvas is: zero until it is there, and for one shown in strips. */
export function ownSize(element: MangaPageElement): Size {
  if (element instanceof HTMLImageElement) {
    return { width: element.naturalWidth, height: element.naturalHeight }
  }
  if (element instanceof HTMLCanvasElement) return { width: element.width, height: element.height }
  return { width: 0, height: 0 }
}

/**
 * How far from the left (or the top) `object-position` puts the picture, of `space` left over,
 * in viewport pixels. A computed position is a percentage of the space, a length, or a
 * `calc()` of both; `scale` is of the element's own pixels.
 */
function positionOffset(position: string, axis: 0 | 1, space: number, scale: number): number {
  const value = position.match(/calc\(.*?\)|\S+/g)?.[axis] ?? "50%"
  let offset: number | null = null
  for (const [, sign, amount, unit] of value.matchAll(/([+-]?)\s*([\d.]+)(%|px)/g)) {
    const size = Number(amount) * (unit === "%" ? space / 100 : scale)
    offset = (offset ?? 0) + (sign === "-" ? -size : size)
  }
  return offset ?? space / 2
}

/** What shows a picture, be it another element than its own, and how that fits the picture in. */
export interface PictureLook {
  element: HTMLElement
  style: CSSStyleDeclaration
  objectFit: string
  objectPosition: string
}

/** Where the picture is drawn, and the element's content box, which crops it when it covers. */
export function drawnRect(
  element: MangaPageElement,
  rect: Box,
  { style, objectFit, objectPosition }: PictureLook,
): { drawn: Box; content: Box } {
  const scaleX = element.offsetWidth ? rect.width / element.offsetWidth : 1
  const scaleY = element.offsetHeight ? rect.height / element.offsetHeight : 1
  const px = (value: string) => Number.parseFloat(value) || 0
  const left = rect.left + (px(style.borderLeftWidth) + px(style.paddingLeft)) * scaleX
  const top = rect.top + (px(style.borderTopWidth) + px(style.paddingTop)) * scaleY
  const width =
    rect.width -
    (px(style.borderLeftWidth) +
      px(style.paddingLeft) +
      px(style.borderRightWidth) +
      px(style.paddingRight)) *
      scaleX
  const height =
    rect.height -
    (px(style.borderTopWidth) +
      px(style.paddingTop) +
      px(style.borderBottomWidth) +
      px(style.paddingBottom)) *
      scaleY
  const content: Box = { left, top, width, height }
  const { width: naturalWidth, height: naturalHeight } = ownSize(element)
  const fit = objectFit || "fill"
  if (fit === "fill" || !naturalWidth || !naturalHeight || width <= 0 || height <= 0) {
    return { drawn: content, content }
  }
  const containScale = Math.min(width / naturalWidth, height / naturalHeight)
  const coverScale = Math.max(width / naturalWidth, height / naturalHeight)
  const noneScale = Math.min(scaleX, scaleY)
  const scale =
    fit === "contain"
      ? containScale
      : fit === "cover"
        ? coverScale
        : fit === "none"
          ? noneScale
          : Math.min(noneScale, containScale)
  const drawnWidth = naturalWidth * scale
  const drawnHeight = naturalHeight * scale
  const position = objectPosition || "50% 50%"
  return {
    drawn: {
      left: left + positionOffset(position, 0, width - drawnWidth, scaleX),
      top: top + positionOffset(position, 1, height - drawnHeight, scaleY),
      width: drawnWidth,
      height: drawnHeight,
    },
    content,
  }
}

/** What `element` is laid out in, past the edge of a shadow tree too: its slot there, or the host. */
export function layoutParent(element: Element): Element | null {
  const parent = element.assignedSlot ?? element.parentElement
  if (parent) return parent
  const root = element.getRootNode()
  return root instanceof ShadowRoot ? root.host : null
}

/** All that `element` is laid out in, as `contains` tells within one tree. */
export function holdersOf(element: Element): Set<Element> {
  const holders = new Set<Element>()
  for (let node = layoutParent(element); node; node = layoutParent(node)) holders.add(node)
  return holders
}

/** Everything at a point from the top down, in the site's open shadow trees too. */
export function elementsAt({ x, y }: Point, root: Document | ShadowRoot = document): Element[] {
  return root
    .elementsFromPoint(x, y)
    .filter((hit) => hit.getRootNode() === root)
    .flatMap((hit) => {
      const inside = hit.hasAttribute(OVERLAY_HOST_ATTRIBUTE) ? null : hit.shadowRoot
      return inside ? [...elementsAt({ x, y }, inside), hit] : [hit]
    })
}

/** How far right and down layout puts `element`, whatever a transform makes of that. */
export function layoutOffset(element: HTMLElement): { left: number; top: number } {
  let [left, top] = [0, 0]
  for (let node: Element | null = element; node instanceof HTMLElement; node = node.offsetParent) {
    left += node.offsetLeft
    top += node.offsetTop
  }
  return { left, top }
}

/**
 * Where layout puts `element` and how large: to see whether something moved it, also while its
 * reader slides or zooms it.
 */
export function layoutPlace(element: HTMLElement): string {
  const { left, top } = layoutOffset(element)
  return [left, top, element.offsetWidth, element.offsetHeight].join(" ")
}

/** What all of them share; null for nothing. */
export function sharedBox(boxes: readonly Box[]): Box | null {
  const left = Math.max(...boxes.map((box) => box.left))
  const top = Math.max(...boxes.map((box) => box.top))
  const width = Math.min(...boxes.map((box) => box.left + box.width)) - left
  const height = Math.min(...boxes.map((box) => box.top + box.height)) - top
  return width > 0 && height > 0 ? { left, top, width, height } : null
}

/** Whether `element` has a place on the page, be it seen there or not. */
export function isLaidOut(element: Element): boolean {
  if (typeof element.checkVisibility === "function") return element.checkVisibility()
  return getComputedStyle(element).display !== "none"
}

/** Whether the reader sees `element`, wherever it is: a reader may keep its other pages hidden. */
export function isShown(element: Element): boolean {
  if (!element.isConnected) return false
  if (typeof element.checkVisibility === "function") {
    return element.checkVisibility({ opacityProperty: true, visibilityProperty: true })
  }
  const style = getComputedStyle(element)
  return style.visibility !== "hidden" && style.display !== "none" && style.opacity !== "0"
}

/**
 * Where a page is looked at to see whether another, or a curtain, lies over it, in parts of what
 * shows of it.
 */
const LOOKED_AT = [
  [0.5, 0.5],
  [0.2, 0.2],
  [0.8, 0.8],
] as const

/**
 * Those of `pages` that one of `opaque` lies over, or one of `curtains`. A reader may keep its
 * whole chapter in one place, none of it hidden, and turn the pages by which one is on top.
 */
export function coveredPages(
  pages: readonly MangaPageElement[],
  opaque: ReadonlySet<Element>,
  curtains: readonly Element[] = [],
): Set<MangaPageElement> {
  const inWindow = { left: 0, top: 0, width: window.innerWidth, height: window.innerHeight }
  const places = pages.flatMap((page) => {
    const place = sharedBox([page.getBoundingClientRect(), inWindow])
    return place ? { page, place } : []
  })
  // The pages of a stack are looked at in the same places.
  const hits = new Map<string, Element[]>()
  const hitsAt = (x: number, y: number) => {
    const key = `${x} ${y}`
    if (!hits.has(key)) hits.set(key, document.elementsFromPoint(x, y))
    return hits.get(key)!
  }
  const covered = places.filter(({ page, place }) => {
    const { left, top, width, height } = place
    const isUnder = (box: Box) => {
      const shared = sharedBox([place, box])
      return shared !== null && shared.width * shared.height > (width * height) / 2
    }
    const isStacked =
      places.some(
        (other) => other.page !== page && opaque.has(other.page) && isUnder(other.place),
      ) || curtains.some((curtain) => isUnder(curtain.getBoundingClientRect()))
    // One that lets the pointer through isn't found at a point, whatever is over it.
    if (!isStacked || getComputedStyle(page).pointerEvents === "none") return false
    return LOOKED_AT.every(([x, y]) => {
      const seen = hitsAt(left + width * x, top + height * y).find(
        (element) => element === page || opaque.has(element) || curtains.includes(element),
      )
      return seen !== undefined && seen !== page
    })
  })
  return new Set(covered.map(({ page }) => page))
}

function differs(value: string | undefined, initial = "none"): boolean {
  return !!value && value !== initial
}

/** Whether an element holds the fixed ones inside it, as the window does otherwise. */
export function holdsFixed(style: CSSStyleDeclaration): boolean {
  return (
    differs(style.transform) ||
    differs(style.translate) ||
    differs(style.rotate) ||
    differs(style.scale) ||
    differs(style.perspective) ||
    differs(style.filter) ||
    differs(style.backdropFilter) ||
    /layout|paint|strict|content/.test(style.contain || "") ||
    /transform|translate|rotate|scale|filter|perspective/.test(style.willChange || "")
  )
}

/** Whether an element without a z-index keeps the ones inside it to itself all the same. */
export function isolates(style: CSSStyleDeclaration): boolean {
  return (
    holdsFixed(style) ||
    /fixed|sticky/.test(style.position) ||
    Number(style.opacity || 1) < 1 ||
    differs(style.clipPath) ||
    differs(style.maskImage) ||
    differs(style.mixBlendMode, "normal") ||
    differs(style.isolation, "auto") ||
    /opacity|clip-path|mask|position/.test(style.willChange || "")
  )
}

/**
 * The z-index something in `container` needs to show right above `element`: that of the
 * outermost stacking context around it in there, its own included. A z-index counts on a
 * positioned box, and on a flex or grid item without a position. `index` is that of something in
 * `element`, to show right above that.
 */
export function stackingIndex(element: Element, container: Element, index = "auto"): string {
  for (let node: Element | null = element; node && node !== container;) {
    const style = getComputedStyle(node)
    const holder = layoutParent(node)
    const parent = holder ? getComputedStyle(holder).display : ""
    const takesIndex = style.position !== "static" || /flex|grid/.test(parent)
    if (takesIndex && style.zIndex !== "auto") index = style.zIndex
    else if (isolates(style)) index = "0"
    node = holder
  }
  return index
}

/**
 * What `element` draws before or after all it holds, out of their flow: a link may be stretched
 * over its whole card by one, and the browser says of a point there that it is on the link.
 */
export function pseudoLayers(element: Element) {
  return ["::before", "::after"].flatMap((pseudo) => {
    const style = getComputedStyle(element, pseudo)
    const { content, position, zIndex, backgroundColor } = style
    if (!content || /^(?:none|normal)$/.test(content) || !/absolute|fixed/.test(position)) return []
    const px = (value: string) => Number.parseFloat(value) || 0
    return [{ position, zIndex, backgroundColor, width: px(style.width), height: px(style.height) }]
  })
}

/** How much a computed colour covers of what is under it, from 0 to 1. */
export function alphaOf(color: string): number {
  if (!color || color === "transparent") return 0
  const alpha = color.match(/^rgba\(.*,\s*([\d.]+)\)$|\/\s*([\d.]+)\)$/)
  return Number(alpha?.[1] ?? alpha?.[2] ?? 1)
}

/** From this on, what lies over a page dims it. */
export const DIM_ALPHA = 0.2

/** Whether `element` keeps the reader from the page around its own box, as an open dialog does. */
export function hasBackdrop(element: Element): boolean {
  return (
    isInTopLayer(element) ||
    pseudoLayers(element).some(
      ({ position, backgroundColor }) =>
        position === "fixed" && alphaOf(backgroundColor) >= DIM_ALPHA,
    )
  )
}

// A browser without one of these would refuse both in one selector.
const TOP_LAYER = [":modal", ":popover-open"]
  .filter((selector) => globalThis.CSS?.supports?.(`selector(${selector})`))
  .join()

/** Whether the browser shows `element` above the page: in full screen, as a modal dialog or a popover. */
export function isInTopLayer(element: Element): boolean {
  if (!element.isConnected) return false
  return element === document.fullscreenElement || (!!TOP_LAYER && element.matches(TOP_LAYER))
}

/**
 * What the browser shows above the page with `element` in it. Only what is in there too is seen
 * over it, and, in a modal dialog, clicked. Null where that is the page as a whole.
 */
export function topLayerAround(element: Element): Element | null {
  for (let node = layoutParent(element); node; node = layoutParent(node)) {
    if (node === document.body) return null
    if (isInTopLayer(node)) return node
  }
  return null
}

/** Whether `element` stays where it is as `container` scrolls. */
export function isFixedIn(element: Element, container: Element): boolean {
  for (let node: Element | null = element; node && node !== container; node = layoutParent(node)) {
    if (getComputedStyle(node).position === "fixed") return true
  }
  return false
}

/**
 * The boxes in `container` that clip `element`: scroll panes, `overflow: hidden`. One it is laid
 * out past doesn't, such as the wrapper around a reader that is fixed over the window.
 */
export function clippingAncestors(element: Element, container: Element | null): Element[] {
  const panes: Element[] = []
  let { position } = getComputedStyle(element)
  for (let node = layoutParent(element); node && node !== container; node = layoutParent(node)) {
    const style = getComputedStyle(node)
    // Without a box of its own it holds nothing, and clips nothing.
    if (style.display === "contents") continue
    const holds =
      holdsFixed(style) ||
      (position !== "fixed" && (position !== "absolute" || style.position !== "static"))
    if (!holds) continue
    const clips = style.overflowX !== "visible" || style.overflowY !== "visible"
    // `overflow` does nothing to an inline box, which is only as high as a line of text.
    if (clips && style.display !== "inline") panes.push(node)
    position = style.position
  }
  return panes
}

/** A pane without its borders and scrollbars, which what is in it never covers. */
function insideBorders(pane: Element): Box {
  const { left, top, width, height } = pane.getBoundingClientRect()
  if (!(pane instanceof HTMLElement) || !pane.clientWidth || !pane.clientHeight) {
    return { left, top, width, height }
  }
  const scaleX = width / pane.offsetWidth
  const scaleY = height / pane.offsetHeight
  return {
    left: left + pane.clientLeft * scaleX,
    top: top + pane.clientTop * scaleY,
    width: pane.clientWidth * scaleX,
    height: pane.clientHeight * scaleY,
  }
}

/** What `pane` clips `box` to: nothing is cut along an axis whose `overflow` is `visible`. */
export function paneBox(pane: Element, box: Box): Box {
  const rect = insideBorders(pane)
  const { overflowX, overflowY } = getComputedStyle(pane)
  const { left, width } = overflowX === "visible" ? box : rect
  const { top, height } = overflowY === "visible" ? box : rect
  return { left, top, width, height }
}
