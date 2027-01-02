import type { VocabEvent, VocabLang, VocabLangVersion } from "@read-frog/api-contract"
import type {
  DifficultWordMark,
  DifficultWordsScannerHost,
  DifficultWordsScannerOptions,
} from "./scanner"
import type { DifficultWordAsk, DifficultWordsFailure } from "./types"
import { PAGE_TOOLS_OWN_CLICKS_ATTRIBUTE } from "@read-frog/definitions"
import { DOUBLE_TAP_DISTANCE_PX } from "@/utils/constants/gestures"
import { isPagePanelOpen } from "@/utils/page-panels"
import { DifficultWordsScanner } from "./scanner"
import { DIFFICULT_WORD_HOVER_ATTRIBUTE } from "./styles"
import { framePlacement, toTopViewport } from "./viewport"

// The marks in one document, and the pointer over them: a layer of the page's
// marking. The page's own document is one; each book section of the
// readfrog.app ebook reader, a frame of the page, is another. The session that
// runs the page's marking, in the top frame, shows one card, ✓, level picker
// and spot-check for all of its layers.
//
// A layer finds the paragraphs and paints the marks (the scanner), and tells
// which marked word the pointer rests on, for its ✓, and which one was
// clicked, for its card. The places it gives are in the top window's
// viewport, where the session shows them.

/** How long the pointer rests on a word before its ✓ shows, and stays after leaving. */
const CHECK_DELAY_MS = 300
/** How long a click waits for a second one, which selects the word instead. */
const OPEN_DELAY_MS = 300
/** Further than this between press and release, the click was a drag. */
const CLICK_SLOP_PX = 4
/** While a ✓ shows, how often a frame's place is looked at: a page turned moves it. */
const PLACEMENT_POLL_MS = 250
/**
 * Where a click goes to the page as it would without the marks: on a control, native or by its
 * role, and in what a page of readfrog.app says takes its clicks, as with a pen in hand.
 */
const PASS_THROUGH_SELECTOR = [
  `[${PAGE_TOOLS_OWN_CLICKS_ATTRIBUTE}]`,
  "a",
  "button",
  "input",
  "label",
  "summary",
  // An editor; a read-only view of one (contenteditable="false") is prose.
  '[contenteditable]:not([contenteditable="false"])',
  ...[
    "button",
    "link",
    "checkbox",
    "radio",
    "switch",
    "tab",
    "option",
    "menuitem",
    "menuitemcheckbox",
    "menuitemradio",
    "treeitem",
  ].map((role) => `[role=${role}]`),
].join(", ")

/** A marked word, as the session records it. */
export interface LayerMark {
  lang: VocabLang
  /** As on the page. */
  word: string
  /** The lemma it was marked under. */
  lemma: string
  /** The version of the reader's threshold that marked it. */
  v: number
}

/** A word the reader looked up: a marked one, or one in a judged paragraph, by its language. */
export type LookedUpWord = LayerMark | { lang: VocabLang; word: string }

/** The ✓ over a marked word the pointer rests on, at the top right of its last line. */
export interface LayerCheck<M extends LayerMark = LayerMark> {
  mark: M
  /** In the top window's viewport. */
  rect: { right: number; top: number }
}

/** A marked word clicked, with what its card needs. */
export interface OpenedMark<M extends LayerMark = LayerMark> {
  mark: M
  /** Below the word's last line, in the top window's viewport. */
  anchor: { x: number; y: number }
  /** Its paragraph, as the card's context. */
  paragraph: string
  /** Where it is, for a word in the document the session runs in. */
  range?: Range
}

/** What a layer tells the session, beyond the requests its scanner makes. */
export interface LayerListener<M extends LayerMark = LayerMark> {
  /** Languages whose paragraphs wait for the reader's level, as a request sent at `sentAt` found. */
  onNeedsLevel: (langs: VocabLang[], sentAt: number) => void
  onFailure: (failure: DifficultWordsFailure) => void
  onRecovered: () => void
  /** The words marked changed. */
  onMarksChange: () => void
  /** The whole document was read, and there is nothing in it to judge. */
  onEmpty: () => void
  /** The words picked to ask the reader about may have changed: `asks()` has them now, perhaps none. */
  onAsks: () => void
  /** The ✓ to show, or none. */
  onCheck: (check: LayerCheck<M> | null) => void
  onOpen: (opened: OpenedMark<M>) => void
}

/** A layer as the session drives it, in its own document or in a frame. */
export interface DifficultWordsLayer {
  start: () => void
  dispose: () => void
  /** The words marked, each once, by language and lemma (`lang\u0000lemma`). */
  markedLemmas: () => string[]
  /** The words the answers picked to ask the reader about. */
  asks: () => DifficultWordAsk[]
  hideLemma: (lang: VocabLang, lemma: string) => void
  /** Marks a word again; `events`, an undo, go with the paragraphs judged since it was hidden. */
  showLemma: (lang: VocabLang, lemma: string, events?: VocabEvent[]) => void
  refreshVisible: (events: VocabEvent[]) => void
  retryLevel: (lang: VocabLang) => void
  noteVersions: (versions: VocabLangVersion[]) => void
  noteLevel: (lang: VocabLang, v: number) => void
  /** The reader is not learning `lang`: nothing in it is marked until `retryLevel`. */
  noteNotLearning: (lang: VocabLang) => void
  resetAccount: () => void
  resume: () => void
  /** The reader opened the word or said they know it: seen. */
  noteSeen: (mark: LayerMark) => void
  checkPointerEnter: () => void
  checkPointerLeave: () => void
  /**
   * The session took the ✓ away, with no word back: it was pressed, or
   * another layer's ✓ showed. A word opened takes the layer's ✓ away itself.
   */
  dropCheck: () => void
}

export interface DocumentLayerHost
  extends DifficultWordsScannerHost, Pick<LayerListener<DifficultWordMark>, "onCheck" | "onOpen"> {}

/** The last line a range is on, in viewport px. */
export function lastLineRect(range: Range): DOMRect {
  const rects = range.getClientRects()
  return rects[rects.length - 1] ?? range.getBoundingClientRect()
}

/** The marks in the document this script runs in, and the pointer over them. */
export class DocumentLayer implements DifficultWordsLayer {
  readonly scanner: DifficultWordsScanner
  private pointer: { x: number; y: number } | null = null
  /** Where the frame was as the pointer was last seen: its place here holds while the frame stays. */
  private pointerPlacement = ""
  private frame = 0
  private hovered: DifficultWordMark | null = null
  /** The paragraph wearing the pointer cursor. */
  private hoveredBlock: Element | null = null
  /** The word whose ✓ shows. */
  private checked: DifficultWordMark | null = null
  private overCheck = false
  /** Where the frame was when the ✓ showed. */
  private placement = ""
  private showCheckTimer: ReturnType<typeof setTimeout> | null = null
  private hideCheckTimer: ReturnType<typeof setTimeout> | null = null
  private openTimer: ReturnType<typeof setTimeout> | null = null
  /** Where the click was that `openTimer` opens a card for. */
  private clicked = { x: 0, y: 0 }
  private placementTimer: ReturnType<typeof setInterval> | null = null
  private down: { x: number; y: number } | null = null
  private isMouse = false
  private disposed = false

  constructor(
    private readonly host: DocumentLayerHost,
    options?: DifficultWordsScannerOptions,
  ) {
    this.scanner = new DifficultWordsScanner(host, options)
  }

  start() {
    this.scanner.start()
    window.addEventListener("pointermove", this.onPointerMove, { capture: true, passive: true })
    window.addEventListener("pointerdown", this.onPointerDown, { capture: true, passive: true })
    window.addEventListener("touchstart", this.onTouchStart, { capture: true, passive: true })
    window.addEventListener("click", this.onClick, true)
    window.addEventListener("scroll", this.onScroll, { capture: true, passive: true })
    document.addEventListener("pointerout", this.onPointerOut, { passive: true })
  }

  dispose() {
    if (this.disposed) return
    this.disposed = true
    window.removeEventListener("pointermove", this.onPointerMove, true)
    window.removeEventListener("pointerdown", this.onPointerDown, true)
    window.removeEventListener("touchstart", this.onTouchStart, true)
    window.removeEventListener("click", this.onClick, true)
    window.removeEventListener("scroll", this.onScroll, true)
    document.removeEventListener("pointerout", this.onPointerOut)
    if (this.frame) cancelAnimationFrame(this.frame)
    for (const timer of [this.showCheckTimer, this.hideCheckTimer, this.openTimer]) {
      if (timer) clearTimeout(timer)
    }
    this.stopWatchingPlacement()
    this.hoveredBlock?.removeAttribute(DIFFICULT_WORD_HOVER_ATTRIBUTE)
    this.hoveredBlock = null
    this.scanner.dispose()
  }

  get count() {
    return this.scanner.count
  }

  markedLemmas() {
    return this.scanner.markedLemmas()
  }

  asks() {
    return this.scanner.asks()
  }

  hideLemma(lang: VocabLang, lemma: string) {
    this.scanner.hideLemma(lang, lemma)
  }

  showLemma(lang: VocabLang, lemma: string, events?: VocabEvent[]) {
    this.scanner.showLemma(lang, lemma, events)
  }

  refreshVisible(events: VocabEvent[]) {
    this.scanner.refreshVisible(events)
  }

  retryLevel(lang: VocabLang) {
    this.scanner.retryLevel(lang)
  }

  noteVersions(versions: VocabLangVersion[]) {
    this.scanner.noteVersions(versions)
  }

  noteLevel(lang: VocabLang, v: number) {
    this.scanner.noteLevel(lang, v)
  }

  noteNotLearning(lang: VocabLang) {
    this.scanner.noteNotLearning(lang)
    // A ✓ over a word no longer marked: the pointer may rest there for long.
    if (this.checked?.lang === lang) this.setChecked(null)
  }

  resetAccount() {
    this.scanner.resetAccount()
  }

  resume() {
    this.scanner.resume()
  }

  /** No requests until `resume()`: the page ran into `failure` elsewhere. */
  halt(failure: DifficultWordsFailure) {
    this.scanner.halt(failure)
  }

  noteSeen(mark: LayerMark) {
    this.scanner.noteSeen(mark)
  }

  /**
   * The reader looked up `word`, selected at `range`: the marked word it is,
   * counted seen, or the word in its judged paragraph's language; `null`
   * outside the paragraphs judged.
   */
  lookup(range: Range, word: string): LookedUpWord | null {
    const mark = this.scanner.markForSelection(range, word)
    if (mark) {
      this.scanner.noteSeen(mark)
      return mark
    }
    const lang = this.scanner.languageAt(range.startContainer)
    return lang ? { lang, word } : null
  }

  /** The marked word at a point of this document's viewport, if any. */
  markAt(x: number, y: number) {
    return this.scanner.markAt(x, y)
  }

  checkPointerEnter() {
    this.overCheck = true
    this.clearTimer("hideCheckTimer")
  }

  checkPointerLeave() {
    this.overCheck = false
    if (!this.hovered) this.hideCheckSoon()
  }

  dropCheck() {
    this.clearTimer("showCheckTimer")
    this.clearTimer("hideCheckTimer")
    this.setChecked(null, false)
  }

  /** `mark` as an opened word: where its card goes, and its paragraph. */
  opened(mark: DifficultWordMark): OpenedMark<DifficultWordMark> {
    const rect = lastLineRect(mark.range)
    return {
      mark,
      anchor: toTopViewport({ x: rect.left, y: rect.bottom + 4 }),
      paragraph: this.scanner.paragraphOf(mark),
      range: mark.range,
    }
  }

  // ---- the ✓

  /** Shows the ✓ of `mark`, or none; `notify`: the session did not take it away itself. */
  private setChecked(mark: DifficultWordMark | null, notify = true) {
    // A ✓ taken away under the pointer, as when it is pressed, hears no pointerleave.
    if (!mark) this.overCheck = false
    if (mark === this.checked && mark === null) return
    this.checked = mark
    if (!mark) {
      this.stopWatchingPlacement()
      if (notify) this.host.onCheck(null)
      return
    }
    const rect = lastLineRect(mark.range)
    this.watchPlacement()
    this.host.onCheck({ mark, rect: toTopViewportRect(rect) })
  }

  private showCheck(mark: DifficultWordMark) {
    this.showCheckTimer = null
    if (this.hovered !== mark) return
    // The frame moved since the pointer was seen, as when a page of the book
    // turns: the word is no longer under the pointer, which heard nothing of it.
    if (framePlacement() !== this.pointerPlacement) {
      this.onScroll()
      return
    }
    // An answer may have painted the word again meanwhile.
    const current = this.scanner.currentMark(mark)
    if (!current) return
    if (current !== mark) this.setHovered(current)
    this.setChecked(current)
  }

  private hideCheckSoon() {
    this.clearTimer("hideCheckTimer")
    this.hideCheckTimer = setTimeout(() => {
      this.hideCheckTimer = null
      this.setChecked(null)
    }, CHECK_DELAY_MS)
  }

  /**
   * A frame moves with no scroll in its own document when the page around it
   * scrolls, or the reader turns a page of the book: the ✓ goes, as on a scroll.
   */
  private watchPlacement() {
    this.placement = framePlacement()
    // A window with no frame around it scrolls whenever its words move.
    if (this.placementTimer || this.placement === "") return
    this.placementTimer = setInterval(() => {
      if (framePlacement() !== this.placement) this.onScroll()
    }, PLACEMENT_POLL_MS)
  }

  private stopWatchingPlacement() {
    if (this.placementTimer) clearInterval(this.placementTimer)
    this.placementTimer = null
  }

  // ---- the pointer

  private onPointerMove = (event: PointerEvent) => {
    if (event.pointerType === "touch") return
    this.pointer = { x: event.clientX, y: event.clientY }
    this.pointerPlacement = framePlacement()
    if (!this.frame) this.frame = requestAnimationFrame(this.updateHover)
  }

  // Out of the document, as onto the ✓ over a frame's word, which is the top
  // window's: no mark is under the pointer any more.
  private onPointerOut = (event: PointerEvent) => {
    if (event.relatedTarget !== null || event.pointerType === "touch") return
    this.pointer = null
    if (!this.frame) this.frame = requestAnimationFrame(this.updateHover)
  }

  private updateHover = () => {
    this.frame = 0
    const pointer = this.pointer
    const mark = pointer ? this.scanner.markAt(pointer.x, pointer.y) : null
    if (mark === this.hovered) return
    this.setHovered(mark)
    if (mark) {
      this.clearTimer("hideCheckTimer")
      this.clearTimer("showCheckTimer")
      if (this.checked !== mark) {
        this.showCheckTimer = setTimeout(() => this.showCheck(mark), CHECK_DELAY_MS)
      }
    } else {
      this.clearTimer("showCheckTimer")
      if (this.checked && !this.overCheck) this.hideCheckSoon()
    }
  }

  private setHovered(mark: DifficultWordMark | null) {
    this.hovered = mark
    this.scanner.setHover(mark)
    const block = mark?.block ?? null
    if (block === this.hoveredBlock) return
    this.hoveredBlock?.removeAttribute(DIFFICULT_WORD_HOVER_ATTRIBUTE)
    block?.setAttribute(DIFFICULT_WORD_HOVER_ATTRIBUTE, "")
    this.hoveredBlock = block
  }

  // The words moved under the pointer: what it is over is found again on its next move.
  private onScroll = () => {
    if (this.hovered) this.setHovered(null)
    this.clearTimer("showCheckTimer")
    if (this.checked) this.setChecked(null)
  }

  private onPointerDown = (event: PointerEvent) => {
    const { clientX: x, clientY: y, button, pointerType } = event
    this.isMouse = pointerType === "mouse"
    if (pointerType === "touch") this.pressWithFinger(event)
    else this.down = button === 0 ? { x, y } : null
  }

  // Edge for Android can send a finger's touch events alone: see fingers-down.ts.
  private onTouchStart = ({ changedTouches: [touch] }: TouchEvent) => {
    if (!touch) return
    this.isMouse = false
    this.pressWithFinger(touch)
  }

  private pressWithFinger({ clientX: x, clientY: y }: Pick<Touch, "clientX" | "clientY">) {
    // The second tap of a double tap. No click comes of it where it translates the paragraph. A
    // finger further off, as to scroll on, leaves the word its card.
    if (Math.hypot(x - this.clicked.x, y - this.clicked.y) < DOUBLE_TAP_DISTANCE_PX) {
      this.clearTimer("openTimer")
    }
    this.down = { x, y }
  }

  // A click on a marked word opens its card, once it is clear it was one
  // click: a second one selects the word, as it would without the marks.
  // The press itself always reaches the page, so selecting still works.
  private onClick = (event: MouseEvent) => {
    if (event.button !== 0) return
    // A finger selects nothing in annotation mode: two quick taps are two words to annotate. A
    // mouse does, and what its double click selects is annotated.
    const isOnlyClick = isPagePanelOpen("annotationMode") && !this.isMouse
    if (event.detail >= 2 && !isOnlyClick) {
      this.clearTimer("openTimer")
      return
    }
    const down = this.down
    this.down = null
    if (event.detail === 0 || !down) return
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return
    if (Math.hypot(event.clientX - down.x, event.clientY - down.y) > CLICK_SLOP_PX) return
    if (window.getSelection()?.isCollapsed === false) return
    const passesThrough = event
      .composedPath()
      .some(
        (node) =>
          (node as Node).nodeType === Node.ELEMENT_NODE &&
          (node as Element).matches(PASS_THROUGH_SELECTOR),
      )
    if (passesThrough) return
    const mark = this.scanner.markAt(event.clientX, event.clientY)
    if (!mark) return

    event.preventDefault()
    event.stopImmediatePropagation()
    this.clearTimer("openTimer")
    if (isOnlyClick) {
      this.open(mark)
      return
    }
    this.clicked = { x: event.clientX, y: event.clientY }
    this.openTimer = setTimeout(() => {
      this.openTimer = null
      // An answer may have painted the word again meanwhile.
      const current = this.disposed ? null : this.scanner.currentMark(mark)
      if (current) this.open(current)
    }, OPEN_DELAY_MS)
  }

  private open(mark: DifficultWordMark) {
    this.clearTimer("showCheckTimer")
    if (this.checked) this.setChecked(null)
    this.host.onOpen(this.opened(mark))
  }

  private clearTimer(name: "showCheckTimer" | "hideCheckTimer" | "openTimer") {
    const timer = this[name]
    if (timer) clearTimeout(timer)
    this[name] = null
  }
}

function toTopViewportRect(rect: DOMRect): { right: number; top: number } {
  const { x: right, y: top } = toTopViewport({ x: rect.right, y: rect.top })
  return { right, top }
}
