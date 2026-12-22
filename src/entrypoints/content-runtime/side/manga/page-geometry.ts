// Where a manga page is on screen, and what of the site's is around and over it. All in viewport
// pixels.

export type MangaPageElement = HTMLImageElement | HTMLCanvasElement

export interface Box {
  left: number
  top: number
  width: number
  height: number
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

/** Where the picture is drawn, and the element's content box, which crops it when it covers. */
export function drawnRect(
  element: MangaPageElement,
  rect: Box,
  style: CSSStyleDeclaration,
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
  const naturalWidth = element instanceof HTMLImageElement ? element.naturalWidth : element.width
  const naturalHeight = element instanceof HTMLImageElement ? element.naturalHeight : element.height
  const fit = style.objectFit || "fill"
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
  const position = style.objectPosition || "50% 50%"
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

/**
 * Where layout puts `element` and how large, whatever a transform makes of that: to see whether
 * something moved it, also while its reader slides or zooms it.
 */
export function layoutPlace(element: HTMLElement): string {
  let [left, top] = [0, 0]
  for (let node: Element | null = element; node instanceof HTMLElement; node = node.offsetParent) {
    left += node.offsetLeft
    top += node.offsetTop
  }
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

/** Whether the reader sees `element`, wherever it is: a reader may keep its other pages hidden. */
export function isShown(element: Element): boolean {
  if (!element.isConnected) return false
  if (typeof element.checkVisibility === "function") {
    return element.checkVisibility({ opacityProperty: true, visibilityProperty: true })
  }
  const style = getComputedStyle(element)
  return style.visibility !== "hidden" && style.display !== "none" && style.opacity !== "0"
}

/** Whether an element without a z-index keeps the ones inside it to itself all the same. */
function isolates(style: CSSStyleDeclaration): boolean {
  const differs = (value: string | undefined, initial = "none") => !!value && value !== initial
  return (
    /fixed|sticky/.test(style.position) ||
    Number(style.opacity || 1) < 1 ||
    differs(style.transform) ||
    differs(style.translate) ||
    differs(style.rotate) ||
    differs(style.scale) ||
    differs(style.filter) ||
    differs(style.backdropFilter) ||
    differs(style.perspective) ||
    differs(style.clipPath) ||
    differs(style.maskImage) ||
    differs(style.mixBlendMode, "normal") ||
    differs(style.isolation, "auto") ||
    /layout|paint|strict|content/.test(style.contain || "") ||
    /transform|translate|rotate|scale|opacity|filter|perspective|clip-path|mask|position/.test(
      style.willChange || "",
    )
  )
}

/**
 * The z-index something in `container` needs to show right above `element`: that of the
 * outermost stacking context around it in there, its own included. A z-index counts on a
 * positioned box, and on a flex or grid item without a position.
 */
export function stackingIndex(element: Element, container: Element): string {
  let index = "auto"
  for (let node: Element | null = element; node && node !== container; node = node.parentElement) {
    const style = getComputedStyle(node)
    const parent = node.parentElement ? getComputedStyle(node.parentElement).display : ""
    const takesIndex = style.position !== "static" || /flex|grid/.test(parent)
    if (takesIndex && style.zIndex !== "auto") index = style.zIndex
    else if (isolates(style)) index = "0"
  }
  return index
}

/** Whether `element` stays where it is as `container` scrolls. */
export function isFixedIn(element: Element, container: Element): boolean {
  for (let node: Element | null = element; node && node !== container; node = node.parentElement) {
    if (getComputedStyle(node).position === "fixed") return true
  }
  return false
}

/** The boxes in `container` that clip `element`: scroll panes, `overflow: hidden`. */
export function clippingAncestors(element: Element, container: Element): Element[] {
  const panes: Element[] = []
  for (let node = element.parentElement; node && node !== container; node = node.parentElement) {
    const style = getComputedStyle(node)
    if (style.overflowX !== "visible" || style.overflowY !== "visible") panes.push(node)
  }
  return panes
}
