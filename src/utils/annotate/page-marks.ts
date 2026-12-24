import type { PageMark, PageMarkMeaning } from "@read-frog/definitions"
import type { AnnotationController } from "./controller"
import type { MarkedText } from "./page-highlights"
import type { PageHighlight } from "@/utils/chat/types"
import { MAX_ANNOTATION_TEXT_LENGTH } from "@/utils/constants/selection"
import { readMarkedText } from "./page-highlights"
import { findAnnotationBlock, rangeToOffsets } from "./text-offsets"

interface Entry {
  mark: PageMark
  /** The annotation that draws it, while one does. */
  recordId: string | null
  /** The reader took its highlight away. It stays away until the page lets go of the mark. */
  takenAway: boolean
  /** Undefined until it was looked up, null where that found none. */
  meaning: string | null | undefined
  isOnItsWay: boolean
}

/** A meaning, or null where none came. */
export type LookedUpMeaning = Omit<PageMarkMeaning, "id">

export interface PageMarksOptions {
  /** Looks up what marked text means. `isWanted` is false once its mark is gone. */
  loadMeaning: (marked: MarkedText, isWanted: () => boolean) => Promise<LookedUpMeaning>
  /** What a mark means is known now, or that it can't be had. */
  onMeaning: (id: string, meaning: LookedUpMeaning) => void
  /** The reader took the mark's highlight away with its button. */
  onTakenAway: (id: string) => void
}

/** A mark's text as it is on the page now. */
interface Place {
  range: Range
  block: Element
  start: number
  end: number
  marked: MarkedText
}

const WORD_CHARACTER = /[\p{L}\p{N}]/u

function find(selector: string): Element | null {
  try {
    return document.querySelector(selector)
  } catch {
    // Not a selector: the mark has no text, and the others go on.
    return null
  }
}

/** Null where the text is not on the page, as while a translation shows in its place. */
function findPlace(mark: PageMark): Place | null {
  const first = find(mark.start)
  const last = mark.start === mark.end ? first : find(mark.end)
  const firstBlock = first && findAnnotationBlock(first)
  if (!last || !firstBlock) return null
  const range = document.createRange()
  range.selectNodeContents(first)
  range.setEnd(last, last.childNodes.length)
  // Over more than one paragraph, no block holds it all. An element does: the range starts and
  // ends in one.
  const block = firstBlock.contains(last) ? firstBlock : (range.commonAncestorContainer as Element)
  const offsets = rangeToOffsets(block, range)
  if (!offsets) return null
  const marked = readMarkedText(block, offsets.start, offsets.end)
  return marked.text.trim() === "" ? null : { range, block, ...offsets, marked }
}

function isSameMark(a: PageMark, b: PageMark): boolean {
  return a.start === b.start && a.end === b.end && !a.highlight === !b.highlight
}

/**
 * The marks a page of readfrog.app handed over (`pageMarks` in
 * @read-frog/definitions): draws those it wants as highlights among the
 * reader's own annotations, looks up what they mean, and has the text of them
 * all for Chat.
 *
 * Two meanings cannot share one gap between the lines, and the reader's own
 * annotation wins: over one, a mark is not drawn, and it is once the reader's
 * is gone, as the page has stopped drawing it. The page lists the meanings
 * itself, so they are looked up whether the mark is drawn or not.
 */
export class PageMarks {
  private entries: Entry[] = []
  private updateQueued = false
  /** Watches for the text of a mark that is not on the page, to draw it then. */
  private readonly arrivals = new MutationObserver(() => this.update())
  private readonly unsubscribe: Array<() => void>

  constructor(
    private readonly controller: AnnotationController,
    private readonly options: PageMarksOptions,
  ) {
    this.unsubscribe = [
      controller.registry.subscribe(() => this.onAnnotationsChange()),
      controller.onReaderRemoval((recordId) => this.onReaderRemoval(recordId)),
    ]
  }

  /** The page's marks, all of them: what is as it was stays untouched. */
  set(marks: readonly PageMark[]) {
    const before = new Map(this.entries.map((entry) => [entry.mark.id, entry]))
    this.entries = marks.map((mark) => {
      const entry = before.get(mark.id)
      if (entry && isSameMark(entry.mark, mark)) {
        before.delete(mark.id)
        return entry
      }
      return { mark, recordId: null, takenAway: false, meaning: undefined, isOnItsWay: false }
    })
    // Before the new ones are drawn: one may stand where one of these did.
    for (const { recordId } of before.values()) {
      if (recordId) this.controller.remove(recordId)
    }
    this.update()
  }

  /** Looks up again what no meaning came for. */
  retryMeanings() {
    for (const entry of this.entries) {
      if (entry.meaning !== null) continue
      entry.meaning = undefined
      if (entry.recordId) this.controller.setGloss(entry.recordId, null)
    }
    this.update()
  }

  dispose() {
    for (const unsubscribe of this.unsubscribe) unsubscribe()
    this.arrivals.disconnect()
    this.entries = []
  }

  /**
   * The marks for Chat, drawn or not, without those whose text the reader
   * annotated too. A mark over a sentence or more comes without the sentence
   * around it, which would say it all again.
   */
  highlights(): PageHighlight[] {
    const byPlace = new Map<string, PageHighlight>()
    for (const { mark, meaning, takenAway } of this.entries) {
      const highlight = takenAway ? null : this.highlightOf(mark, meaning)
      if (!highlight) continue
      const place = `${mark.start} ${mark.end}`
      const other = byPlace.get(place)
      if (!other) byPlace.set(place, highlight)
      else if (highlight.shown && !other.shown) other.shown = highlight.shown
    }
    return [...byPlace.values()]
  }

  private highlightOf(mark: PageMark, meaning: string | null | undefined): PageHighlight | null {
    const place = findPlace(mark)
    if (!place) return null
    const isReadersOwn = this.controller.registry
      .recordsIn(place.block)
      .some(
        (record) =>
          record.sourceId === "manual" && record.start === place.start && record.end === place.end,
      )
    if (isReadersOwn) return null

    const { before, after } = place.marked.sentence
    const text = place.marked.text.replace(/\s+/gu, " ").trim()
    const isPassage =
      text.length > MAX_ANNOTATION_TEXT_LENGTH || !WORD_CHARACTER.test(before + after)
    return {
      id: `page:${mark.id}`,
      text,
      ...(meaning && { shown: meaning }),
      sentence: isPassage ? "" : `${before}${text}${after}`,
    }
  }

  /** Draws and looks up what is not yet, as far as the text is there. */
  private update() {
    let isTextMissing = false
    for (const entry of this.entries) {
      const isToDraw = this.isToDraw(entry)
      const isToLookUp =
        entry.mark.highlight === true && entry.meaning === undefined && !entry.isOnItsWay
      if (!isToDraw && !isToLookUp) continue
      const place = findPlace(entry.mark)
      if (!place) {
        isTextMissing = true
        continue
      }
      if (isToDraw) {
        const gloss = entry.meaning === null ? "" : (entry.meaning ?? null)
        entry.recordId = this.controller.annotateForPage(place.range, gloss)?.id ?? null
      }
      if (isToLookUp) void this.lookUp(entry, place.marked)
    }
    // It comes back when a translation shown in its place is taken off, and the page, which
    // knows of neither, sends nothing then.
    if (isTextMissing) this.arrivals.observe(document.body, { childList: true, subtree: true })
    else this.arrivals.disconnect()
  }

  private isToDraw({ mark, recordId, takenAway }: Entry): boolean {
    return mark.highlight === true && recordId === null && !takenAway
  }

  private async lookUp(entry: Entry, marked: MarkedText) {
    const isWanted = () => this.entries.includes(entry)
    entry.isOnItsWay = true
    const lookedUp = await this.options.loadMeaning(marked, isWanted)
    entry.isOnItsWay = false
    if (!isWanted()) return
    entry.meaning = lookedUp.meaning
    // With none, the line alone goes on showing what the reader marked.
    if (entry.recordId) this.controller.setGloss(entry.recordId, lookedUp.meaning ?? "")
    this.options.onMeaning(entry.mark.id, lookedUp)
  }

  private onReaderRemoval(recordId: string) {
    const entry = this.entries.find((each) => each.recordId === recordId)
    if (!entry) return
    entry.takenAway = true
    this.options.onTakenAway(entry.mark.id)
  }

  /**
   * An annotation of a mark can go without the page or the reader's button:
   * the reader annotated text over it, or the page rendered its text again.
   * Drawn again where that leaves room. Not at once: the registry tells of a
   * change before the rest of the annotation is gone.
   */
  private onAnnotationsChange() {
    for (const entry of this.entries) {
      if (entry.recordId && !this.controller.registry.get(entry.recordId)) entry.recordId = null
    }
    if (this.updateQueued || !this.entries.some((entry) => this.isToDraw(entry))) return
    this.updateQueued = true
    queueMicrotask(() => {
      this.updateQueued = false
      this.update()
    })
  }
}
