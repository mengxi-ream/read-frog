import type { Box } from "../manga/page-geometry"
import type { Point } from "@/types/dom"
import { OVERLAY_HOST_ATTRIBUTE } from "@/utils/constants/dom-labels"
import { pageKey } from "../manga/capture"
import {
  alphaOf,
  clippingAncestors,
  DIM_ALPHA,
  elementsAt,
  hasBackdrop,
  holdersOf,
  isFixedIn,
  isShown,
  paneBox,
  pseudoLayers,
  sharedBox,
} from "../manga/page-geometry"
import { seenOn } from "./seen-on"

export interface MinSize {
  width: number
  height: number
}

/** The buttons come out by themselves only over a picture this large: smaller ones are in the way. */
export const BUTTONS_MIN_SIZE: MinSize = { width: 240, height: 160 }
/** The reader points at a picture: anything that may hold words, a banner too, but no icon. */
export const POINTED_MIN_SIZE: MinSize = { width: 80, height: 32 }

/** What shows something else than the pictures under it. */
const OPAQUE_TAGS = new Set(["IMG", "VIDEO", "CANVAS", "IFRAME", "EMBED", "OBJECT"])
const OPAQUE_ALPHA = 0.8
/** An element this much of a picture's size lies over all of it. */
const COVERS_MOST = 0.6

/** Whether an `<img>` has a picture to translate, at least `min` on screen. An SVG isn't one. */
export function isTranslatable(image: HTMLImageElement, min: MinSize): boolean {
  if (pageKey(image) === null) return false
  const { width, height } = image.getBoundingClientRect()
  return width >= min.width && height >= min.height && isSeen(image)
}

/** Whether the reader sees a picture, on its `<img>` or on what is under that. */
export function isSeen(image: HTMLImageElement): boolean {
  return isShown(seenOn(image).element)
}

function isIn({ x, y }: Point, { left, top, width, height }: Box): boolean {
  return x >= left && x < left + width && y >= top && y < top + height
}

function isOver(point: Point, element: Element): boolean {
  return isIn(point, element.getBoundingClientRect())
}

/** Whether nothing under an element shows through it. */
export function isOpaque(element: Element): boolean {
  const { backgroundColor, backgroundImage, opacity } = getComputedStyle(element)
  if (Number(opacity || 1) < OPAQUE_ALPHA) return false
  if (OPAQUE_TAGS.has(element.tagName)) return true
  if (backgroundImage.includes("url(")) return true
  return alphaOf(backgroundColor) >= OPAQUE_ALPHA
}

const area = ({ width, height }: { width: number; height: number }) => width * height

/**
 * Whether what the site has over a picture is for that picture, such as a card's shade. What is over
 * the page around it too is a dialog's backdrop.
 */
export function isForPicture(over: Element, image: HTMLImageElement): boolean {
  const box = over.getBoundingClientRect()
  const shared = sharedBox([box, image.getBoundingClientRect()])
  if (!shared || area(shared) < area(box) / 2) return false
  return isFixedIn(image, document.body) || !isFixedIn(over, document.body)
}

/** Whether what the browser finds at a point keeps the reader from a picture under it there. */
function covers(over: Element, image: HTMLImageElement, point: Point): boolean {
  if (!isOver(point, over)) return hasBackdrop(over)
  if (isOpaque(over)) return true
  const { backgroundColor, opacity } = getComputedStyle(over)
  return alphaOf(backgroundColor) * Number(opacity || 1) >= DIM_ALPHA && !isForPicture(over, image)
}

interface LetThrough {
  image: HTMLImageElement
  holders: ReadonlySet<Element>
}

/** A picture that fills this much of what holds it is there to be seen. */
const FILLS = 0.2

/**
 * Whether a picture that lets the pointer through is what the reader points at on `holder`, which
 * they see it in: not a pattern or a glow behind a whole section of the page.
 */
function isShownBy(
  holder: Element,
  { image, holders }: LetThrough,
  over: readonly Element[],
  point: Point,
): boolean {
  if ([...holders].indexOf(holder) < 2) return true
  // A link over a whole card may have its words elsewhere, or for no eye.
  const isText = (element: Element) =>
    !holders.has(element) &&
    isOver(point, element) &&
    isShown(element) &&
    !!element.textContent?.trim()
  // With an empty `alt`, or none, the site doesn't say that it shows anything.
  if (!image.alt && over.some(isText)) return false
  const box = holder.getBoundingClientRect()
  const shared = sharedBox([box, image.getBoundingClientRect()])
  return shared !== null && shared.width * shared.height >= box.width * box.height * FILLS
}

/** Whether an element shows at a point, as far as what it scrolls in, or is cut off by, goes. */
function isUnclippedAt(point: Point, element: Element): boolean {
  const box = element.getBoundingClientRect()
  return clippingAncestors(element, document.body).every((pane) => isIn(point, paneBox(pane, box)))
}

/**
 * The pictures at a point that let the pointer through: the browser doesn't find those there. An
 * `inert` one is such too, whatever its `pointer-events` say.
 */
function picturesLettingThrough(hits: readonly Element[], point: Point): LetThrough[] {
  const roots = new Set(hits.map((hit) => hit.getRootNode() as Document | ShadowRoot))
  return [...roots]
    .flatMap((root) => [...root.querySelectorAll("img")])
    .filter((image) => isOver(point, image))
    .map((image) => ({ image, holders: holdersOf(image) }))
    .filter(
      ({ image, holders }) =>
        (getComputedStyle(image).pointerEvents === "none" ||
          [image, ...holders].some((element) => (element as HTMLElement).inert)) &&
        isUnclippedAt(point, image),
    )
}

/**
 * The picture that shows at a point, and what the site has over it there: many sites lay a
 * see-through element over their pictures. `isMeant` tells which are wanted even behind a section.
 */
function findAt(
  point: Point,
  min: MinSize,
  isMeant: (image: HTMLImageElement) => boolean = () => false,
) {
  const isPicture = (image: HTMLImageElement) => isTranslatable(image, min) && !isSpacer(image)
  const hits = elementsAt(point)
  let through: LetThrough[] | null = null
  const over: Element[] = []
  for (const hit of hits) {
    if (hit.hasAttribute(OVERLAY_HOST_ATTRIBUTE)) return null
    if (hit === document.body || hit === document.documentElement) return null
    let image: HTMLImageElement | undefined
    if (hit instanceof HTMLImageElement) image = isPicture(hit) ? hit : undefined
    else {
      through ??= picturesLettingThrough(hits, point).filter((each) => isPicture(each.image))
      // The last one in the page is on top.
      image = through.findLast(
        (each) =>
          each.holders.has(hit) && (isMeant(each.image) || isShownBy(hit, each, over, point)),
      )?.image
    }
    if (image) {
      const holders = holdersOf(image)
      // What holds it may come before it, for a layer that is drawn over all in there. So may
      // another picture that isn't one, and is see-through.
      const isCovered = over.some(
        (each) =>
          !holders.has(each) && !(each instanceof HTMLImageElement) && covers(each, image, point),
      )
      return isCovered ? null : { image, over }
    }
    over.push(hit)
  }
  return null
}

function isSpacer({ naturalWidth, naturalHeight }: HTMLImageElement): boolean {
  return naturalWidth > 0 && naturalWidth <= 2 && naturalHeight <= 2
}

export function pictureAt(point: Point, min: MinSize): HTMLImageElement | null {
  return findAt(point, min)?.image ?? null
}

/** The picture a click at a point picks: also one behind a whole section, which has a frame too. */
export function pickableAt(point: Point): HTMLImageElement | null {
  const found = findAt(point, POINTED_MIN_SIZE) ?? findAt(point, POINTED_MIN_SIZE, () => true)
  return found?.image ?? null
}

/** The lines of text in `element`, without those of a block in it. */
function textLines(element: Element): DOMRect[] {
  return [...element.childNodes].flatMap((node) => {
    if (node instanceof Element) {
      return getComputedStyle(node).display.startsWith("inline") ? textLines(node) : []
    }
    if (!node.textContent?.trim()) return []
    const range = document.createRange()
    range.selectNodeContents(node)
    return [...range.getClientRects()]
  })
}

/** Whether a point is among the lines of a text: beside a short one too. */
function isOnText({ x, y }: Point, element: Element): boolean {
  const lines = textLines(element)
  return (
    lines.some(({ left }) => left <= x) &&
    lines.some(({ right }) => right >= x) &&
    lines.some(({ top }) => top <= y) &&
    lines.some(({ bottom }) => bottom >= y)
  )
}

/** The picture at a point, but null on text of `block` that lies on it, such as a headline. */
export function pictureClearOfText(
  point: Point,
  min: MinSize,
  block: Element | null,
): HTMLImageElement | null {
  const found = findAt(point, min)
  const isText = found?.over.some(
    (element) => block?.contains(element) && isShown(element) && isOnText(point, element),
  )
  return found && !isText ? found.image : null
}

/**
 * Whether a click at a point is on the picture itself: not on something the site has on it, such
 * as a button, which keeps its clicks. What lies over all of the picture is only a layer, also
 * where it is drawn by something that is elsewhere.
 */
export function isClickOn(image: HTMLImageElement, point: Point): boolean {
  const found = findAt(point, { width: 1, height: 1 }, (each) => each === image)
  if (found?.image !== image) return false
  const picture = image.getBoundingClientRect()
  const holders = holdersOf(image)
  return found.over.every((element) => {
    if (holders.has(element)) return true
    const boxes = isOver(point, element) ? [element.getBoundingClientRect()] : pseudoLayers(element)
    return boxes.some(
      ({ width, height }) => width * height >= picture.width * picture.height * COVERS_MOST,
    )
  })
}

/** Every picture on the page that can be translated, in open shadow trees too. */
export function translatablePictures(): HTMLImageElement[] {
  const pictures: HTMLImageElement[] = []
  const collect = (root: Document | ShadowRoot) => {
    for (const element of root.querySelectorAll("*")) {
      if (element.shadowRoot) collect(element.shadowRoot)
      if (element instanceof HTMLImageElement && isTranslatable(element, POINTED_MIN_SIZE)) {
        pictures.push(element)
      }
    }
  }
  collect(document)
  return pictures
}
