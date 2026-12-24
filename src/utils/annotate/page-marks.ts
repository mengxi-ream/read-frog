import type { PageMark } from "@read-frog/definitions"
import type { AnnotationController } from "./controller"
import type { AnnotationRecord } from "./types"
import type { PageHighlight } from "@/utils/chat/types"
import { MAX_ANNOTATION_TEXT_LENGTH } from "@/utils/constants/selection"
import { sentenceAround } from "@/utils/difficult-words/sentence"
import { langOf, SENTENCE_SIDE_MAX } from "./page-highlights"
import { findAnnotationBlock, getBlockText, rangeToOffsets } from "./text-offsets"

interface Entry {
  mark: PageMark
  /** The annotation that draws it, while one does. */
  recordId: string | null
  /** The reader took its highlight away. It stays away until the page lets go of the mark. */
  takenAway: boolean
  /** Under the text: the page's own, or the one loaded for it. Null while there is none. */
  meaning: string | null
}

export interface PageMarksOptions {
  /** The meaning of an annotation the page has none for; null where none came. */
  loadMeaning: (record: AnnotationRecord) => Promise<string | null>
  /** The reader took the mark's highlight away with its button. */
  onTakenAway: (id: string) => void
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

function rangeOf({ start, end }: PageMark): Range | null {
  const first = find(start)
  const last = start === end ? first : find(end)
  if (!first || !last) return null
  const range = document.createRange()
  range.selectNodeContents(first)
  range.setEnd(last, last.childNodes.length)
  return range
}

function isSameHighlight(a: PageMark, b: PageMark): boolean {
  return (
    a.start === b.start &&
    a.end === b.end &&
    a.highlight !== undefined &&
    a.highlight.meaning === b.highlight?.meaning
  )
}

/**
 * The marks a page of readfrog.app handed over (`pageMarks` in
 * @read-frog/definitions): draws those it wants as highlights among the
 * reader's own annotations, and has the text of them all for Chat.
 *
 * Two meanings cannot share one gap between the lines, and the reader's own
 * annotation wins: over one, a mark is not drawn, and it is once the reader's
 * is gone, as the page has stopped drawing it.
 */
export class PageMarks {
  private entries: Entry[] = []
  private drawQueued = false
  /** Watches for the text of a mark that is not on the page, to draw it then. */
  private readonly arrivals = new MutationObserver(() => this.draw())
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
      if (entry && isSameHighlight(entry.mark, mark)) {
        before.delete(mark.id)
        return entry
      }
      return {
        mark,
        recordId: null,
        takenAway: false,
        meaning: mark.highlight?.meaning ?? null,
      }
    })
    // Before the new ones are drawn: one may stand where one of these did.
    for (const { recordId } of before.values()) {
      if (recordId) this.controller.remove(recordId)
    }
    this.draw()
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

  private highlightOf(mark: PageMark, meaning: string | null): PageHighlight | null {
    const range = rangeOf(mark)
    const firstBlock = range && findAnnotationBlock(range.startContainer)
    if (!firstBlock) return null
    // Over more than one paragraph, no block holds it all. An element does: `rangeOf` starts
    // and ends in one.
    const block = firstBlock.contains(range.endContainer)
      ? firstBlock
      : (range.commonAncestorContainer as Element)
    const offsets = rangeToOffsets(block, range)
    if (!offsets) return null

    const isReadersOwn = this.controller.registry
      .recordsIn(block)
      .some(
        (record) =>
          record.sourceId === "manual" &&
          record.start === offsets.start &&
          record.end === offsets.end,
      )
    if (isReadersOwn) return null

    const blockText = getBlockText(block)
    const text = blockText.slice(offsets.start, offsets.end).replace(/\s+/gu, " ").trim()
    if (text === "") return null
    const { before, after } = sentenceAround(
      blockText,
      offsets.start,
      offsets.end,
      langOf(firstBlock),
      SENTENCE_SIDE_MAX,
    )
    const isPassage =
      text.length > MAX_ANNOTATION_TEXT_LENGTH || !WORD_CHARACTER.test(before + after)
    return {
      id: `page:${mark.id}`,
      text,
      ...(meaning && { shown: meaning }),
      sentence: isPassage ? "" : `${before}${text}${after}`,
    }
  }

  private draw() {
    let isTextMissing = false
    for (const entry of this.entries) {
      if (!this.isToDraw(entry)) continue
      const range = rangeOf(entry.mark)
      if (!range) {
        isTextMissing = true
        continue
      }
      const record = this.controller.annotateForPage(range, entry.meaning)
      if (!record) continue
      entry.recordId = record.id
      if (record.status === "loading") void this.load(entry, record)
    }
    // It comes back when a translation shown in its place is taken off, and the page, which
    // knows of neither, sends nothing then.
    if (isTextMissing) this.arrivals.observe(document.body, { childList: true, subtree: true })
    else this.arrivals.disconnect()
  }

  private isToDraw({ mark, recordId, takenAway }: Entry): boolean {
    return mark.highlight !== undefined && recordId === null && !takenAway
  }

  private async load(entry: Entry, record: AnnotationRecord) {
    const meaning = await this.options.loadMeaning(record)
    // Kept, so that the mark drawn again asks for nothing.
    entry.meaning = meaning
    // With none, the line alone goes on showing what the reader marked.
    this.controller.setGloss(record.id, meaning ?? "")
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
    if (this.drawQueued || !this.entries.some((entry) => this.isToDraw(entry))) return
    this.drawQueued = true
    queueMicrotask(() => {
      this.drawQueued = false
      this.draw()
    })
  }
}
