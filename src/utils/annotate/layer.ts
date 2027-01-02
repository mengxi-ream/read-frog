import type { AnnotationRecord } from "./types"
import { NOTRANSLATE_CLASS, OVERLAY_HOST_ATTRIBUTE } from "@/utils/constants/dom-labels"
import { ANNOTATION_LAYER_Z_INDEX } from "@/utils/constants/selection-overlay-layers"
import { findOverlayHost } from "@/utils/dom/overlay-host"
import { isUnderFinger } from "@/utils/dom/under-finger"
import { isPhoneOrTabletBrowser } from "@/utils/side-panel"
import {
  ANNOTATION_HOST_ATTRIBUTE,
  FINGER_BUTTON_END_PX,
  GLOSS_GAP_PX,
  HIT_PROBE_PX,
  LAYER_CSS,
  SCALE_PROBE_PX,
  UNDERLINE_OFFSET_PX,
} from "./styles"

// The glosses, drawn in a shadow root of their own on top of the page (under
// the extension's own overlays) and placed from the ranges' client rects.
// Nothing is inserted into the page's own text, so a page that re-renders its
// paragraphs cannot throw them out.
//
// Positions are taken relative to the layer's host, measured at every
// relayout, so where its containing block puts it does not matter; it
// scrolls with the document. They are written in the layer's own px: a
// `zoom` or a `transform: scale()` on <html> magnifies the layer with the
// page, so the offsets measured on screen are divided by it, and the glosses
// grow with the text they sit under.
//
// Any scroll still relays out — sticky and fixed text does not move with the
// host, and text can scroll under a fixed header — as do resizes and reflows
// anywhere on the page, and every relayout reads all rects first and writes
// all transforms after — interleaving the two is a layout thrash per
// annotation.

export interface LineRect {
  left: number
  right: number
  top: number
  bottom: number
}

interface LayerEntry {
  record: AnnotationRecord
  range: Range
  group: HTMLElement
  lines: HTMLElement[]
  gloss: HTMLElement | null
  text: HTMLElement | null
  remove: HTMLElement
  hoverTimer: ReturnType<typeof setTimeout> | null
  /** The text's line rects at the last relayout, in viewport px: its hover area. */
  hitLines: LineRect[]
  /** Whether the pointer is over the text itself (not the gloss or the button). */
  textHover: boolean
}

interface Point {
  x: number
  y: number
}

interface Frame {
  entry: LayerEntry
  lines: LineRect[]
  anchor: LineRect | null
  natural: number
  blockRect: DOMRect
  center: number
  y: number
  width: number
}

export interface AnnotationLayerOptions {
  /** Draw the underline here, under each line, where `::highlight()` cannot. */
  underlineInLayer: boolean
  removeLabel: string
  onRemove: (id: string) => void
}

const LINE_MERGE_RATIO = 0.5
/** How long the remove button stays after the pointer leaves the gloss: the gap to the button is a few pixels. */
const HOVER_GRACE_MS = 150
const REMOVE_GLYPH =
  '<svg viewBox="0 0 10 10" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" aria-hidden="true"><path d="M2.5 2.5l5 5M7.5 2.5l-5 5"/></svg>'

/**
 * Whether a text colour is light, meaning the page behind it is dark: the
 * remove button then takes the dark theme's greys. Reads `rgb()`/`rgba()`
 * as getComputedStyle gives them; anything else counts as dark text.
 */
export function toneForColor(color: string): "light" | "dark" {
  const match = /^rgba?\(\s*([\d.]+)[\s,]+([\d.]+)[\s,]+([\d.]+)/.exec(color)
  if (!match) return "light"
  const channel = (value: string) => {
    const c = Number(value) / 255
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
  }
  const luminance =
    0.2126 * channel(match[1]!) + 0.7152 * channel(match[2]!) + 0.0722 * channel(match[3]!)
  return luminance > 0.4 ? "dark" : "light"
}
function isPointIn(element: HTMLElement, { x, y }: Point): boolean {
  const box = element.getBoundingClientRect()
  return x >= box.left && x <= box.right && y >= box.top && y <= box.bottom
}

function isOnText({ hitLines }: LayerEntry, { x, y }: Point): boolean {
  return hitLines.some(
    (line) =>
      x >= line.left && x <= line.right && y >= line.top && y <= line.bottom + UNDERLINE_OFFSET_PX,
  )
}

function isRemoveOut({ group }: LayerEntry): boolean {
  return group.classList.contains("hover")
}

const NEIGHBOUR_GAP_PX = 6
const SAME_LINE_TOLERANCE_PX = 2

/** A range's client rects, one per line: the fragments on a line are merged. */
export function mergeLineRects(rects: ArrayLike<DOMRect>): LineRect[] {
  const lines: LineRect[] = []
  for (let index = 0; index < rects.length; index += 1) {
    const rect = rects[index]!
    if (rect.width <= 0 || rect.height <= 0) continue
    const line = lines.find((candidate) => {
      const overlap = Math.min(candidate.bottom, rect.bottom) - Math.max(candidate.top, rect.top)
      return overlap > LINE_MERGE_RATIO * Math.min(candidate.bottom - candidate.top, rect.height)
    })
    if (line) {
      line.left = Math.min(line.left, rect.left)
      line.right = Math.max(line.right, rect.right)
      line.top = Math.min(line.top, rect.top)
      line.bottom = Math.max(line.bottom, rect.bottom)
    } else {
      lines.push({ left: rect.left, right: rect.right, top: rect.top, bottom: rect.bottom })
    }
  }
  return lines
}

/**
 * Whether the page shows the text at a viewport point: not scrolled out of a
 * container that clips it, not under something the page paints over it (a
 * fixed header, a modal). The layer is above the page, so it hides what the
 * page hides. It looks through the extension's own overlays (the selection
 * popover, the toolbar) where they are drawn over the layer: they cover the
 * glosses by themselves then, and nothing relays out when a popover moves,
 * so a gloss hidden for one would stay hidden after it left. Where the layer
 * is drawn over an overlay instead, the overlay hides the text as the page's
 * own content does: no gloss is drawn over the popover's text.
 * A point off the viewport cannot be tested and counts as shown.
 */
export function isTextShownAt(
  block: Element,
  host: Element,
  x: number,
  y: number,
  isDrawnOverLayer: (overlay: Element) => boolean,
): boolean {
  const root = block.getRootNode() as Document | ShadowRoot
  const hit = root
    .elementsFromPoint(x, y)
    .find(
      (element) =>
        element !== host &&
        !(element.hasAttribute(OVERLAY_HOST_ATTRIBUTE) && isDrawnOverLayer(element)),
    )
  return hit === undefined || block.contains(hit) || hit.contains(block)
}

/**
 * The part of the window's plane the boxes that scroll or cut off their content leave of `block`:
 * without end where there are none. Text out of it is not shown, though it is off the window too,
 * and a gloss drawn there would make the page itself longer than it is.
 */
export function getClipBox(block: Element): LineRect {
  const box = { left: -Infinity, right: Infinity, top: -Infinity, bottom: Infinity }
  const { body, documentElement } = block.ownerDocument
  let element: Element | null = block
  // What <body> and <html> cut off is what the window shows: the page scrolls to it.
  while (element && element !== body && element !== documentElement) {
    const { overflowX, overflowY } = getComputedStyle(element)
    if (overflowX !== "visible" || overflowY !== "visible") {
      const rect = element.getBoundingClientRect()
      if (overflowX !== "visible") {
        box.left = Math.max(box.left, rect.left)
        box.right = Math.min(box.right, rect.right)
      }
      if (overflowY !== "visible") {
        box.top = Math.max(box.top, rect.top)
        box.bottom = Math.min(box.bottom, rect.bottom)
      }
    }
    // Out of a shadow root by its host.
    element = element.parentElement ?? (element.getRootNode() as Partial<ShadowRoot>).host ?? null
  }
  return box
}

/**
 * How wide each gloss on a line may be: neighbours share the distance between
 * their centres, less a gap, and a gloss is never narrower than its word. The
 * floor is what keeps the box still when the meaning arrives: the skeleton is
 * the word's width, and a meaning that fits inside it changes nothing. A
 * gloss cut short fades out at its end (see `.clip`).
 */
export function allocateGlossWidths(
  glosses: Array<{ center: number; y: number; natural: number; wordWidth: number }>,
): number[] {
  type Indexed = (typeof glosses)[number] & { index: number }
  const lines: Indexed[][] = []
  glosses.forEach((gloss, index) => {
    const line = lines.find(
      (candidate) => Math.abs(candidate[0]!.y - gloss.y) <= SAME_LINE_TOLERANCE_PX,
    )
    if (line) {
      line.push({ ...gloss, index })
    } else {
      lines.push([{ ...gloss, index }])
    }
  })
  const widths = new Array<number>(glosses.length).fill(0)
  for (const line of lines) {
    line.sort((a, b) => a.center - b.center)
    line.forEach((gloss, position) => {
      let available = Number.POSITIVE_INFINITY
      const previous = line[position - 1]
      const next = line[position + 1]
      if (previous)
        available = Math.min(available, gloss.center - previous.center - NEIGHBOUR_GAP_PX)
      if (next) available = Math.min(available, next.center - gloss.center - NEIGHBOUR_GAP_PX)
      widths[gloss.index] =
        gloss.natural < gloss.wordWidth
          ? gloss.wordWidth
          : Math.min(gloss.natural, Math.max(available, gloss.wordWidth))
    })
  }
  return widths
}

export class AnnotationLayer {
  private host: HTMLElement | null = null
  private container: HTMLElement | null = null
  private probe: HTMLElement | null = null
  private hitProbe: HTMLElement | null = null
  private readonly entries = new Map<string, LayerEntry>()
  private frame: number | null = null
  private listeners: AbortController | null = null
  /** Whose button the last finger came down on, if that was out then. Undefined after a mouse. */
  private pressedOf: LayerEntry | null | undefined
  /** What that finger was on as it lifted. */
  private liftedFrom: LayerEntry[] = []

  constructor(private readonly options: AnnotationLayerOptions) {}

  get size() {
    return this.entries.size
  }

  has(id: string) {
    return this.entries.has(id)
  }

  /** Shows a record, or updates the one shown; `range` is required the first time. */
  set(record: AnnotationRecord, range?: Range) {
    const container = this.ensureMounted()
    let entry = this.entries.get(record.id)
    let swap = false
    if (!entry) {
      if (!range) return
      entry = this.createEntry(record, range)
      container.append(entry.group)
      this.entries.set(record.id, entry)
    } else {
      swap = entry.record.status === "loading" && record.status !== "loading"
      entry.record = record
      if (range) entry.range = range
    }
    this.applyState(entry, swap)
    this.scheduleRelayout()
  }

  delete(id: string) {
    const entry = this.entries.get(id)
    if (!entry) return
    if (entry.hoverTimer !== null) clearTimeout(entry.hoverTimer)
    entry.group.remove()
    this.entries.delete(id)
    if (this.entries.size === 0) {
      this.unmount()
    } else {
      this.scheduleRelayout()
    }
  }

  scheduleRelayout() {
    if (this.frame !== null || !this.host) return
    this.frame = requestAnimationFrame(() => {
      this.frame = null
      this.relayout()
    })
  }

  relayout() {
    const host = this.host
    const container = this.container
    if (!host || !container || this.entries.size === 0) return
    const dialog = this.placeHost(host)

    // Read everything first.
    const hostRect = host.getBoundingClientRect()
    const probeRect = this.probe?.getBoundingClientRect()
    const scaleX = probeRect && probeRect.width > 0 ? probeRect.width / SCALE_PROBE_PX : 1
    const scaleY = probeRect && probeRect.height > 0 ? probeRect.height / SCALE_PROBE_PX : 1
    // From the viewport into the layer's own px.
    const toX = (viewportX: number) => (viewportX - hostRect.left) / scaleX
    const toY = (viewportY: number) => (viewportY - hostRect.top) / scaleY
    // Whether each overlay met is drawn over the layer: tested once a relayout.
    const overlayOrder = new Map<Element, boolean>()
    const isDrawnOverLayer = (overlay: Element, x: number, y: number) => {
      let drawnOver = overlayOrder.get(overlay)
      if (drawnOver === undefined) {
        drawnOver = this.isDrawnOverLayer(host, overlay, x, y, toX(x), toY(y))
        overlayOrder.set(overlay, drawnOver)
      }
      return drawnOver
    }
    const pageRight = document.documentElement.getBoundingClientRect().right
    const isForFinger = container.classList.contains("touch")
    const blockRects = new Map<Element, DOMRect>()
    const clipBoxes = new Map<Element, LineRect>()
    const isShownAt = (block: Element, x: number, y: number) => {
      if (x >= 0 && y >= 0 && x < window.innerWidth && y < window.innerHeight) {
        return isTextShownAt(block, host, x, y, (overlay) => isDrawnOverLayer(overlay, x, y))
      }
      const box = clipBoxes.get(block) ?? getClipBox(block)
      clipBoxes.set(block, box)
      return x >= box.left && x <= box.right && y >= box.top && y <= box.bottom
    }
    const frames: Frame[] = []
    for (const entry of this.entries.values()) {
      const { block } = entry.record
      // While the layer is in a modal dialog, text outside it is under the
      // dialog's backdrop, and its glosses would only widen the dialog.
      if (!block.isConnected || (dialog && !dialog.contains(block))) {
        frames.push({
          entry,
          lines: [],
          anchor: null,
          natural: 0,
          blockRect: hostRect,
          center: 0,
          y: 0,
          width: 0,
        })
        continue
      }
      let blockRect = blockRects.get(block)
      if (!blockRect) {
        blockRect = block.getBoundingClientRect()
        blockRects.set(block, blockRect)
      }
      let lines: LineRect[]
      try {
        lines = mergeLineRects(entry.range.getClientRects())
      } catch {
        lines = []
      }
      let anchor: LineRect | null = null
      for (const line of lines) {
        if (!anchor || line.right - line.left > anchor.right - anchor.left) anchor = line
      }
      if (anchor) {
        const x = (anchor.left + anchor.right) / 2
        const y = (anchor.top + anchor.bottom) / 2
        if (!isShownAt(block, x, y)) {
          lines = []
          anchor = null
        }
      }
      const natural = entry.text ? entry.text.getBoundingClientRect().width : 0
      frames.push({
        entry,
        lines,
        anchor,
        natural,
        blockRect,
        center: anchor ? (anchor.left + anchor.right) / 2 : 0,
        y: anchor ? anchor.bottom : 0,
        width: 0,
      })
    }

    // Glosses on one line share it.
    const byBlock = new Map<Element, Frame[]>()
    for (const frame of frames) {
      if (!frame.anchor || !frame.entry.gloss) continue
      const group = byBlock.get(frame.entry.record.block) ?? []
      group.push(frame)
      byBlock.set(frame.entry.record.block, group)
    }
    for (const group of byBlock.values()) {
      const widths = allocateGlossWidths(
        group.map((frame) => ({
          center: frame.center,
          y: frame.y,
          natural: frame.natural,
          wordWidth: frame.anchor!.right - frame.anchor!.left,
        })),
      )
      group.forEach((frame, index) => {
        frame.width = widths[index]!
      })
    }

    // Then write everything.
    for (const frame of frames) {
      const { entry, lines, anchor, blockRect } = frame
      entry.hitLines = lines
      while (entry.lines.length < lines.length) {
        const line = document.createElement("div")
        line.className = "u"
        entry.group.append(line)
        entry.lines.push(line)
      }
      while (entry.lines.length > lines.length) entry.lines.pop()!.remove()
      lines.forEach((line, index) => {
        const element = entry.lines[index]!
        element.style.width = `${(line.right - line.left) / scaleX}px`
        element.style.transform = `translate(${toX(line.left)}px, ${toY(line.bottom) + UNDERLINE_OFFSET_PX - 1}px)`
      })

      if (!anchor) {
        if (entry.gloss) entry.gloss.style.display = "none"
        entry.remove.style.display = "none"
        continue
      }

      const glossY = toY(anchor.bottom) + UNDERLINE_OFFSET_PX + GLOSS_GAP_PX + 1
      let removeX = toX(anchor.right) + 2
      let removeY = toY(anchor.bottom) + UNDERLINE_OFFSET_PX - 8
      if (entry.gloss) {
        // Widths stay in viewport px until written, as the text's natural
        // width and the word's were measured.
        const width = Math.max(0, frame.width)
        const left = Math.max(
          blockRect.left,
          Math.min(frame.center - width / 2, blockRect.right - width),
        )
        entry.gloss.style.display = ""
        entry.gloss.style.width = `${width / scaleX}px`
        entry.gloss.style.transform = `translate(${toX(left)}px, ${glossY}px)`
        entry.gloss.classList.toggle(
          "clip",
          entry.record.status !== "loading" && width + 0.5 < frame.natural,
        )
        // Beside the text itself, not the box: the box is at least the word's
        // width and the text sits centred in it, so a short meaning would
        // otherwise leave the button a long way off. A clipped text starts at
        // the box's left edge and fills it; the skeleton fills it too.
        const textWidth = entry.record.status === "loading" ? width : Math.min(frame.natural, width)
        const textLeft = left + Math.max(0, (width - textWidth) / 2)
        removeX = toX(textLeft + textWidth) + 2
        removeY = glossY - 0.5
      }
      // Laid out even while it is hidden, a finger's button would make the page wider.
      if (isForFinger) {
        const end = toX(Math.max(pageRight, anchor.right))
        removeX = Math.min(removeX, end - FINGER_BUTTON_END_PX)
      }
      entry.remove.style.display = ""
      entry.remove.style.transform = `translate(${removeX}px, ${removeY}px)`
    }
  }

  dispose() {
    if (this.frame !== null) cancelAnimationFrame(this.frame)
    this.frame = null
    for (const entry of this.entries.values()) entry.group.remove()
    this.entries.clear()
    this.unmount()
  }

  private createEntry(record: AnnotationRecord, range: Range): LayerEntry {
    const group = document.createElement("div")
    group.className = "a"
    group.dataset.rfId = record.id

    let gloss: HTMLElement | null = null
    let text: HTMLElement | null = null
    if (record.glossFits) {
      gloss = document.createElement("div")
      gloss.className = "g"
      text = document.createElement("span")
      text.className = "t"
      const skeleton = document.createElement("span")
      skeleton.className = "sk"
      gloss.append(text, skeleton)
      group.append(gloss)
    }

    const remove = document.createElement("button")
    remove.type = "button"
    remove.className = "x"
    remove.innerHTML = REMOVE_GLYPH
    remove.setAttribute("aria-label", this.options.removeLabel)
    remove.title = this.options.removeLabel
    // The page's own selection handling must not see the click.
    remove.addEventListener("pointerdown", (event) => event.stopPropagation())
    remove.addEventListener("mousedown", (event) => {
      event.preventDefault()
      event.stopPropagation()
    })
    remove.addEventListener("click", (event) => {
      event.preventDefault()
      event.stopPropagation()
      // Not for the tap that brought it out, whose click can come to it too. A key's has no detail.
      if (event.detail !== 0 && this.pressedOf !== undefined && this.pressedOf !== entry) return
      this.options.onRemove(record.id)
    })
    group.append(remove)

    const entry: LayerEntry = {
      record,
      range,
      group,
      lines: [],
      gloss,
      text,
      remove,
      hoverTimer: null,
      hitLines: [],
      textHover: false,
    }
    if (gloss) this.bindHover(entry, gloss)
    this.bindHover(entry, remove)
    return entry
  }

  // The button shows while the pointer is on any part of the annotation and
  // for a moment after it leaves: CSS :hover alone drops the instant the
  // pointer is in the gap between the gloss and the button.
  private bindHover(entry: LayerEntry, element: HTMLElement) {
    // A finger enters as it lands and leaves as it lifts: for one, the button follows taps, see `tap`.
    element.addEventListener("pointerenter", (event) => {
      if (event.pointerType !== "touch") this.showRemove(entry)
    })
    element.addEventListener("pointerleave", (event) => {
      if (event.pointerType !== "touch") this.hideRemoveSoon(entry)
    })
  }

  private showRemove(entry: LayerEntry) {
    if (entry.hoverTimer !== null) clearTimeout(entry.hoverTimer)
    entry.hoverTimer = null
    entry.group.classList.add("hover")
  }

  private hideRemoveSoon(entry: LayerEntry) {
    if (entry.hoverTimer !== null) clearTimeout(entry.hoverTimer)
    entry.hoverTimer = setTimeout(() => {
      entry.hoverTimer = null
      entry.group.classList.remove("hover")
    }, HOVER_GRACE_MS)
  }

  // The text itself is no hit target — the page keeps its clicks there, even
  // on a block too tight for a gloss, where the underline sits over the next
  // line — so hovering it is found from the pointer against its line rects.
  private hoverAt(event: PointerEvent) {
    if (event.pointerType === "touch") return
    const path = event.composedPath()
    for (const entry of this.entries.values()) {
      // On the gloss or the button, their own listeners have it.
      if (path.includes(entry.group)) continue
      const over = isOnText(entry, { x: event.clientX, y: event.clientY })
      if (over && !entry.textHover) {
        entry.textHover = true
        this.showRemove(entry)
      } else if (!over && entry.textHover) {
        entry.textHover = false
        this.hideRemoveSoon(entry)
      }
    }
  }

  private press({ changedTouches: [touch] }: TouchEvent) {
    if (!touch) return
    const point = { x: touch.clientX, y: touch.clientY }
    this.pressedOf =
      [...this.entries.values()].find(
        (entry) => isRemoveOut(entry) && isPointIn(entry.remove, point),
      ) ?? null
  }

  /**
   * By the finger's place, not the event's target: Firefox gives a tap to the nearest thing it
   * takes for a button.
   */
  private lift(event: TouchEvent) {
    const [touch] = event.changedTouches
    if (!touch) return
    const point = { x: touch.clientX, y: touch.clientY }
    const ours = findOverlayHost(event)
    const isCovered = ours !== undefined && isUnderFinger(ours, point.x, point.y)
    this.liftedFrom = [...this.entries.values()].filter(
      (entry) =>
        !isCovered &&
        ((isRemoveOut(entry) && isPointIn(entry.remove, point)) ||
          (entry.gloss !== null && isPointIn(entry.gloss, point)) ||
          isOnText(entry, point)),
    )
  }

  /**
   * A finger rests on nothing, so a tap on an annotation brings its button out, and it stays until
   * a tap somewhere else, as on our own toolbar or window over it.
   */
  private tap() {
    if (this.pressedOf === undefined) return
    for (const entry of this.entries.values()) {
      if (this.liftedFrom.includes(entry)) this.showRemove(entry)
      else if (isRemoveOut(entry)) this.hideRemoveSoon(entry)
    }
  }

  /**
   * Whether an overlay is drawn over the layer, tested at a viewport point
   * the overlay covers (`localX`, `localY` in the layer's own px). It usually
   * is: its z-index is above the layer's. But on a page whose <body> makes a
   * stacking context of its own (a transform, `isolation`, a z-index), the
   * overlays in <body> are drawn at <body>'s level, under the layer in
   * <html>. Painting order is not exposed, so a point of the layer is made
   * hit-testable there for the length of one hit test, and the two hosts'
   * order in the result is it.
   */
  private isDrawnOverLayer(
    host: HTMLElement,
    overlay: Element,
    x: number,
    y: number,
    localX: number,
    localY: number,
  ): boolean {
    const probe = this.hitProbe
    if (!probe) return true
    probe.style.transform = `translate(${localX - HIT_PROBE_PX / 2}px, ${localY - HIT_PROBE_PX / 2}px)`
    probe.classList.add("on")
    const stack = document.elementsFromPoint(x, y)
    probe.classList.remove("on")
    const layerAt = stack.indexOf(host)
    return layerAt === -1 || stack.indexOf(overlay) < layerAt
  }

  // A native modal dialog is in the top layer, above any z-index: while text
  // in one is annotated, the layer is drawn from inside that dialog.
  private placeHost(host: HTMLElement): HTMLDialogElement | null {
    let dialog: HTMLDialogElement | null = null
    for (const { record } of this.entries.values()) {
      const candidate = record.block.isConnected ? record.block.closest("dialog") : null
      if (candidate?.open && candidate.matches(":modal")) {
        dialog = candidate
        break
      }
    }
    const parent = dialog ?? document.documentElement
    if (host.parentNode !== parent) parent.append(host)
    return dialog
  }

  // `swap` is the moment the meaning replaces the skeleton: the box may grow
  // then, once, with a transition. The class goes again right after, so a
  // relayout for a scroll moves the box at once rather than easing after it.
  private applyState(entry: LayerEntry, swap = false) {
    const { record, group, gloss, text } = entry
    const color = getComputedStyle(record.block).color
    group.style.setProperty("--c", color)
    group.dataset.tone = toneForColor(color)
    if (gloss && text) {
      text.textContent = record.gloss ?? ""
      gloss.classList.toggle("loading", record.status === "loading")
      if (swap) {
        gloss.classList.add("swap")
        setTimeout(() => gloss.classList.remove("swap"), 300)
      }
    }
  }

  private ensureMounted(): HTMLElement {
    if (!this.host) {
      const host = document.createElement("div")
      host.className = NOTRANSLATE_CLASS
      host.setAttribute("translate", "no")
      host.setAttribute(ANNOTATION_HOST_ATTRIBUTE, "")
      host.style.cssText = `
        all: initial !important;
        position: absolute !important;
        top: 0 !important;
        left: 0 !important;
        width: 0 !important;
        height: 0 !important;
        overflow: visible !important;
        z-index: ${ANNOTATION_LAYER_Z_INDEX} !important;
        pointer-events: none !important;
      `
      // Open, unlike the translation preview's ring: the page cannot style
      // it either way, and an open root is what end-to-end tests can read.
      const root = host.attachShadow({ mode: "open" })
      const style = document.createElement("style")
      style.textContent = LAYER_CSS
      const probe = document.createElement("div")
      probe.className = "probe"
      const hitProbe = document.createElement("div")
      hitProbe.className = "hit"
      const container = document.createElement("div")
      container.className = this.options.underlineInLayer ? "layer fallback" : "layer"
      container.classList.toggle("touch", isPhoneOrTabletBrowser())
      root.append(style, probe, hitProbe, container)
      this.host = host
      this.container = container
      this.probe = probe
      this.hitProbe = hitProbe
    }
    if (!this.host.isConnected) document.documentElement.append(this.host)
    this.listen()
    return this.container!
  }

  private unmount() {
    this.listeners?.abort()
    this.listeners = null
    if (this.frame !== null) cancelAnimationFrame(this.frame)
    this.frame = null
    this.host?.remove()
  }

  private listen() {
    if (this.listeners) return
    const controller = new AbortController()
    const { signal } = controller
    const passive = { capture: true, passive: true, signal }
    const relayout = () => this.scheduleRelayout()
    window.addEventListener("resize", relayout, { signal })
    document.addEventListener("scroll", relayout, passive)
    document.addEventListener("pointermove", (event) => this.hoverAt(event), passive)
    document.addEventListener(
      "pointerdown",
      ({ pointerType }) => {
        if (pointerType !== "touch") this.pressedOf = undefined
      },
      passive,
    )
    // Not a finger's pointer events, which Edge for Android can leave out (see fingers-down.ts). A
    // scroll and a hold have a touchend too: only after a tap does a mouseup come.
    document.addEventListener("touchstart", (event) => this.press(event), passive)
    document.addEventListener("touchend", (event) => this.lift(event), passive)
    document.addEventListener("mouseup", () => this.tap(), passive)
    document.fonts?.ready.then(relayout, () => {})
    // Text moves when the page reflows above it without its own block
    // changing: page translation inserting translations, an image loading,
    // a section expanding. The document's size, or its nodes, change then.
    const reflows = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(relayout)
    reflows?.observe(document.documentElement)
    if (document.body) reflows?.observe(document.body)
    const insertions = new MutationObserver(relayout)
    if (document.body) insertions.observe(document.body, { childList: true, subtree: true })
    signal.addEventListener("abort", () => {
      reflows?.disconnect()
      insertions.disconnect()
    })
    this.listeners = controller
  }
}
