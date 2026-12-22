import type { PreparedMangaPage } from "./render"
import { NOTRANSLATE_CLASS, OVERLAY_HOST_ATTRIBUTE } from "@/utils/constants/dom-labels"
import { MANGA_PAGE_UI_CSS } from "@/utils/content-ui-css"
import { drawMangaPageBand } from "./render"

export type MangaPageElement = HTMLImageElement | HTMLCanvasElement

const HOST_TAG = "read-frog-manga-page"
const Z_INDEX_PROPERTY = "--rf-manga-z"
/** A canvas taller than this many device pixels is drawn in several, which every browser takes. */
const BAND_HEIGHT = 4096
/** The most device pixels one page's drawing takes; a bigger page is drawn a little softer. */
const PIXEL_BUDGET = 24_000_000

// Page CSS can't reach into the shadow tree, and an !important :host rule wins over the page's
// own !important ones, so these hold whatever the site's stylesheets say about unknown elements.
// They win over the host's inline style too, so its z-index comes by a custom property, which
// `all` leaves alone.
const HOST_CSS = `
:host {
  all: initial !important;
  display: block !important;
  position: absolute !important;
  left: 0 !important;
  top: 0 !important;
  width: 0 !important;
  height: 0 !important;
  margin: 0 !important;
  padding: 0 !important;
  border: 0 !important;
  overflow: visible !important;
  pointer-events: none !important;
  transform: none !important;
  visibility: visible !important;
  opacity: 1 !important;
  z-index: var(${Z_INDEX_PROPERTY}, auto) !important;
}
:host([data-fixed]) {
  position: fixed !important;
}
.rf-frame {
  position: absolute;
  left: 0;
  top: 0;
  pointer-events: none;
}
.rf-bands {
  position: absolute;
  inset: 0;
}
.rf-bands > canvas {
  position: absolute;
  left: 0;
  width: 100%;
}
.rf-bar-slot {
  position: sticky;
  top: 8px;
  height: 0;
  display: flex;
  justify-content: flex-end;
  padding-right: 8px;
  padding-top: 8px;
  pointer-events: none;
}
`

let sharedSheet: CSSStyleSheet | null | undefined

function styleShadowRoot(root: ShadowRoot) {
  const css = `${MANGA_PAGE_UI_CSS}\n${HOST_CSS}`
  if (sharedSheet === undefined) {
    try {
      sharedSheet = new CSSStyleSheet()
      sharedSheet.replaceSync(css)
    } catch {
      sharedSheet = null
    }
  }
  if (sharedSheet) {
    try {
      root.adoptedStyleSheets = [sharedSheet]
      return
    } catch {
      // Firefox may refuse a sheet made in the content script's world for the page's tree.
    }
  }
  const style = document.createElement("style")
  style.textContent = css
  root.append(style)
}

interface DrawnRect {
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

/** Where the picture is drawn inside the element, in viewport pixels. */
export function drawnRect(element: MangaPageElement, rect: DOMRect, style: CSSStyleDeclaration) {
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
  const content: DrawnRect = { left, top, width, height }
  const naturalWidth = element instanceof HTMLImageElement ? element.naturalWidth : element.width
  const naturalHeight = element instanceof HTMLImageElement ? element.naturalHeight : element.height
  const fit = style.objectFit || "fill"
  if (fit === "fill" || !naturalWidth || !naturalHeight || width <= 0 || height <= 0) {
    return { drawn: content, content, scaleX, scaleY }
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
    scaleX,
    scaleY,
  }
}

function isShown(element: Element) {
  if (typeof element.checkVisibility === "function") {
    return element.checkVisibility({ opacityProperty: true, visibilityProperty: true })
  }
  const style = getComputedStyle(element)
  return style.visibility !== "hidden" && style.display !== "none" && style.opacity !== "0"
}

/**
 * The z-index the overlay needs in `container` to show above the page's own stacking contexts
 * around the picture: the outermost one's, the picture's own included. A z-index counts on a
 * positioned box, and on a flex or grid item without one.
 */
function stackingIndex(element: Element, container: Element): string {
  let index = "auto"
  for (let node: Element | null = element; node && node !== container; node = node.parentElement) {
    const style = getComputedStyle(node)
    const parent = node.parentElement ? getComputedStyle(node.parentElement).display : ""
    const stacks = style.position !== "static" || /flex|grid/.test(parent)
    if (stacks && style.zIndex !== "auto") index = style.zIndex
    else if (
      index === "auto" &&
      (style.transform !== "none" || Number(style.opacity) < 1 || style.filter !== "none")
    ) {
      index = "0"
    }
  }
  return index
}

function isPageLike(element: Element) {
  return element instanceof HTMLImageElement || element instanceof HTMLCanvasElement
}

function hasFixedAncestor(element: Element) {
  for (let node: Element | null = element; node; node = node.parentElement) {
    if (getComputedStyle(node).position === "fixed") return true
  }
  return false
}

/** The boxes that clip `element`: scroll panes, `overflow: hidden`. */
function clippingAncestors(element: Element): Element[] {
  const panes: Element[] = []
  for (
    let node = element.parentElement;
    node && node !== document.body;
    node = node.parentElement
  ) {
    const style = getComputedStyle(node)
    if (style.overflowX !== "visible" || style.overflowY !== "visible") panes.push(node)
  }
  return panes
}

/** The part of the screen `panes` all show. */
function clipRect(panes: readonly Element[]): DrawnRect | null {
  let clip: DrawnRect | null = null
  for (const node of panes) {
    const rect = node.getBoundingClientRect()
    const box = { left: rect.left, top: rect.top, width: rect.width, height: rect.height }
    if (!clip) {
      clip = box
    } else {
      const left = Math.max(clip.left, box.left)
      const top = Math.max(clip.top, box.top)
      clip = {
        left,
        top,
        width: Math.max(0, Math.min(clip.left + clip.width, box.left + box.width) - left),
        height: Math.max(0, Math.min(clip.top + clip.height, box.top + box.height) - top),
      }
    }
  }
  return clip
}

/**
 * The translation laid over one manga page. Its host goes at the end of <body>, not next to
 * the site's picture: a sibling would change what the site's `img + img` or `:last-child`
 * rules match, or take a cell of its grid, and move the page. Positioned absolutely, it moves
 * with the page as it scrolls; a picture in a pane of its own, or fixed, is followed by
 * `align()`, which the controller calls whenever something may have moved it.
 */
export class MangaPageOverlay {
  readonly host: HTMLElement
  readonly barSlot: HTMLElement
  private readonly frame: HTMLElement
  private readonly bands: HTMLElement
  private prepared: PreparedMangaPage | null = null
  private canvases: HTMLCanvasElement[] = []
  /** The device pixels the drawing was made for; null while nothing is drawn. */
  private drawnSize: { width: number; height: number } | null = null
  private frameSize = { width: 0, height: 0 }
  private near = true
  private peeking = false
  private visible = false
  /** Where the picture was when the overlay was put over it: see `whereabouts`. */
  private placedFor = ""
  /** What doesn't change as the page scrolls, read again by `align(true)`. */
  private context: { fixed: boolean; zIndex: string; panes: Element[] } | null = null

  constructor(readonly element: MangaPageElement) {
    this.host = document.createElement(HOST_TAG)
    this.host.classList.add(NOTRANSLATE_CLASS)
    this.host.setAttribute(OVERLAY_HOST_ATTRIBUTE, "")
    // Closed: the picture under a translation may be one the page itself can't read, when the
    // background got it with the reader's cookies, and an open root would give the page the
    // canvases its lettering is drawn on.
    const root = this.host.attachShadow({ mode: "closed" })
    styleShadowRoot(root)
    this.frame = document.createElement("div")
    this.frame.className = "rf-frame"
    this.bands = document.createElement("div")
    this.bands.className = "rf-bands"
    this.barSlot = document.createElement("div")
    this.barSlot.className = `rf-bar-slot ${NOTRANSLATE_CLASS} text-base antialiased font-sans text-foreground`
    this.frame.append(this.bands, this.barSlot)
    root.append(this.frame)
  }

  /** Whether the site's picture shows: the overlay follows it. */
  get shown() {
    return this.visible
  }

  /** The frame's place on screen, for the pointer: null while the picture isn't shown. */
  get screenRect(): DOMRect | null {
    return this.visible ? this.frame.getBoundingClientRect() : null
  }

  setResult(prepared: PreparedMangaPage | null) {
    this.prepared = prepared
    this.drawnSize = null
    this.paint()
  }

  get hasResult() {
    return this.prepared !== null
  }

  /** Near the screen it keeps its drawing; far from it, the drawing's memory goes. */
  setNear(near: boolean) {
    if (near === this.near) return
    this.near = near
    if (near) this.paint()
    else this.releaseCanvases()
  }

  setPeeking(peeking: boolean) {
    this.peeking = peeking
    this.bands.style.visibility = peeking ? "hidden" : ""
  }

  get isPeeking() {
    return this.peeking
  }

  /** Whether scrolling can move the picture away from the overlay: it is in a pane, or fixed. */
  get followsScroll() {
    return !this.context || this.context.fixed || this.context.panes.length > 0
  }

  /**
   * Puts the overlay over the picture as it is now. `full` also reads again what only changes
   * with the page's layout (a fixed reader, the stacking, the panes that clip it).
   */
  align(full = false) {
    this.place(full)
    if (!this.visible) return
    const size = this.deviceSize()
    const drawn = this.drawnSize
    if (
      !drawn ||
      Math.abs(drawn.width - size.width) > drawn.width * 0.02 ||
      Math.abs(drawn.height - size.height) > drawn.height * 0.02
    ) {
      this.paint()
    }
  }

  /**
   * Goes with the picture where it moved since, and says whether it did. A drawing of another
   * size is only stretched on the way, as making it again takes more than a frame has: `align`
   * does once the picture is still.
   */
  trail(): boolean {
    if (!this.element.isConnected || this.whereabouts() === this.placedFor) return false
    this.place()
    if (!this.drawnSize) this.paint()
    return true
  }

  /** Where the picture is from the overlay's host: the same while the two scroll as one. */
  private whereabouts() {
    const { left, top, width, height } = this.element.getBoundingClientRect()
    const origin = this.host.getBoundingClientRect()
    return [left - origin.left, top - origin.top, width, height].join(" ")
  }

  private place(full = false) {
    const element = this.element
    if (!element.isConnected) {
      this.hide()
      return
    }
    // In fullscreen only the fullscreen element's tree is drawn: the overlay goes in there.
    const fullscreen = document.fullscreenElement
    const container =
      fullscreen &&
      fullscreen !== element &&
      fullscreen.contains(element) &&
      !isPageLike(fullscreen)
        ? fullscreen
        : (document.body ?? document.documentElement)
    if (this.host.parentNode !== container) {
      container.append(this.host)
      full = true
    }
    if (!isShown(element)) {
      this.hide()
      return
    }
    const rect = element.getBoundingClientRect()
    if (rect.width < 2 || rect.height < 2) {
      this.hide()
      return
    }
    const style = getComputedStyle(element)
    if (full || !this.context) {
      const zIndex = stackingIndex(element, container)
      // Set only when it changed: the controller hears of every inline style that is.
      if (this.context?.zIndex !== zIndex) this.host.style.setProperty(Z_INDEX_PROPERTY, zIndex)
      this.context = {
        fixed: hasFixedAncestor(element),
        zIndex,
        panes: clippingAncestors(element),
      }
      this.host.toggleAttribute("data-fixed", this.context.fixed)
    }
    // The host sits in <body>, outside whatever scales the picture, so viewport pixels are its
    // own pixels.
    const { drawn, content } = drawnRect(element, rect, style)
    const origin = this.host.getBoundingClientRect()
    const left = drawn.left - origin.left
    const top = drawn.top - origin.top
    const width = drawn.width
    const height = drawn.height
    this.frame.style.display = ""
    // Placed by left and top, not a transform: the bar's sticky top is worked out before
    // transforms, and would put it at the page's bottom once the reader scrolled a page down.
    this.frame.style.left = `${left}px`
    this.frame.style.top = `${top}px`
    this.frame.style.width = `${width}px`
    this.frame.style.height = `${height}px`
    this.frameSize = { width, height }

    // Clipped like the picture: by the element when it covers, by the panes it sits in.
    let clip = style.objectFit === "cover" || style.objectFit === "none" ? content : null
    const panes = clipRect(this.context.panes)
    if (panes) {
      clip = clip
        ? (() => {
            const l = Math.max(clip.left, panes.left)
            const t = Math.max(clip.top, panes.top)
            return {
              left: l,
              top: t,
              width: Math.max(0, Math.min(clip.left + clip.width, panes.left + panes.width) - l),
              height: Math.max(0, Math.min(clip.top + clip.height, panes.top + panes.height) - t),
            }
          })()
        : panes
    }
    if (clip) {
      const insetTop = Math.max(0, clip.top - drawn.top)
      const insetLeft = Math.max(0, clip.left - drawn.left)
      const insetBottom = Math.max(0, drawn.top + drawn.height - clip.top - clip.height)
      const insetRight = Math.max(0, drawn.left + drawn.width - clip.left - clip.width)
      this.frame.style.clipPath = `inset(${insetTop}px ${insetRight}px ${insetBottom}px ${insetLeft}px)`
    } else {
      this.frame.style.clipPath = ""
    }
    this.visible = true
    this.placedFor = this.whereabouts()
  }

  /** The device pixels the drawing takes at the frame's size. */
  private deviceSize() {
    const dpr = window.devicePixelRatio || 1
    const pixels = this.frameSize.width * this.frameSize.height * dpr * dpr
    const scale = dpr * Math.min(1, Math.sqrt(PIXEL_BUDGET / pixels))
    return {
      width: Math.max(1, Math.round(this.frameSize.width * scale)),
      height: Math.max(1, Math.round(this.frameSize.height * scale)),
    }
  }

  private hide() {
    this.visible = false
    this.placedFor = this.whereabouts()
    this.frame.style.display = "none"
  }

  private releaseCanvases() {
    for (const canvas of this.canvases) {
      canvas.width = 0
      canvas.height = 0
      canvas.remove()
    }
    this.canvases = []
    this.drawnSize = null
  }

  private paint() {
    const prepared = this.prepared
    if (!prepared || !this.near) {
      this.releaseCanvases()
      return
    }
    if (this.frameSize.width <= 0) return
    const target = this.deviceSize()
    const count = Math.ceil(target.height / BAND_HEIGHT)
    while (this.canvases.length > count) this.canvases.pop()!.remove()
    while (this.canvases.length < count) {
      const canvas = document.createElement("canvas")
      this.bands.append(canvas)
      this.canvases.push(canvas)
    }
    const scaleX = target.width / prepared.width
    const scaleY = target.height / prepared.height
    this.canvases.forEach((canvas, index) => {
      const bandTop = index * BAND_HEIGHT
      const bandHeight = Math.min(BAND_HEIGHT, target.height - bandTop)
      canvas.width = target.width
      canvas.height = bandHeight
      canvas.style.top = `${(bandTop / target.height) * 100}%`
      canvas.style.height = `${(bandHeight / target.height) * 100}%`
      const context = canvas.getContext("2d")
      if (!context) return
      drawMangaPageBand(context, prepared, scaleX, scaleY, bandTop / scaleY, bandHeight / scaleY)
    })
    this.drawnSize = target
  }

  destroy() {
    this.releaseCanvases()
    this.host.remove()
  }
}
