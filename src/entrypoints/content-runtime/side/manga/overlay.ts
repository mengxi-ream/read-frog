import type { LayerCheck } from "./bar-place"
import type { Box, MangaPageElement, PictureLook, Size } from "./page-geometry"
import type { PreparedMangaPage } from "./render"
import { NOTRANSLATE_CLASS, OVERLAY_HOST_ATTRIBUTE } from "@/utils/constants/dom-labels"
import { MANGA_PAGE_UI_CSS } from "@/utils/content-ui-css"
import { readInPagePanelLeft } from "@/utils/in-page-panel"
import { BAR_GAP, placeForBar } from "./bar-place"
import {
  clippingAncestors,
  drawnRect,
  holdersOf,
  isFixedIn,
  isShown,
  layoutParent,
  layoutPlace,
  paneBox,
  sharedBox,
  stackingIndex,
  topLayerAround,
} from "./page-geometry"
import { drawMangaPageBand } from "./render"

const DRAWING_TAG = "read-frog-manga-page"
const BAR_TAG = "read-frog-manga-bar"
const Z_INDEX_PROPERTY = "--rf-manga-z"
/** On text in a closed tree that the reader may select: "on" once they begin to. */
export const SELECTABLE_ATTRIBUTE = "data-selectable"
/** The side of the square that tells where a layer is and how large the site shows it. */
const PROBE_PX = 100
/** A canvas taller than this many device pixels is drawn in several, which every browser takes. */
const BAND_HEIGHT = 4096
/** The most device pixels one page's drawing takes; a bigger page is drawn a little softer. */
const PIXEL_BUDGET = 24_000_000
/**
 * The least room the bar looks for, whatever it says at the moment: it stays where it is as a
 * page goes from one state to the next. Only one that says more takes its own size.
 */
const BAR_SIZE = { width: 160, height: 32 }

/** Events that would reach the site's own handlers (turning the page on a click) past the bar. */
export const CONTAINED_EVENTS = [
  "click",
  "dblclick",
  "pointerdown",
  "pointerup",
  "mousedown",
  "mouseup",
  "touchstart",
  "touchend",
  "contextmenu",
  "keydown",
  "keyup",
] as const

// Page CSS can't reach into the shadow tree, and an !important :host rule wins over the page's
// own !important ones, so these hold whatever the site's stylesheets say about unknown elements.
// They win over the host's inline style too, so its z-index comes by a custom property, which
// `all` leaves alone, as it does the direction. A page is laid out anew to be printed, and the
// layers would be where its pictures were on screen: it is printed as the site has it.
const HOST_CSS = `
:host {
  all: initial !important;
  direction: ltr !important;
  display: block !important;
  position: absolute !important;
  left: 0 !important;
  top: 0 !important;
  overflow-anchor: none !important;
  pointer-events: none !important;
  visibility: inherit !important;
  z-index: var(${Z_INDEX_PROPERTY}, auto) !important;
  -webkit-user-select: none !important;
  user-select: none !important;
}
[${SELECTABLE_ATTRIBUTE}="on"] {
  -webkit-user-select: text;
  user-select: text;
}
:host([data-fixed]) {
  position: fixed !important;
}
.rf-probe {
  position: absolute;
  left: 0;
  top: 0;
  width: ${PROBE_PX}px;
  height: ${PROBE_PX}px;
  visibility: hidden;
}
.rf-frame {
  position: absolute;
  overflow-y: clip;
}
.rf-frame.rf-drawing {
  overflow: hidden;
}
.rf-frame[data-framed]::after {
  content: "";
  position: absolute;
  inset: 0;
  border: 4px solid var(--rf-accent);
  outline: 2px solid white;
  outline-offset: -6px;
}
.rf-bands,
.rf-bands > canvas {
  position: absolute;
}
.rf-bands {
  isolation: isolate;
}
.rf-bands > canvas {
  left: 0;
  width: 100%;
}
.rf-bands[data-original] > canvas {
  visibility: hidden;
}
.rf-bar-slot {
  position: sticky;
  width: 100%;
  height: 0;
  display: flex;
  align-items: flex-start;
  justify-content: flex-end;
  padding-right: 8px;
  padding-top: 8px;
  pointer-events: none;
}
.rf-bar-slot[data-followed] {
  position: absolute;
}
/* A bar wider than its picture is beside it in part. To what opens at a button there, a box that
   clips along one axis clips along both, and the button is out of sight. */
.rf-frame.rf-wide-bar {
  overflow: visible;
  clip-path: inset(0 -100vw);
}
/* Lower than its bar, a picture has that over its lower edge. */
.rf-frame.rf-wide-bar[data-low] {
  clip-path: none;
}
.rf-passage {
  position: absolute;
  z-index: 1;
  border-radius: 2px;
  background: color-mix(in oklab, var(--rf-accent) 10%, transparent);
  box-shadow: 0 0 0 2px color-mix(in oklab, var(--rf-accent) 60%, transparent);
}
.rf-passage.rf-pointed {
  transition: opacity 120ms ease-out;
}
.rf-passage.rf-pointed[data-idle] {
  opacity: 0;
}
.rf-passage.rf-pointed[data-picked] {
  visibility: hidden;
}
.rf-flash > .rf-passage {
  animation: rf-flash 900ms ease-in-out both;
}
.rf-bands[data-original] > .rf-flash {
  visibility: hidden;
}
@keyframes rf-flash {
  0%, 100% { opacity: 0; }
  30%, 60% { opacity: 1; }
}
@media print {
  :host {
    display: none !important;
  }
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

/**
 * A closed shadow tree for what is ours in the page. The picture under a translation may be one
 * the page itself can't read, when the background got it with the reader's cookies, and an open
 * root would give the page's scripts its text, the canvases its lettering is drawn on, and our
 * buttons.
 *
 * A script can move the selection into a closed tree all the same: Chrome then tells it the text,
 * and Firefox hands it the nodes. So nothing in there can be selected (`HOST_CSS`) until the
 * reader begins to, and a click a script made does nothing, but for one on what holds the node
 * the reader is pressing. Once the pointer is on something of ours, nothing stops a script in
 * Firefox: an event's `originalTarget` is the node in here. From there it can read all of the
 * tree, and move what is pressed into another button to click that.
 */
export function attachClosedRoot(host: HTMLElement): ShadowRoot {
  const root = host.attachShadow({ mode: "closed" })
  let pressed: Event | null = null
  for (const type of CONTAINED_EVENTS) {
    root.addEventListener(
      type,
      (event) => {
        if (event.isTrusted) pressed = event
        if (event.isTrusted || type !== "click") return
        // A menu makes the click that the reader's key on an item means, while it hears of that.
        const isOfPress =
          pressed?.eventPhase && (event.target as Node).contains(pressed.target as Node)
        if (isOfPress) return
        event.preventDefault()
        event.stopImmediatePropagation()
      },
      true,
    )
  }
  styleShadowRoot(root)
  return root
}

/** An element of ours among the site's, with a frame in it, over some part of the page. */
class Layer {
  readonly host: HTMLElement
  readonly frame = document.createElement("div")
  private readonly probe = document.createElement("div")
  private zIndex = ""

  constructor(tag: string) {
    this.host = document.createElement(tag)
    this.host.classList.add(NOTRANSLATE_CLASS)
    this.host.setAttribute(OVERLAY_HOST_ATTRIBUTE, "")
    const root = attachClosedRoot(this.host)
    this.probe.className = "rf-probe"
    this.frame.className = "rf-frame"
    root.append(this.probe, this.frame)
  }

  /**
   * Whether it is in a part of the page that is laid out, and shown the right way round: a
   * reader may mirror the row its pages are in, and mirror each of them back.
   */
  get isUpright() {
    const before = this.probe.getBoundingClientRect()
    this.probe.style.translate = "100% 100%"
    const after = this.probe.getBoundingClientRect()
    this.probe.style.translate = ""
    return after.left > before.left && after.top > before.top
  }

  /** Turns the window's pixels into the layer's own: the site may show what it is in scaled. */
  ruler(): (box: Box) => Box {
    const { left, top, width, height } = this.probe.getBoundingClientRect()
    const scaleX = width / PROBE_PX || 1
    const scaleY = height / PROBE_PX || 1
    return (box) => ({
      left: (box.left - left) / scaleX,
      top: (box.top - top) / scaleY,
      width: box.width / scaleX,
      height: box.height / scaleY,
    })
  }

  /**
   * Where `element` is in the window as the layer's ruler is read. Safari tells where a moving
   * thing is at the very moment it is asked, so two answers in a row are of two places: the
   * element was halfway between those before and after the ruler.
   */
  measure(element: Element): { rect: Box; toLayer: (box: Box) => Box } {
    const before = element.getBoundingClientRect()
    const toLayer = this.ruler()
    const after = element.getBoundingClientRect()
    const halfway = (key: keyof Box) => (before[key] + after[key]) / 2
    const rect = {
      left: halfway("left"),
      top: halfway("top"),
      width: halfway("width"),
      height: halfway("height"),
    }
    return { rect, toLayer }
  }

  setZIndex(zIndex: string) {
    // Set only when it changed: the controller hears of every inline style that is.
    if (zIndex === this.zIndex) return
    this.zIndex = zIndex
    this.host.style.setProperty(Z_INDEX_PROPERTY, zIndex)
  }
}

export function setBox({ style }: HTMLElement, { left, top, width, height }: Box) {
  style.left = `${left}px`
  style.top = `${top}px`
  style.width = `${width}px`
  style.height = `${height}px`
}

/** What the bar goes to the end of: <body>, or what the browser shows above that with the page. */
function outerContainer(element: MangaPageElement): Element {
  return topLayerAround(element) ?? document.body ?? document.documentElement
}

/** Where the page ends on the right: the window's edge, or our side panel, which lies over it. */
function pageEnd(): number {
  return readInPagePanelLeft() ?? document.documentElement.clientWidth
}

/**
 * What of `box` is left of where the page ends. All of it where nothing is, but for what our side
 * panel lies over: on a phone, the reader gets to what is past the layout's width by panning.
 */
function beforePageEnd(box: Box | null): Box | null {
  const before = box && sharedBox([box, { ...box, width: pageEnd() - box.left }])
  return before ?? (readInPagePanelLeft() === null ? box : null)
}

/**
 * Draws the part of a picture's translation from `top` to `top + height` (in its own pixels) onto
 * a canvas `scaleX` × `scaleY` device pixels to one of those.
 */
type DrawBand<Prepared> = (
  context: CanvasRenderingContext2D,
  prepared: Prepared,
  scaleX: number,
  scaleY: number,
  top: number,
  height: number,
) => void

/** A place for the drawing: before `next` in `parent`, or at its end. */
export interface Spot {
  parent: Element
  next: Node | null
}

/** What doesn't change as the page scrolls. */
interface Surroundings {
  container: Element
  fixed: boolean
  /** The page's z-index in `container`. */
  zIndex: string
  /** The boxes that clip the page, and those of them that don't clip the drawing by themselves. */
  panes: Element[]
  drawingPanes: Element[]
}

/**
 * What is laid over one picture, a manga page or any other: its translation, and its bar.
 *
 * The lettering goes beside the picture, in what holds it (`spots`). There it moves, fades and
 * is clipped with the page, and lies under the site's menus as the page does, without our doing;
 * it takes no room, so nothing of the site's moves. Where the site's own rules go by a picture's
 * neighbours all the same, it goes to the end of <body> instead; where its scripts do, the site
 * rule says what it goes in (`holder`).
 *
 * The bar always goes to the end of <body>: it has to be above the layers a reader lays over its
 * pages to catch clicks, and clear of its menus (./bar-place.ts). For both, a site's open dialog
 * with the picture in it is the <body>.
 */
export class PictureOverlay<Prepared extends Size> {
  /** Takes the picture's bar (ui/page-bars.tsx, ../image-translation/ui/picture-bars.tsx). */
  readonly barSlot = document.createElement("div")
  protected readonly drawing = new Layer(DRAWING_TAG)
  protected readonly bar = new Layer(BAR_TAG)
  protected readonly bands = document.createElement("div")
  private prepared: Prepared | null = null
  private canvases: HTMLCanvasElement[] = []
  /** The device pixels the drawing was made for; null while nothing is drawn. */
  private drawnSize: { width: number; height: number } | null = null
  /** The page's size in the window. */
  protected pageSize = { width: 0, height: 0 }
  private near = true
  private covered = false
  private framed = false
  protected visible = false
  protected barState: "none" | "waiting" | "out" = "none"
  /** Whether something of the site's hid the picture as the bar was last placed. */
  protected isHiddenBySite = false
  /**
   * Whether the drawing goes beside the picture, or in what `holder` finds; once false, it goes to
   * the end of <body> for good.
   */
  protected beside = true
  /** Where the drawing went beside the picture, and what held that then. */
  private spot: (Spot & { holder: Element }) | null = null
  /** Where the picture was when the overlay was put over it: see `whereabouts`. */
  private placedFor = ""
  protected surroundings: Surroundings | null = null

  constructor(
    readonly element: MangaPageElement,
    private readonly isLayer: LayerCheck,
    /** The site rule's `holder`. */
    private readonly holder: string | null,
    private readonly drawBand: DrawBand<Prepared>,
  ) {
    this.bands.className = "rf-bands"
    this.drawing.frame.classList.add("rf-drawing")
    this.drawing.frame.append(this.bands)
    this.barSlot.className = `rf-bar-slot ${NOTRANSLATE_CLASS} text-base antialiased font-sans text-foreground`
    this.bar.frame.append(this.barSlot)
    for (const type of CONTAINED_EVENTS) {
      this.bar.host.addEventListener(type, (event) => event.stopPropagation())
    }
  }

  /** What shows of the page, for the pointer; null while it isn't shown. */
  get screenRect(): DOMRect | null {
    if (!this.visible) return null
    const rect = this.bar.frame.getBoundingClientRect()
    return rect.width > 0 ? rect : null
  }

  /** The translation to draw: `align` then draws it. */
  setResult(prepared: Prepared | null) {
    this.prepared = prepared
    this.drawnSize = null
    if (!prepared) this.removeDrawing()
  }

  get hasResult() {
    return this.prepared !== null
  }

  /**
   * Near the screen it keeps its drawing. Far from it, the drawing's memory goes, and its bar
   * takes no room: nothing puts that over the page again there, and where the page was before
   * the window changed, it would make the site scroll further than it goes.
   */
  setNear(near: boolean) {
    this.near = near
    if (near) return
    this.removeDrawing()
    this.bar.frame.style.display = "none"
  }

  /**
   * Whether another page, or a curtain of the site's, lies over this one: then nothing of it
   * shows, its bar neither.
   */
  setCovered(covered: boolean) {
    this.covered = covered
  }

  /** Whether the page has a bar, and whether that is out or waits for the pointer. */
  setBar(state: "none" | "waiting" | "out") {
    if (state === this.barState) return
    const had = this.barState !== "none"
    this.barState = state
    if (state === "none") {
      if (!this.framed) this.bar.host.remove()
      return
    }
    if (!had) this.place(true)
    this.placeBar()
  }

  /** Whether the page has a frame around it, as the reader is asked if it is one. */
  setFramed(framed: boolean) {
    if (framed === this.framed) return
    this.framed = framed
    this.bar.frame.toggleAttribute("data-framed", framed)
    if (framed) this.place(true)
    else if (this.barState === "none") this.bar.host.remove()
  }

  /** Whether the site's own picture shows instead of the drawing. */
  showOriginal(original: boolean) {
    this.bands.toggleAttribute("data-original", original)
  }

  /**
   * Puts the overlay over the picture as it is now. `full` also reads again what only changes
   * with the page's layout.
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
    this.placeBar()
  }

  /**
   * Goes with the picture where it moved since, and says whether it did. A drawing of another
   * size is only stretched on the way, as making it again takes more than a frame has: `align`
   * does once the picture is still.
   */
  trail(): boolean {
    if (this.whereabouts() === this.placedFor) return false
    this.place()
    if (this.visible && !this.drawnSize) this.paint()
    return true
  }

  /** The page scrolled, or a pane in it. */
  followScroll() {
    this.trail()
    // One that waits for the pointer is placed as it comes out.
    if (this.barState === "out") this.placeBar()
  }

  /**
   * Takes the drawing from beside the picture, or from what `holder` finds, to the end of <body>
   * for good; false when it was sent there before, or isn't in the page. The rule that says which
   * pictures are pages may go by their neighbours (`:only-child`).
   */
  leavePicture(): boolean {
    if (!this.beside || !this.drawing.host.isConnected) return false
    this.beside = false
    this.place(true)
    return true
  }

  /** Puts the bar where it can be seen and clicked, by what the site has over the page now. */
  protected placeBar() {
    const seen = this.barState === "none" ? null : this.screenRect
    if (!seen || !this.surroundings) return
    const { fixed, panes, zIndex, container } = this.surroundings
    const { clientWidth = 0, clientHeight = 0 } = this.barSlot.firstElementChild ?? {}
    const size = {
      width: Math.max(BAR_SIZE.width, clientWidth),
      height: Math.max(BAR_SIZE.height, clientHeight),
    }
    const place = placeForBar(this.element, seen, size, zIndex, container, this.isLayer)
    this.bar.setZIndex(place.zIndex)
    this.isHiddenBySite = place.covered
    this.barSlot.style.visibility = place.covered ? "hidden" : ""
    // Scrolled with the page, the browser holds the bar at the window's top without a jolt. A
    // page in a pane, or fixed, is followed, and its bar put where that comes to. It leaves the
    // window with the page: what opens at one of its buttons goes by where that is.
    const followed = fixed || panes.length > 0
    this.barSlot.toggleAttribute("data-followed", followed)
    const lowest = seen.height - size.height - BAR_GAP
    const top = followed ? Math.max(0, Math.min(place.top - seen.top, lowest)) : place.top
    const { height } = this.bar.ruler()({ left: 0, top: 0, width: 0, height: top })
    this.barSlot.style.top = `${height}px`
  }

  /**
   * Where the picture is from the overlay's layers, and how much it shows: the same while they
   * scroll as one.
   */
  private whereabouts(): string {
    if (this.covered || !isShown(this.seenOn().element)) return "hidden"
    const rect = this.element.getBoundingClientRect()
    const places = [this.drawing, this.bar]
      .filter((layer) => layer.host.isConnected)
      .flatMap((layer) => Object.values(layer.ruler()(rect)))
    // A pane that the bar is in too scrolls that along, and cuts off another part of the picture.
    const { container, panes } = this.surroundings ?? {}
    if (container && panes?.includes(container)) {
      const { left, top } = container.getBoundingClientRect()
      places.push(rect.left - left, rect.top - top)
    }
    // Scrolled sideways, another part of a wide one is in the window.
    places.push(Math.max(0, rect.left + rect.width - pageEnd()))
    return [...places.map((value) => value.toFixed(2)), this.look()].join(" ")
  }

  /** What the reader sees the picture on. */
  protected seenOn(): PictureLook {
    const style = getComputedStyle(this.element)
    const { objectFit, objectPosition } = style
    return { element: this.element, style, objectFit, objectPosition }
  }

  /** What else of the page its drawing goes by. */
  protected look(): string {
    return this.seenOn().style.opacity
  }

  protected place(full = false) {
    const { element, drawing, bar } = this
    const { width, height } = element.getBoundingClientRect()
    const look = this.seenOn()
    this.visible = width >= 2 && height >= 2 && !this.covered && isShown(look.element)
    if (!this.visible) {
      drawing.frame.style.display = "none"
      bar.frame.style.display = "none"
      this.placedFor = this.whereabouts()
      return
    }
    const container = outerContainer(element)
    const moved = [this.joinDrawing(container), this.joinBar(container)].includes(true)
    if (full || moved || !this.surroundings) this.surroundings = this.lookAround(container)
    if (this.framed) bar.setZIndex(this.surroundings.zIndex)

    const { rect, toLayer: toDrawing } = drawing.measure(element)
    const { drawn, content } = drawnRect(element, rect, look)
    const crop = /cover|none/.test(look.objectFit) ? [drawn, content] : [drawn]
    const shownOf = (panes: Element[]) =>
      sharedBox([...crop, ...panes.map((pane) => paneBox(pane, drawn))])
    const clip = shownOf(this.surroundings.drawingPanes)
    const seen = beforePageEnd(shownOf(this.surroundings.panes))
    const toBar = bar.ruler()
    this.placedFor = this.whereabouts()
    this.pageSize = drawn

    drawing.frame.style.display = clip ? "" : "none"
    if (clip) {
      const frame = toDrawing(clip)
      const page = toDrawing(drawn)
      setBox(drawing.frame, frame)
      setBox(this.bands, { ...page, left: page.left - frame.left, top: page.top - frame.top })
      // What holds the picture fades both; what the picture does itself, its drawing has to do.
      drawing.frame.style.opacity = look.style.opacity
    }
    // No more than what shows: over a pane's whole strip, it would make the window scroll.
    bar.frame.style.display = seen && this.near ? "" : "none"
    if (seen) setBox(bar.frame, toBar(seen))
  }

  /** The places for the drawing where `holder`, which holds the picture, is; the best one first. */
  protected spots(holder: Element): Spot[] {
    return [{ parent: holder, next: null }]
  }

  /** What the drawing must not change by being in `_parent`, such as where layout has the page. */
  protected layoutIn(_parent: Element): string {
    return layoutPlace(this.element)
  }

  /** Whether the drawing's place still is the one for it, `_holder` being what holds the picture. */
  protected isInPlace(_holder: Element): boolean {
    return true
  }

  /** Whether the drawing went somewhere else in the page. */
  private joinDrawing(container: Element): boolean {
    if (!this.prepared || !this.near) return false
    const { host } = this.drawing
    const holder = this.holder
      ? this.element.closest<HTMLElement>(this.holder)
      : (this.element.closest("picture") ?? this.element).parentElement
    // An editor takes out of its text what it didn't put there, as often as that comes back.
    if (holder?.isContentEditable) this.beside = false
    if (!this.beside || !holder) {
      if (host.parentNode === container) return false
      this.putDrawing({ parent: container, next: null })
      return true
    }
    const { spot: last } = this
    const isThere = last?.holder === holder && host.parentNode === last.parent
    if (isThere && this.isInPlace(holder)) return false
    host.remove()
    for (const spot of this.spots(holder)) {
      // What it moved in the place before it is no measure for this one.
      host.remove()
      const before = this.layoutIn(spot.parent)
      this.putDrawing(spot)
      const isLast = spot.parent === container && !spot.next
      if (isLast || (this.layoutIn(spot.parent) === before && this.drawing.isUpright)) {
        this.spot = { ...spot, holder }
        return true
      }
    }
    this.beside = false
    this.joinDrawing(container)
    return true
  }

  private putDrawing({ parent, next }: Spot) {
    const { drawing, bar } = this
    // Where the bar is in there too, as in <body>, it stays above the drawing.
    const end = bar.host.parentNode === parent ? bar.host : null
    parent.insertBefore(drawing.host, next ?? end)
  }

  private joinBar(container: Element): boolean {
    const isEmpty = this.barState === "none" && !this.framed
    if (isEmpty || this.bar.host.parentNode === container) return false
    container.append(this.bar.host)
    return true
  }

  private lookAround(container: Element): Surroundings {
    const { element, drawing, bar } = this
    const fixed = isFixedIn(element, container)
    const zIndex = stackingIndex(element, container)
    // A dialog or popover may be a pane itself; what is in full screen is as large as the window.
    const isPane = container !== document.body && container !== document.fullscreenElement
    const panes = clippingAncestors(element, isPane ? layoutParent(container) : container)
    bar.host.toggleAttribute("data-fixed", fixed)
    const parent = layoutParent(drawing.host)
    if (parent) {
      drawing.host.toggleAttribute("data-fixed", isFixedIn(element, parent))
      drawing.setZIndex(stackingIndex(element, parent))
    }
    const holder = drawing.host.offsetParent
    const isInHolder = (pane: Element) => !holder || holdersOf(pane).has(holder)
    return {
      container,
      fixed,
      zIndex,
      panes,
      drawingPanes: panes.filter(isInHolder),
    }
  }

  /** The device pixels the drawing takes at the page's size. */
  private deviceSize() {
    const dpr = window.devicePixelRatio || 1
    const pixels = this.pageSize.width * this.pageSize.height * dpr * dpr
    const scale = dpr * Math.min(1, Math.sqrt(PIXEL_BUDGET / pixels))
    return {
      width: Math.max(1, Math.round(this.pageSize.width * scale)),
      height: Math.max(1, Math.round(this.pageSize.height * scale)),
    }
  }

  private removeDrawing() {
    for (const canvas of this.canvases) {
      canvas.width = 0
      canvas.height = 0
      canvas.remove()
    }
    this.canvases = []
    this.drawnSize = null
    this.drawing.host.remove()
  }

  private paint() {
    const prepared = this.prepared
    if (!prepared || !this.near) return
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
      this.drawBand(context, prepared, scaleX, scaleY, bandTop / scaleY, bandHeight / scaleY)
    })
    this.drawnSize = target
  }

  destroy() {
    this.removeDrawing()
    this.bar.host.remove()
  }
}

export class MangaPageOverlay extends PictureOverlay<PreparedMangaPage> {
  constructor(element: MangaPageElement, isLayer: LayerCheck, holder: string | null = null) {
    super(element, isLayer, holder, drawMangaPageBand)
  }
}
