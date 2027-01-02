import type { Config } from "@/types/config/config"
import type { ParagraphGesture } from "@/types/config/translate"
import type { Point } from "@/types/dom"
import { storage } from "#imports"
import { CONFIG_STORAGE_KEY } from "@/utils/constants/config"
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
 * The paragraph a tap is on, or the nearest to it. A finger between two paragraphs, or in the
 * margin, is on what holds them, which can be the whole article.
 */
function findTappedParagraph(points: readonly Point[], config: Config): TappedParagraph | null {
  const found = points.flatMap((point): NearParagraph | [] => {
    const block = findNearestAncestorBlockNodeAt(point, config)
    if (!block) return []
    const { own, blocks } = readBlock(block, config)
    if (blocks.length > 0) return findParagraphNear(block, point, config) ?? []
    return own.length > 0 && !isPartOfEditor(block) ? { block, distance: 0 } : []
  })
  const nearest = Math.min(...found.map(({ distance }) => distance))
  const [first, ...rest] = found.filter(({ distance }) => distance === nearest)
  if (!first) return null
  return rest.reduce(
    (innermost, next) => (innermost.block.contains(next.block) ? next : innermost),
    first,
  )
}

/** Translates one paragraph, or takes its translation off, with a gesture on it: phones only. */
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

  const trigger = async (
    gesture: ParagraphGesture,
    find: (config: Config) => TappedParagraph | null,
  ) => {
    const config = await getConfig()
    if (!config || readGesture(config) !== gesture) return
    const paragraph = find(config)
    if (paragraph) onTrigger(paragraph, config)
  }

  const stopWatching = watchTaps({
    onTap: (fingers) => {
      if (fingers.length === 2) {
        void trigger("twoFingerTap", (config) => findTappedParagraph(fingers, config))
      }
    },
    // In annotation mode they are two words to mark.
    takesDoubleTap: () => readGesture(latest) === "doubleTap" && !isPagePanelOpen("annotationMode"),
    onDoubleTap: (point) => {
      const paragraph = latest && findTappedParagraph([point], latest)
      if (paragraph) void trigger("doubleTap", () => paragraph)
      return paragraph !== null
    },
  })

  return () => {
    unwatchConfig()
    document.removeEventListener("visibilitychange", refreshOnReturn)
    stopWatching()
  }
}
