import type { TapOrder } from "./touch-taps"
import type { Config } from "@/types/config/config"
import type { ParagraphGesture } from "@/types/config/translate"
import type { Point } from "@/types/dom"
import { storage } from "#imports"
import { CONFIG_STORAGE_KEY } from "@/utils/constants/config"
import { getPictureActions } from "@/utils/content-runtime/pictures"
import { isFeatureOn } from "@/utils/features"
import {
  isEditable,
  isHTMLElement,
  isShallowInlineHTMLElement,
  isTextNode,
  isTranslatedWrapperNode,
} from "@/utils/host/dom/filter"
import { findNearestAncestorBlockNodeAt } from "@/utils/host/dom/find"
import { isPagePanelOpen } from "@/utils/page-panels"
import { watchTaps } from "./touch-taps"

const EDITORS = '[contenteditable]:not([contenteditable="false"])'
/** Reaches from the middle of a gap between two paragraphs, or from the page's margin. */
const PARAGRAPH_REACH_PX = 32

export interface TappedParagraph {
  block: Element
  /** Where the block has other blocks in it too: the piece of its own text that is meant. */
  text?: Node
}

interface NearParagraph extends TappedParagraph {
  distance: number
}

interface Place {
  box: DOMRect
  text?: Node
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), max)
}

function getDistance({ x, y }: Point, box: DOMRect): number {
  return Math.hypot(x - clamp(x, box.left, box.right), y - clamp(y, box.top, box.bottom))
}

/** Not in a menu that is closed beside the screen, or over the page where it isn't seen. */
function isShownNear({ x, y }: Point, box: DOMRect, block: Element): boolean {
  const root = block.getRootNode() as Document | ShadowRoot
  const hit = root.elementFromPoint(
    clamp(x, box.left + 1, box.right - 1),
    clamp(y, box.top + 1, box.bottom - 1),
  )
  return block.contains(hit)
}

/** Whether a translation of it could land in what the reader writes, and go out with that. */
function isPartOfEditor(block: Element): boolean {
  return (
    (isHTMLElement(block) && isEditable(block)) ||
    block.closest(EDITORS) !== null ||
    block.querySelector(EDITORS) !== null
  )
}

/**
 * A block's own text, also what its inline elements have, and the blocks in it. Not those without a
 * letter, as the keys of a number pad: nothing there is translated.
 */
function readBlock(element: Element, config: Config, own: Node[] = [], blocks: Element[] = []) {
  for (const child of element.childNodes) {
    if (!/\p{L}/u.test(child.textContent ?? "")) continue
    if (isTextNode(child) || isTranslatedWrapperNode(child)) own.push(child)
    else if (!isHTMLElement(child)) continue
    else if (isShallowInlineHTMLElement(child, undefined, config)) {
      readBlock(child, config, own, blocks)
    } else blocks.push(child)
  }
  return { own, blocks }
}

/** The lines of a piece of text, each as wide as its block. */
function getLines(text: Node, { x, width }: DOMRect): Place[] {
  const range = document.createRange()
  range.selectNodeContents(text)
  return [...range.getClientRects()].map((line) => ({
    box: new DOMRect(x, line.y, width, line.height),
    text,
  }))
}

function findParagraphNear(
  block: Element,
  point: Point,
  config: Config,
  reach = PARAGRAPH_REACH_PX,
): NearParagraph | null {
  const { own, blocks } = readBlock(block, config)
  const box = block.getBoundingClientRect()
  const lines: Place[] = blocks.length > 0 ? own.flatMap((text) => getLines(text, box)) : [{ box }]
  const places = own.length > 0 && !isPartOfEditor(block) ? lines : []
  let nearest: NearParagraph | null = null
  for (const place of places) {
    const distance = getDistance(point, place.box)
    if (distance < (nearest?.distance ?? reach) && isShownNear(point, place.box, block)) {
      nearest = { block, text: place.text, distance }
    }
  }
  for (const inner of blocks) {
    const limit: number = nearest?.distance ?? reach
    if (
      getDistance(point, inner.getBoundingClientRect()) < limit ||
      // It has no box of its own.
      getComputedStyle(inner).display === "contents"
    ) {
      nearest = findParagraphNear(inner, point, config, limit) ?? nearest
    }
  }
  return nearest
}

/**
 * The paragraph a finger is on, or the nearest to it. A finger between two paragraphs, or in the
 * margin, is on what holds them, which can be the whole article.
 */
function findParagraphAt(point: Point, config: Config): NearParagraph | null {
  const block = findNearestAncestorBlockNodeAt(point, config)
  if (!block) return null
  const { own, blocks } = readBlock(block, config)
  if (blocks.length > 0) return findParagraphNear(block, point, config)
  return own.length > 0 && !isPartOfEditor(block) ? { block, distance: 0 } : null
}

function findTappedParagraph(points: readonly Point[], config: Config): TappedParagraph | null {
  const found = points.flatMap((point) => findParagraphAt(point, config) ?? [])
  const nearest = Math.min(...found.map(({ distance }) => distance))
  const [first, ...rest] = found.filter(({ distance }) => distance === nearest)
  if (!first) return null
  return rest.reduce(
    (innermost, next) => (innermost.block.contains(next.block) ? next : innermost),
    first,
  )
}

interface TappedPicture {
  image: HTMLImageElement
  point: Point
}

/**
 * The picture a tap is on. With one finger on it and the other on text, the text is meant: a
 * picture that is worth translating has room for both, and a line under it has not.
 */
function findTappedPicture(points: readonly Point[], config: Config): TappedPicture | null {
  const pictures = getPictureActions()
  if (!pictures) return null
  const fingers = points.map((point) => ({
    point,
    image: pictures.tappedPictureAt(point, findNearestAncestorBlockNodeAt(point, config)),
  }))
  const isOnText = fingers.some(
    ({ point, image }) => !image && findParagraphAt(point, config)?.distance === 0,
  )
  if (isOnText) return null
  for (const { point, image } of fingers) if (image) return { point, image }
  return null
}

/** Two taps in a row are the whole page's where that is its gesture. */
async function isForPage({ isSecond, hasSecond }: TapOrder, config: Config): Promise<boolean> {
  return (
    config.pageTranslation.gestures.page === "twoFingerDoubleTap" && (isSecond || (await hasSecond))
  )
}

/**
 * Translates one paragraph, or takes its translation off, with a gesture on it, and opens the menu
 * of a picture: phones only.
 */
export function registerParagraphGestures({
  getConfig,
  onTrigger,
}: {
  getConfig: () => Promise<Config | null>
  onTrigger: (paragraph: TappedParagraph, config: Config) => void
}): () => void {
  const readGesture = (config: Config | null): ParagraphGesture =>
    config && isFeatureOn(config, "pageTranslation")
      ? config.pageTranslation.gestures.paragraph
      : "none"

  // Whether a second tap is ours has to be known as it ends, before the browser acts on it: too
  // early to read the config then. A page in the background can miss a change of it.
  let latest: Config | null = null
  const refresh = async () => {
    latest = await getConfig()
  }
  const refreshOnReturn = () => {
    if (document.visibilityState === "visible") void refresh()
  }
  void refresh()
  const unwatchConfig = storage.watch(`local:${CONFIG_STORAGE_KEY}`, () => void refresh())
  document.addEventListener("visibilitychange", refreshOnReturn)

  /** What a tap does, by where the fingers are now: the page may move under them later. */
  const findAction = (
    points: readonly Point[],
    config: Config,
  ): ((config: Config) => void) | null => {
    const picture = findTappedPicture(points, config)
    if (picture) return () => getPictureActions()?.openPictureMenu(picture.image, picture.point)
    const paragraph = findTappedParagraph(points, config)
    return paragraph && ((current) => onTrigger(paragraph, current))
  }
  const readConfigFor = async (gesture: ParagraphGesture) => {
    const config = await getConfig()
    return config && readGesture(config) === gesture ? config : null
  }
  const handleTwoFingerTap = async (fingers: readonly Point[], order: TapOrder) => {
    const config = await readConfigFor("twoFingerTap")
    const act = config && findAction(fingers, config)
    if (act && !(await isForPage(order, config))) act(config)
  }
  const handleDoubleTap = async (act: (config: Config) => void) => {
    const config = await readConfigFor("doubleTap")
    if (config) act(config)
  }

  const stopWatching = watchTaps({
    onTap: (fingers, order) => {
      if (fingers.length === 2) void handleTwoFingerTap(fingers, order)
    },
    // In annotation mode they are two words to mark.
    takesDoubleTap: () => readGesture(latest) === "doubleTap" && !isPagePanelOpen("annotationMode"),
    onDoubleTap: (point) => {
      const act = latest && findAction([point], latest)
      if (act) void handleDoubleTap(act)
      return act !== null
    },
  })

  return () => {
    unwatchConfig()
    document.removeEventListener("visibilitychange", refreshOnReturn)
    stopWatching()
  }
}
