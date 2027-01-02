import type { Spot } from "../manga/overlay"
import type { PictureLook } from "../manga/page-geometry"
import type { PassageBox, PreparedPicture } from "./render"
import type { Point } from "@/types/dom"
import { OVERLAY_HOST_ATTRIBUTE } from "@/utils/constants/dom-labels"
import { BAR_GAP } from "../manga/bar-place"
import { PictureOverlay, setBox } from "../manga/overlay"
import {
  drawnRect,
  isFixedIn,
  isolates,
  isShown,
  layoutParent,
  layoutPlace,
  paneBox,
  sharedBox,
} from "../manga/page-geometry"
import { isOpaque } from "./find-picture"
import { drawPictureBand } from "./render"
import { seenOn } from "./seen-on"

const EDGE_PX = 4
/** A bar that goes in fades for this long (ui/picture-bars.tsx), and comes back for the pointer. */
const FADE_MS = 300
/** The frames light up after the reader saw the translation, and so much later at its right edge. */
const FLASH = { after: 300, across: 500 }

const NO_TRANSFORM = "none"

function isTurned({ transform, rotate }: CSSStyleDeclaration): boolean {
  if (rotate && rotate !== NO_TRANSFORM && !/^0(?:deg)?$/.test(rotate)) return true
  if (!transform || transform === NO_TRANSFORM) return false
  const { a, b, c, d } = new DOMMatrixReadOnly(transform)
  return Math.abs(b) > 1e-3 || Math.abs(c) > 1e-3 || a < 0 || d < 0
}

/** A corner's radii, `size` being the box a percentage is of. */
function radii(value: string, size: { width: number; height: number }): [number, number] {
  const [x = "0", y = x] = value.split(" ")
  const px = (part: string, of: number) =>
    part.endsWith("%") ? (Number.parseFloat(part) / 100) * of : Number.parseFloat(part) || 0
  return [px(x, size.width), px(y, size.height)]
}

const CORNERS = [
  ["borderTopLeftRadius", "left", "top"],
  ["borderTopRightRadius", "right", "top"],
  ["borderBottomRightRadius", "right", "bottom"],
  ["borderBottomLeftRadius", "left", "bottom"],
] as const

const inset = (style: CSSStyleDeclaration, side: "left" | "top" | "right" | "bottom") =>
  (Number.parseFloat(style.getPropertyValue(`border-${side}-width`)) || 0) +
  (Number.parseFloat(style.getPropertyValue(`padding-${side}`)) || 0)

/**
 * What the transitions of an element's look end at: as one begins, its computed style still is the
 * one from before that.
 */
function transitionEnds(element: Element): Keyframe[] {
  return element
    .getAnimations()
    .filter((animation) => animation instanceof CSSTransition)
    .map(({ effect }) => (effect as KeyframeEffect).getKeyframes().at(-1)!)
}

/** Whether an element is hidden, or on its way to that. */
function isHidden(element: Element): boolean {
  return (
    !isShown(element) ||
    transitionEnds(element).some(
      ({ opacity, visibility }) => opacity === "0" || visibility === "hidden",
    )
  )
}

const area = ({ width, height }: { width: number; height: number }) => width * height

/**
 * Whether the picture shows through something the site has over that picture, such as a card's
 * shade. What dims the page around it too is a dialog's backdrop.
 */
function isShade(over: Element, image: HTMLImageElement): boolean {
  if (isOpaque(over)) return false
  const box = over.getBoundingClientRect()
  const shared = sharedBox([box, image.getBoundingClientRect()])
  if (!shared || area(shared) < area(box) / 2) return false
  return isFixedIn(image, document.body) || !isFixedIn(over, document.body)
}

/** Whether an element is painted after all that has no position, and what is in it along with it. */
function isLayered(style: CSSStyleDeclaration): boolean {
  return style.position !== "static" || isolates(style)
}

/** What lies over a picture that isn't a manga page: also one that is turned, or has round corners. */
export class ImageOverlay extends PictureOverlay<PreparedPicture> {
  /** The frame around the passage the reader picked. */
  readonly passageMark = document.createElement("div")
  /** The one around the passage under the pointer. */
  private readonly pointedMark = document.createElement("div")
  private readonly corners = [
    [0, 0],
    [100, 0],
    [0, 100],
  ].map(([left, top]) => {
    const corner = document.createElement("i")
    corner.style.cssText = `position:absolute;left:${left}%;top:${top}%`
    return corner
  })
  private current: PreparedPicture | null = null
  private flash: HTMLElement | null = null
  private isInTurned = false
  private layering = ""
  /** `layerDepth` as the drawing's place was chosen. */
  private placedDepth = -1
  private wasLayer = false
  private fadedAt = 0

  constructor(readonly image: HTMLImageElement) {
    super(image, (over) => isShade(over, image), null, drawPictureBand)
    this.bar.frame.classList.add("rf-wide-bar")
    this.passageMark.className = "rf-passage"
    this.pointedMark.className = "rf-passage rf-pointed"
    this.pointedMark.toggleAttribute("data-idle", true)
    this.bands.append(...this.corners)
  }

  override setBar(state: "none" | "waiting" | "out") {
    if (state === "waiting" && this.barState === "out") this.fadedAt = performance.now() + FADE_MS
    super.setBar(state)
  }

  override setResult(prepared: PreparedPicture | null) {
    this.current = prepared
    this.pointedMark.remove()
    this.flash?.remove()
    this.flash = null
    super.setResult(prepared)
  }

  /** A point of the window in the picture's own pixels; null while no translation is over it. */
  toPicture({ x, y }: Point): Point | null {
    if (!this.current || !this.passageLayer.isConnected) return null
    const [origin, right, bottom] = this.corners.map((corner) => corner.getBoundingClientRect())
    const across = { x: right!.left - origin!.left, y: right!.top - origin!.top }
    const down = { x: bottom!.left - origin!.left, y: bottom!.top - origin!.top }
    const size = across.x * down.y - across.y * down.x
    if (!size) return null
    const from = { x: x - origin!.left, y: y - origin!.top }
    return {
      x: ((from.x * down.y - from.y * down.x) / size) * this.current.width,
      y: ((across.x * from.y - across.y * from.x) / size) * this.current.height,
    }
  }

  /** The window's pixels one of the picture's is shown at, while a translation is over it. */
  get scale(): number {
    return this.current ? this.pageSize.width / this.current.width : 1
  }

  private get passageLayer() {
    return this.drawing.host
  }

  markPassage(passage: PassageBox | null) {
    if (passage) this.putMark(this.passageMark, passage)
    else this.passageMark.remove()
  }

  /** `isPicked`: it has the other frame, and two over each other would be darker. */
  pointAt(passage: PassageBox | null, isPicked = false) {
    const { pointedMark } = this
    pointedMark.toggleAttribute("data-idle", !passage)
    // It fades out where it was, and as it was.
    if (!passage) return
    pointedMark.toggleAttribute("data-picked", isPicked)
    this.putMark(pointedMark, passage)
  }

  /** Whether the reader sees half of the picture, or of what its panes and the window can show. */
  get isInView(): boolean {
    const rect = this.screenRect
    if (!rect || !this.surroundings || this.isHiddenBySite) return false
    const page = { left: 0, top: 0, width: window.innerWidth, height: window.innerHeight }
    const seen = sharedBox([rect, page])
    if (!seen) return false
    const box = this.image.getBoundingClientRect()
    const panes = this.surroundings.panes.map((pane) => paneBox(pane, box))
    // The picture may be drawn smaller than its box, or larger and cropped by that.
    const limits = [this.pageSize, box, page, ...panes]
    return (["width", "height"] as const).every(
      (side) => seen[side] >= Math.min(...limits.map((limit) => limit[side])) / 2,
    )
  }

  /** Lights a frame around each passage once, from the left to the right. */
  flashPassages(passages: readonly PassageBox[]) {
    const { current } = this
    this.flash?.remove()
    this.flash = null
    if (!current || passages.length === 0) return
    const flash = document.createElement("div")
    flash.className = "rf-flash"
    let left = passages.length
    for (const passage of passages) {
      const mark = document.createElement("div")
      mark.className = "rf-passage"
      const delay = FLASH.after + (passage.cx / current.width) * FLASH.across
      mark.style.animationDelay = `${Math.round(delay)}ms`
      this.putMark(mark, passage, flash)
    }
    flash.addEventListener("animationend", () => {
      if (--left === 0) flash.remove()
    })
    this.flash = flash
    this.bands.append(flash)
  }

  private putMark(mark: HTMLElement, passage: PassageBox, parent = this.bands) {
    const { current } = this
    if (!current) return
    const { style } = mark
    const percent = (part: number, whole: number) => `${(part / whole) * 100}%`
    style.left = percent(passage.cx + passage.left, current.width)
    style.top = percent(passage.cy + passage.top, current.height)
    style.width = percent(passage.right - passage.left, current.width)
    style.height = percent(passage.bottom - passage.top, current.height)
    const originX = percent(-passage.left, passage.right - passage.left)
    const originY = percent(-passage.top, passage.bottom - passage.top)
    style.transformOrigin = `${originX} ${originY}`
    style.transform = passage.angle ? `rotate(${passage.angle}deg)` : ""
    if (mark.parentNode !== parent) parent.append(mark)
  }

  /**
   * The site may have a headline, a badge or a button over the picture, which the drawing leaves
   * in sight by coming before it in the page.
   */
  protected override spots(holder: Element): Spot[] {
    const picture = this.image.closest("picture") ?? this.image
    const first = this.firstThingOver()
    this.placedDepth = this.layerDepth()
    const spots = [picture.nextSibling, null].map((next) => ({ parent: holder, next }))
    // Painted over the picture all the same, where the site's rules go by what comes after that.
    // They may do so only under the pointer, for what is hidden until then.
    if (this.isLayeredIn(holder)) this.wasLayer = true
    else {
      const next = picture.nextElementSibling
      const isFirst = !this.wasLayer && next !== null && this.isHiddenOver(next)
      spots.splice(isFirst ? 0 : 1, 0, { parent: holder, next: picture })
    }
    return first ? [{ parent: first.parentElement!, next: first }, ...spots] : spots
  }

  private isHiddenOver(element: Element): boolean {
    const boxes = [this.image, element].map((each) => each.getBoundingClientRect())
    return isHidden(element) && sharedBox(boxes) !== null
  }

  /** Whether the picture is in a layer of `parent`, or is one: it is over what comes before that. */
  private isLayeredIn(parent: Element): boolean {
    for (
      let node: Element | null = this.image;
      node && node !== parent;
      node = node.parentElement
    ) {
      if (isLayered(getComputedStyle(node))) return true
    }
    return false
  }

  /** How many steps up from the picture the first layer around it is; none where it is one. */
  private layerDepth(): number {
    let depth = 0
    let node: Element | null = this.image
    for (; node && !isLayered(getComputedStyle(node)); node = node.parentElement) depth++
    return depth
  }

  /**
   * A picture that fades or grows under the pointer is a layer meanwhile, over a drawing that comes
   * before it. After that, a badge may be under a drawing that doesn't.
   */
  protected override isInPlace(holder: Element): boolean {
    if (this.layerDepth() === this.placedDepth) return true
    const { host } = this.drawing
    const best = this.spots(holder)[0]!
    return best.parent === host.parentNode && (best.next === host || best.next === host.nextSibling)
  }

  protected override seenOn(): PictureLook {
    return seenOn(this.image)
  }

  protected override look(): string {
    return `${super.look()} ${this.seenOn().style.filter} ${this.readLayering()}`
  }

  private readLayering(): string {
    return `${getComputedStyle(this.image).zIndex} ${this.layerDepth()}`
  }

  /** What the site has over the picture although it comes before that in the page. */
  private firstThingOver(): Element | null {
    const picture = this.image.getBoundingClientRect()
    const isOver = (element: Element) => {
      if (element.hasAttribute(OVERLAY_HOST_ATTRIBUTE)) return false
      const style = getComputedStyle(element)
      // A header that the page scrolls under isn't the picture's own.
      if (!isLayered(style) || /fixed|sticky/.test(style.position)) return false
      return (
        !(Number(style.zIndex) || 0) &&
        sharedBox([picture, element.getBoundingClientRect()]) !== null
      )
    }
    let first: Element | null = null
    for (let node: Element = this.image; node.parentElement; node = node.parentElement) {
      // What is in a layer is over or under what comes before that as a whole.
      if (isLayered(getComputedStyle(node))) break
      const siblings = [...node.parentElement.children]
      first = siblings.slice(0, siblings.indexOf(node)).find(isOver) ?? first
    }
    return first
  }

  /** The site's rules may go by what comes right after the picture (`img + .caption`). */
  protected override layoutIn(parent: Element): string {
    return [this.image, parent, ...parent.children]
      .filter((element) => !element.hasAttribute(OVERLAY_HOST_ATTRIBUTE))
      .map((element) => {
        const { opacity, visibility, color, backgroundColor } = getComputedStyle(element)
        const place = element instanceof HTMLElement ? layoutPlace(element) : ""
        const ends = JSON.stringify(transitionEnds(element))
        return [place, opacity, visibility, color, backgroundColor, ends].join()
      })
      .join()
  }

  protected override place(full = false) {
    const layering = this.readLayering()
    super.place(full || layering !== this.layering)
    this.layering = this.readLayering()
    if (!this.visible) return
    // By its own height: of one scrolled out of its pane as little shows, and the bar goes with it.
    const room = this.image.getBoundingClientRect().height - 2 * BAR_GAP
    const bar = this.barSlot.firstElementChild?.clientHeight ?? 0
    this.bar.frame.toggleAttribute("data-low", room < bar)
    if (!this.surroundings || !this.drawing.host.isConnected) return
    if (full) this.isInTurned = this.findTurned()
    const look = this.seenOn()
    const { style } = look
    this.drawing.frame.style.filter = style.filter.includes("drop-shadow") ? "" : style.filter
    if (this.beside && (this.isInTurned || isTurned(style))) this.placeTurned(look)
    else {
      const straight = { translate: "", rotate: "", scale: "", transform: "" }
      Object.assign(this.drawing.frame.style, straight)
      this.roundCorners(look)
    }
  }

  private findTurned(): boolean {
    const { container } = this.surroundings!
    let node = layoutParent(this.image)
    for (; node && node !== container; node = layoutParent(node)) {
      if (isTurned(getComputedStyle(node))) return true
    }
    return false
  }

  /**
   * Beside the picture, what turns both turns the drawing too: it goes where layout has the
   * picture, and is turned as that is by itself.
   */
  private placeTurned(look: PictureLook) {
    const { image, drawing, bands } = this
    const { style, objectFit } = look
    const { offsetLeft, offsetTop, offsetWidth, offsetHeight } = image
    const own = { left: offsetLeft, top: offsetTop, width: offsetWidth, height: offsetHeight }
    const { drawn, content } = drawnRect(image, own, look)
    const frame = /cover|none/.test(objectFit) ? content : drawn
    drawing.frame.style.display = ""
    setBox(drawing.frame, frame)
    setBox(bands, { ...drawn, left: drawn.left - frame.left, top: drawn.top - frame.top })
    const [x = 0, y = 0] = style.transformOrigin.split(" ").map(Number.parseFloat)
    const { translate, rotate, scale, transform } = style
    Object.assign(drawing.frame.style, { translate, rotate, scale, transform })
    drawing.frame.style.transformOrigin = `${x + own.left - frame.left}px ${y + own.top - frame.top}px`
    drawing.frame.style.borderRadius = style.borderRadius
    this.pageSize = { width: drawn.width, height: drawn.height }
  }

  /**
   * Cuts the drawing's corners as round as the site has them: the picture's own, or those of a box
   * that cuts it off there.
   */
  private roundCorners(look: PictureLook) {
    const { drawing } = this
    const frame = drawing.frame.getBoundingClientRect()
    const boxes = [
      look,
      ...this.surroundings!.drawingPanes.map((element) => ({
        element: element as HTMLElement,
        style: getComputedStyle(element),
      })),
    ]
    const scale = frame.width / drawing.frame.offsetWidth || 1
    const round: [number, number][] = CORNERS.map(() => [0, 0])
    for (const { element, style: own } of boxes) {
      const rect = element.getBoundingClientRect()
      const size = { width: element.offsetWidth, height: element.offsetHeight }
      for (const [index, [property, side, end]] of CORNERS.entries()) {
        const [x, y] = radii(own[property] || "0", size)
        const [insetX, insetY] = [inset(own, side), inset(own, end)]
        const isThere =
          Math.abs(Math.abs(rect[side] - frame[side]) - insetX * scale) < 1.5 &&
          Math.abs(Math.abs(rect[end] - frame[end]) - insetY * scale) < 1.5
        if (!isThere) continue
        round[index] = [
          Math.max(round[index]![0], x - insetX),
          Math.max(round[index]![1], y - insetY),
        ]
      }
    }
    const px = (axis: 0 | 1) => round.map((corner) => `${corner[axis]}px`).join(" ")
    drawing.frame.style.borderRadius = `${px(0)} / ${px(1)}`
  }

  protected override placeBar() {
    super.placeBar()
    // Wider than the picture, it would leave the window on the left.
    const bar = this.barSlot.firstElementChild
    this.barSlot.style.translate = ""
    const left = bar?.getBoundingClientRect().left ?? EDGE_PX
    if (left < EDGE_PX) this.barSlot.style.translate = `${EDGE_PX - left}px 0`
  }

  /** Whether a point of the window is on the picture, or on its bar where that can be seen. */
  holds({ x, y }: Point): boolean {
    const isSeen = this.barState === "out" || performance.now() < this.fadedAt
    const bar = isSeen ? this.barSlot.firstElementChild : null
    const boxes = [this.screenRect, bar?.getBoundingClientRect()]
    return boxes.some(
      (box) => box && x >= box.left && x <= box.right && y >= box.top && y <= box.bottom,
    )
  }
}
