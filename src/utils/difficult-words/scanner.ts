import type {
  VocabAskWord,
  VocabEvent,
  VocabJudgeBlock,
  VocabJudgedBlock,
  VocabLang,
  VocabLangVersion,
  VocabMarkedWord,
  VocabSkippedBlock,
} from "@read-frog/api-contract"
import type { BlockText } from "./blocks"
import type { MarkTone } from "./highlights"
import type {
  DifficultWordAsk,
  DifficultWordSeen,
  DifficultWordsFailure,
  DifficultWordsJudgeResponse,
} from "./types"
import type { ViewportRect } from "./viewport"
import {
  VOCAB_JUDGE_MAX_BLOCKS,
  VOCAB_JUDGE_MAX_TEXT_LENGTH,
  VOCAB_WORD_MAX_LENGTH,
} from "@read-frog/api-contract"
import { toneForColor } from "@/utils/annotate/layer"
import { truncateText } from "@/utils/truncate-text"
import {
  BlockDiscovery,
  BlockResolver,
  findBlocksIn,
  getLanguageHint,
  isInScanSkippedSubtree,
  isScanSkipped,
  rangeForSpan,
  readBlockText,
} from "./blocks"
import { DifficultWordHighlights } from "./highlights"
import { sentenceAround } from "./sentence"
import { ensureDifficultWordsDocumentStyles, removeDifficultWordsDocumentStyles } from "./styles"
import { isVocabLang } from "./types"
import { visibleViewport } from "./viewport"

// Marks the words a reader probably does not know, on the paragraphs near
// what they are reading.
//
// Paragraphs are found in slices of idle time and watched: those within a
// screen of the viewport are read and their text sent to be judged in
// batches as they come near, the ones on screen first; the server finds the
// words. The page changing under a paragraph sends it again, but only if its
// text changed.
//
// Each answer says which version of the reader's threshold in its language
// it was judged with, and the background passes on newer ones other tabs'
// requests found. A newer version (the reader said they know a word, and the
// threshold moved) makes the paragraphs judged before it stale: those near
// but off screen are judged again at once, the rest as they come near. The
// marks on screen stay while the reader may be reading them, unless the
// reader picked another level or account. A hidden page waits until it shows.
//
// The server also counts the marked words the reader saw, to learn what
// passing one over says: a word is seen once it has been on screen for a
// second in all, or opened, or said known. Each lemma is reported once a
// page; the background keeps it to once a day.
//
// An answer may also pick words to ask the reader whether they know (a
// spot-check), when the request asked for them: they are kept with their
// paragraph, for the page to ask.
//
// In a frame, such as a book section of the readfrog.app ebook reader, what
// is on screen is what shows of the frame, not its whole viewport (see
// viewport.ts).

export interface DifficultWordMark {
  tone: MarkTone
  range: Range
  /** The word as on the page. */
  word: string
  /** The lemma it was marked under. */
  lemma: string
  lang: VocabLang
  /** The version of the reader's threshold that marked it. */
  v: number
  block: Element
}

/** What a seen word is reported by. */
type SeenWord = Pick<DifficultWordMark, "lang" | "v" | "word" | "lemma">

export interface DifficultWordsScannerOptions {
  /**
   * How far around the screen paragraphs are judged ahead of the reader, as
   * an IntersectionObserver root margin. One screen above and below by
   * default.
   */
  nearMargin?: string
  /**
   * The same around each box the page scrolls on its own, as an
   * IntersectionObserver scroll margin: the ebook reader shows a chapter
   * through one, a page at a time, and clips the pages beside it, which the
   * root margin alone never reaches.
   */
  scrollMargin?: string
  /**
   * Whether the document's own paragraphs are left unjudged now: the
   * readfrog.app ebook reader's page, around a book whose words are in frames
   * of their own. Asked as each paragraph comes near, as a single-page app
   * can move into the reader and out of it.
   */
  skipDocument?: () => boolean
}

export interface DifficultWordsScannerHost {
  judge: (blocks: VocabJudgeBlock[], events?: VocabEvent[]) => Promise<DifficultWordsJudgeResponse>
  /** Records with no paragraph to go with them. */
  record: (events: VocabEvent[]) => void
  /**
   * Languages whose paragraphs wait for the reader's level, as found by a
   * request sent at `sentAt` (`performance.now()`).
   */
  onNeedsLevel: (langs: VocabLang[], sentAt: number) => void
  onFailure: (failure: DifficultWordsFailure) => void
  /** The server answered again after a failure. */
  onRecovered: () => void
  /** The marked words changed. */
  onMarksChange: () => void
  /** Marked words the reader saw. */
  seen: (words: DifficultWordSeen[]) => void
  /** The whole page was read, and there is nothing on it to judge. */
  onEmpty: () => void
  /** The words picked to ask the reader about may have changed: `asks()` has them now, perhaps none. */
  onAsks: () => void
}

type BlockState = "new" | "sending" | "judged" | "skipped" | "empty"

interface ScanBlock {
  id: string
  element: Element
  state: BlockState
  /** Bumped on each send: the answer to an older one is dropped. */
  seq: number
  /** Changed while on its way to be judged. */
  dirty: boolean
  read: BlockText | null
  payload: VocabJudgeBlock | null
  lang: VocabLang | null
  /** The threshold version it was judged with. */
  v: number
  /** The words the answer marked. */
  hard: VocabMarkedWord[] | null
  /** The words the answer picked to ask the reader about. */
  ask: VocabAskWord[] | null
  marks: DifficultWordMark[]
  /** When it was last sent, by `performance.now()`. */
  sentAt: number
  /** How long after its last send its next change waits to be judged. */
  changeWait: number
  /** Not sent before this, by `performance.now()`. */
  notBefore: number
}

const MAX_IN_FLIGHT = 2
const FLUSH_DELAY_MS = 100
const DIRTY_DELAY_MS = 100
const SLICE_MS = 8
/** How long to wait before trying the server again, failure after failure. */
const OFFLINE_RETRY_MS = [2_000, 10_000, 60_000]
/** How long to wait out a limit when the server's reset time is no use. */
const RATE_LIMIT_FALLBACK_MS = 10_000
/**
 * Judged again at once on every change, a paragraph that keeps changing (a
 * clock, a countdown) would spend the day's words. Its first change is judged
 * at once; the next waits the shortest wait after the paragraph's last send,
 * and each one after twice as long, up to the longest. A change that comes
 * the longest wait or more after the last send is judged at once again.
 */
const CHANGE_WAIT_MIN_MS = 1_000
const CHANGE_WAIT_MAX_MS = 5 * 60_000
const DAY_MS = 24 * 60 * 60_000
/** One screen above and below the viewport. */
const NEAR_MARGIN = "100% 0px 100% 0px"
/** What shows of a document: nothing, when it is in a frame scrolled out of sight. */
type Viewport = ViewportRect | null
/** How often the marks on screen are looked at, to tell which ones the reader saw. */
const SEEN_SAMPLE_MS = 250
/** A marked word on screen this long in all was seen. */
const SEEN_AFTER_MS = 1_000

function lemmaKey(lang: VocabLang, lemma: string) {
  return `${lang}\u0000${lemma}`
}

// The lemmas seen on this page, kept apart from any one scanner: marking
// switched off and on again on a page does not count a word twice.
let pageSeen: { url: string; keys: Set<string> } | null = null

function seenOnThisPage(): Set<string> {
  if (pageSeen?.url !== location.href) pageSeen = { url: location.href, keys: new Set() }
  return pageSeen.keys
}

/**
 * How long until the server's reset time. One already past by this clock
 * means it runs ahead of the server's, which still refuses: the wait is the
 * fallback, not none.
 */
function untilReset(resetAt: number, now: number) {
  return resetAt > now ? resetAt - now : RATE_LIMIT_FALLBACK_MS
}

function isSkipped(result: VocabJudgedBlock | VocabSkippedBlock): result is VocabSkippedBlock {
  return "skip" in result
}

/** Far enough to come after anything that does measure, short of what goes last. */
const OUT_OF_SIGHT = Number.MAX_VALUE / 2

/**
 * Ahead of the reader first: on screen, then below, then above. Beside the
 * screen, as the next page of a book laid out in pages is, counts by how far.
 */
function viewportDistance(element: Element, viewport: Viewport) {
  if (!viewport) return OUT_OF_SIGHT
  const rect = element.getBoundingClientRect()
  const height = viewport.bottom - viewport.top
  const across =
    rect.right < viewport.left
      ? viewport.left - rect.right
      : rect.left > viewport.right
        ? rect.left - viewport.right
        : 0
  if (rect.bottom >= viewport.top && rect.top <= viewport.bottom) return across
  const down =
    rect.top > viewport.bottom
      ? rect.top - viewport.bottom
      : height * 2 + viewport.top - rect.bottom
  return down + across
}

/** Sorts `blocks` by `distance`, `viewportDistance` unless given, and returns them. */
function nearestFirst(blocks: ScanBlock[], distance = viewportDistance) {
  const viewport = visibleViewport()
  const distances = new Map(blocks.map((block) => [block, distance(block.element, viewport)]))
  return blocks.sort((a, b) => distances.get(a)! - distances.get(b)!)
}

/**
 * `viewportDistance` for a judged paragraph, which may have been hidden since,
 * as a closed tab panel or a single-page app's previous view kept in the page
 * is: with no box, it measures as on screen, so it goes last instead.
 */
function shownDistance(element: Element, viewport: Viewport) {
  const rect = element.getBoundingClientRect()
  return rect.width === 0 && rect.height === 0
    ? Number.MAX_VALUE
    : viewportDistance(element, viewport)
}

function isOnScreen(target: Element | Range, viewport: Viewport) {
  if (!viewport) return false
  const rect = target.getBoundingClientRect()
  return (
    rect.bottom > viewport.top &&
    rect.top < viewport.bottom &&
    rect.right > viewport.left &&
    rect.left < viewport.right &&
    rect.width > 0 &&
    rect.height > 0
  )
}

function scheduleIdle(callback: () => void): () => void {
  if (typeof requestIdleCallback === "function") {
    const handle = requestIdleCallback(callback, { timeout: 500 })
    return () => cancelIdleCallback(handle)
  }
  const handle = setTimeout(callback, 16)
  return () => clearTimeout(handle)
}

export class DifficultWordsScanner {
  private readonly resolver = new BlockResolver()
  private readonly highlights = new DifficultWordHighlights()
  private readonly blocks = new Map<Element, ScanBlock>()
  private readonly near = new Set<ScanBlock>()
  private readonly pending = new Set<ScanBlock>()
  /** Paragraphs skipped until the reader gives a level in their language, or learns it after all. */
  private readonly awaitingLevel = new Map<VocabLang, Set<ScanBlock>>()
  /**
   * Whether the reader is not learning a language (`skipped`), as last said here,
   * in another tab or by an answer, and when (`performance.now()`): an answer to
   * a request sent before that does not know it yet.
   */
  private readonly notLearning = new Map<VocabLang, { skipped: boolean; at: number }>()
  private readonly byLemma = new Map<string, Set<DifficultWordMark>>()
  /**
   * Words the reader said they know, unmarked here whatever an answer says,
   * with when each was first said known (`performance.now()`).
   */
  private readonly hidden = new Map<string, number>()
  /** For each language, the newest threshold version known, and when it was learned (`performance.now()`). */
  private readonly versions = new Map<VocabLang, { v: number; learnedAt: number }>()
  /**
   * While the page is hidden, the languages whose stale paragraphs wait for
   * it to show: `true` for those whose paragraphs on screen go too.
   */
  private readonly heldBack = new Map<VocabLang, boolean>()
  /** Hidden when the account changed: what is near is judged afresh once the page shows. */
  private freshWhenShown = false
  /** Counts account changes: a request answers for the account it was sent for. */
  private account = 0
  private readonly groups = new WeakMap<Element, string>()
  private readonly dirty = new Set<Element>()
  private readonly added: Node[] = []
  private sawRemovals = false
  private nextBlockId = 0
  private nextGroupId = 0
  private inFlight = 0
  private discovery: BlockDiscovery | null = null
  private cancelDiscovery: (() => void) | null = null
  private flushTimer: ReturnType<typeof setTimeout> | null = null
  private dirtyTimer: ReturnType<typeof setTimeout> | null = null
  /** No more requests until `resume()`: signed out, not in the beta, out of words for the day. */
  private halted: DifficultWordsFailure | null = null
  private pausedUntil = 0
  /** The pause is a wait for the connection, not for a rate limit. */
  private pausedOffline = false
  private offlineFailures = 0
  private failing = false
  private disposed = false
  private resumeTimer: ReturnType<typeof setTimeout> | null = null
  /** How long each lemma not seen yet has been on screen, in ms. */
  private readonly onScreenMs = new Map<string, number>()
  private seenTimer: ReturnType<typeof setInterval> | null = null
  private lastSeenSample = 0
  private readonly intersections: IntersectionObserver

  private readonly mutations = new MutationObserver((records) => this.onMutations(records))
  private readonly onOnline = () => {
    this.endOfflineWait()
    this.scheduleFlush(0)
  }

  // Shown again: what was held back while hidden is judged now.
  private readonly onVisibilityChange = () => {
    if (document.visibilityState !== "visible") return
    const held = [...this.heldBack]
    this.heldBack.clear()
    for (const [lang, force] of held) this.queueStale(lang, force)
    if (this.freshWhenShown) this.queueNew()
  }

  private readonly skipDocument: (() => boolean) | undefined

  constructor(
    private readonly host: DifficultWordsScannerHost,
    options: DifficultWordsScannerOptions = {},
  ) {
    this.skipDocument = options.skipDocument
    this.intersections = new IntersectionObserver((entries) => this.onIntersect(entries), {
      rootMargin: options.nearMargin ?? NEAR_MARGIN,
      ...(options.scrollMargin && { scrollMargin: options.scrollMargin }),
    })
  }

  get available() {
    return this.highlights.available
  }

  /** How many different words are marked. */
  get count() {
    return this.byLemma.size
  }

  /** The words marked, each once, by language and lemma (`lang\u0000lemma`). */
  markedLemmas(): string[] {
    return [...this.byLemma.keys()]
  }

  start() {
    ensureDifficultWordsDocumentStyles()
    const root = document.body
    if (!root) return
    // From the root, to see a page swap in a new body to navigate (Turbo Drive).
    this.mutations.observe(document.documentElement, {
      childList: true,
      characterData: true,
      subtree: true,
    })
    window.addEventListener("online", this.onOnline)
    document.addEventListener("visibilitychange", this.onVisibilityChange)
    this.discovery = new BlockDiscovery(root, this.resolver)
    this.scheduleDiscovery()
    this.lastSeenSample = performance.now()
    this.seenTimer = setInterval(() => this.sampleSeen(), SEEN_SAMPLE_MS)
  }

  dispose() {
    this.disposed = true
    this.cancelDiscovery?.()
    if (this.flushTimer) clearTimeout(this.flushTimer)
    if (this.dirtyTimer) clearTimeout(this.dirtyTimer)
    if (this.resumeTimer) clearTimeout(this.resumeTimer)
    if (this.seenTimer) clearInterval(this.seenTimer)
    this.intersections.disconnect()
    this.mutations.disconnect()
    window.removeEventListener("online", this.onOnline)
    document.removeEventListener("visibilitychange", this.onVisibilityChange)
    this.highlights.dispose()
    removeDifficultWordsDocumentStyles()
    this.blocks.clear()
    this.byLemma.clear()
  }

  /** The marked word at a viewport point, if any. */
  markAt(x: number, y: number): DifficultWordMark | null {
    const element = document.elementFromPoint(x, y)
    const blockElement = element && this.resolver.blockOf(element)
    const block = blockElement ? this.blocks.get(blockElement) : undefined
    if (!block) return null
    for (const mark of block.marks) {
      for (const rect of mark.range.getClientRects()) {
        if (x >= rect.left && x <= rect.right && y >= rect.top && y <= rect.bottom) return mark
      }
    }
    return null
  }

  /** Deepens a mark under the pointer; `null` for none. */
  setHover(mark: DifficultWordMark | null) {
    this.highlights.setHover(mark)
  }

  /**
   * The marked word a selection is, if it is one: it starts in the mark and
   * reads as its word.
   */
  markForSelection(range: Range, word: string): DifficultWordMark | null {
    const node = range.startContainer
    const element = node instanceof Element ? node : node.parentElement
    const blockElement = element && this.resolver.blockOf(element)
    const block = blockElement ? this.blocks.get(blockElement) : undefined
    return (
      block?.marks.find(
        (mark) =>
          mark.word === word &&
          mark.range.comparePoint(range.startContainer, range.startOffset) === 0,
      ) ?? null
    )
  }

  /** The reader opened `mark` or said they know it: seen, however long it was on screen. */
  noteSeen(mark: SeenWord) {
    this.reportSeen([mark])
  }

  /** The language of the judged paragraph `node` is in, if it was judged. */
  languageAt(node: Node): VocabLang | null {
    const element = node instanceof Element ? node : node.parentElement
    const blockElement = element && this.resolver.blockOf(element)
    const block = blockElement ? this.blocks.get(blockElement) : undefined
    return block?.state === "judged" ? block.lang : null
  }

  /** The paragraph a mark is in, as the card's context. */
  paragraphOf(mark: DifficultWordMark): string {
    const block = this.blocks.get(mark.block)
    return (block?.read?.text ?? mark.word).replace(/\s+/g, " ").trim()
  }

  /**
   * The words the answers picked to ask the reader about, each once with its
   * sentence, those nearest what is on screen first and those of a paragraph
   * hidden since last. Without the ones the reader said they know since, and
   * those whose paragraph changed or left the page.
   */
  asks(): DifficultWordAsk[] {
    const picked = [...this.blocks.values()].filter(
      (block) => block.state === "judged" && block.ask !== null && block.element.isConnected,
    )
    const words = new Map<string, DifficultWordAsk>()
    for (const block of nearestFirst(picked, shownDistance)) {
      const text = block.payload?.text
      const lang = block.lang
      if (text === undefined || lang === null) continue
      for (const { w, lemma, at, p } of block.ask!) {
        const key = lemmaKey(lang, lemma)
        if (words.has(key) || this.hidden.has(key)) continue
        // The answer goes back as a record, which takes words up to this long.
        if (Math.max(w.length, lemma.length) > VOCAB_WORD_MAX_LENGTH) continue
        const start = at.find((index) => text.startsWith(w, index))
        if (start === undefined) continue
        const sentence = sentenceAround(text, start, start + w.length, lang)
        words.set(key, { lang, word: w, lemma, p, ...sentence })
      }
    }
    return [...words.values()]
  }

  /** Whether `mark` is still painted: the reader may have unmarked its word since. */
  isMarked(mark: DifficultWordMark) {
    return this.byLemma.get(lemmaKey(mark.lang, mark.lemma))?.has(mark) ?? false
  }

  /**
   * `mark` as painted now: itself, or the mark a newer answer painted for the
   * same word at the same place. `null` once that word is unmarked there.
   */
  currentMark(mark: DifficultWordMark): DifficultWordMark | null {
    if (this.isMarked(mark)) return mark
    const { startContainer, startOffset } = mark.range
    return (
      this.blocks
        .get(mark.block)
        ?.marks.find(
          (other) =>
            other.lang === mark.lang &&
            other.lemma === mark.lemma &&
            other.range.startContainer === startContainer &&
            other.range.startOffset === startOffset,
        ) ?? null
    )
  }

  /** Unmarks a word in every paragraph, and keeps it unmarked. */
  hideLemma(lang: VocabLang, lemma: string) {
    const key = lemmaKey(lang, lemma)
    if (!this.hidden.has(key)) this.hidden.set(key, performance.now())
    const marks = this.byLemma.get(key)
    if (!marks) return
    this.byLemma.delete(key)
    for (const mark of marks) {
      this.highlights.remove(mark.tone, mark.range)
      const block = this.blocks.get(mark.block)
      if (block) block.marks = block.marks.filter((other) => other !== mark)
    }
    this.host.onMarksChange()
  }

  /**
   * Marks a word again where the answers had it: an undone "I know it".
   * The near paragraphs sent since the word was said known are judged again
   * with `events`, the undo, those on screen too: the server leaves a word
   * known out of its answers, so theirs may lack it. With none, `events` are
   * only recorded.
   */
  showLemma(lang: VocabLang, lemma: string, events: VocabEvent[] = []) {
    const key = lemmaKey(lang, lemma)
    const hiddenAt = this.hidden.get(key)
    if (hiddenAt !== undefined) {
      this.hidden.delete(key)
      for (const block of this.blocks.values()) {
        if (block.state !== "judged" || block.lang !== lang || !block.hard) continue
        if (block.hard.some((word) => word.lemma === lemma)) this.paint(block)
      }
      this.host.onMarksChange()
    }
    if (events.length === 0) return
    const since = hiddenAt ?? Number.POSITIVE_INFINITY
    this.sendAgainWith(
      [...this.near].filter(
        (block) =>
          // One on its way for the first time has no language yet.
          (block.lang ?? lang) === lang && block.sentAt > since && this.canSendAgain(block),
      ),
      events,
    )
  }

  /**
   * Sends `events` with the judged paragraphs on screen, so they come back
   * judged with the records counted.
   */
  refreshVisible(events: VocabEvent[]) {
    const viewport = visibleViewport()
    this.sendAgainWith(
      [...this.near].filter(
        (block) => this.canSendAgain(block) && isOnScreen(block.element, viewport),
      ),
      events,
    )
  }

  /**
   * Judged, or on its way: the answer it waits for may not count the records
   * it is sent again with. One changed since it went is left to be read again.
   */
  private canSendAgain(block: ScanBlock) {
    return (
      (block.state === "judged" || (block.state === "sending" && !block.dirty)) &&
      block.payload !== null
    )
  }

  /**
   * Sends `events` with the nearest of `blocks` that fit in one request. The
   * rest are judged once its answer is back, when the server has counted the
   * records, unless sent since. Only records `events` with none to send, or
   * while stopped.
   */
  private sendAgainWith(blocks: ScanBlock[], events: VocabEvent[]) {
    if (this.halted || blocks.length === 0) {
      this.host.record(events)
      return
    }
    const batch: ScanBlock[] = []
    const rest: ScanBlock[] = []
    let chars = 0
    for (const block of nearestFirst(blocks)) {
      const blockChars = block.payload!.text.length
      if (
        batch.length >= VOCAB_JUDGE_MAX_BLOCKS ||
        chars + blockChars > VOCAB_JUDGE_MAX_TEXT_LENGTH
      ) {
        rest.push(block)
        continue
      }
      this.pending.delete(block)
      batch.push(block)
      chars += blockChars
    }
    const account = this.account
    const sentAt = performance.now()
    void this.send(batch, events).then(() => {
      if (this.disposed || account !== this.account || rest.length === 0) return
      for (const block of rest) {
        if (this.near.has(block) && block.sentAt <= sentAt) this.pending.add(block)
      }
      this.scheduleFlush(0)
    })
  }

  /**
   * The reader gave a level in `lang`, or is learning it after all: its
   * paragraphs waiting for that are judged.
   */
  retryLevel(lang: VocabLang) {
    this.notLearning.set(lang, { skipped: false, at: performance.now() })
    const waiting = this.awaitingLevel.get(lang)
    this.awaitingLevel.delete(lang)
    for (const block of waiting ?? []) {
      if (block.state !== "skipped") continue
      block.state = "new"
      if (this.near.has(block)) this.pending.add(block)
    }
    this.scheduleFlush(0)
  }

  /**
   * The reader is not learning `lang`: its marks go, and its paragraphs wait
   * for `retryLevel`. One on its way to be judged again loses its marks now
   * too: its request may fail, and marks it still had would stay.
   */
  noteNotLearning(lang: VocabLang) {
    this.notLearning.set(lang, { skipped: true, at: performance.now() })
    for (const block of this.blocks.values()) {
      if (block.lang !== lang) continue
      if (block.state === "judged") {
        this.pending.delete(block)
        this.skip(block)
      } else if (block.state === "sending") {
        this.clearFindings(block)
      } else {
        continue
      }
      this.awaitLevel(block, lang)
    }
    this.host.onMarksChange()
    this.host.onAsks()
  }

  /** Newer thresholds, as a request in any tab found them. */
  noteVersions(versions: VocabLangVersion[]) {
    for (const { lang, v } of versions) this.noteVersion(lang, v, null)
  }

  /**
   * The reader picked a level in `lang`, here or in another tab, which gave
   * the threshold version `v`: the near paragraphs judged before it are
   * judged again, those on screen too.
   */
  noteLevel(lang: VocabLang, v: number) {
    this.noteVersion(lang, v, null, true)
  }

  /**
   * Another account signed in: every mark, word said known and version goes,
   * an answer on its way is dropped (its failure and the level it asks for
   * too), a stop or wait the old account ran into is over, and each paragraph
   * is judged afresh as it comes near, those near now at once (or once the
   * page shows).
   */
  resetAccount() {
    this.account += 1
    if (this.resumeTimer) clearTimeout(this.resumeTimer)
    this.resumeTimer = null
    this.halted = null
    this.pausedUntil = 0
    this.pausedOffline = false
    // A flush set for the end of the old wait would hold back the one below.
    if (this.flushTimer) clearTimeout(this.flushTimer)
    this.flushTimer = null
    this.versions.clear()
    this.heldBack.clear()
    this.hidden.clear()
    this.onScreenMs.clear()
    this.awaitingLevel.clear()
    this.notLearning.clear()
    this.pending.clear()
    pageSeen = null
    for (const block of this.blocks.values()) {
      block.seq += 1
      block.dirty = false
      this.clearMarks(block)
      block.ask = null
      if (block.state === "empty") continue
      block.state = "new"
      block.hard = null
    }
    this.host.onMarksChange()
    this.queueNew()
  }

  /**
   * No requests until `resume()`, or another account: the page ran into
   * `failure` elsewhere, as a book section opened after the page was signed
   * out would at once.
   */
  halt(failure: DifficultWordsFailure) {
    this.halted = failure
  }

  /** Requests may go out again: the reader signed in, or a new day began. */
  resume() {
    if (this.disposed) return
    if (this.resumeTimer) clearTimeout(this.resumeTimer)
    this.resumeTimer = null
    this.halted = null
    this.pausedUntil = 0
    this.pausedOffline = false
    for (const block of this.near) {
      if (block.state === "new" || this.isStale(block)) this.pending.add(block)
    }
    this.scheduleFlush(0)
  }

  private scheduleDiscovery() {
    this.cancelDiscovery = scheduleIdle(() => {
      this.cancelDiscovery = null
      const discovery = this.discovery
      if (this.disposed || !discovery) return
      const sliceEnd = performance.now() + SLICE_MS
      discovery.run(
        () => performance.now() >= sliceEnd,
        (element) => this.addBlock(element),
      )
      if (!discovery.finished) {
        this.scheduleDiscovery()
        return
      }
      this.discovery = null
      // A page left alone is no page without words.
      if (this.blocks.size === 0 && !this.skipDocument?.()) this.host.onEmpty()
    })
  }

  private stopDiscovery() {
    this.cancelDiscovery?.()
    this.cancelDiscovery = null
    this.discovery = null
  }

  private addBlock(element: Element) {
    if (this.blocks.has(element)) return
    this.nextBlockId += 1
    this.blocks.set(element, {
      id: `b${this.nextBlockId}`,
      element,
      state: "new",
      seq: 0,
      dirty: false,
      read: null,
      payload: null,
      lang: null,
      v: 0,
      hard: null,
      ask: null,
      marks: [],
      sentAt: Number.NEGATIVE_INFINITY,
      changeWait: 0,
      notBefore: 0,
    })
    this.intersections.observe(element)
  }

  private drop(block: ScanBlock) {
    // An answer still on its way for it is dropped too.
    block.seq += 1
    this.intersections.unobserve(block.element)
    this.clearMarks(block)
    this.blocks.delete(block.element)
    this.near.delete(block)
    this.pending.delete(block)
    if (block.lang) this.awaitingLevel.get(block.lang)?.delete(block)
  }

  private isStale(block: ScanBlock) {
    if (block.state !== "judged" || block.lang === null) return false
    const current = this.versions.get(block.lang)
    return current !== undefined && block.v !== current.v
  }

  private onIntersect(entries: IntersectionObserverEntry[]) {
    for (const entry of entries) {
      const block = this.blocks.get(entry.target)
      if (!block) continue
      if (!entry.isIntersecting) {
        // Passed by before it went: judged if it comes near again.
        this.near.delete(block)
        this.pending.delete(block)
        continue
      }
      this.near.add(block)
      if (block.state === "new" || this.isStale(block)) {
        this.pending.add(block)
        this.scheduleFlush(FLUSH_DELAY_MS)
      }
    }
  }

  private scheduleFlush(delay: number) {
    if (this.disposed || this.flushTimer) return
    this.flushTimer = setTimeout(() => {
      this.flushTimer = null
      this.flush()
    }, delay)
  }

  private flush() {
    if (this.disposed || this.halted) return
    const wait = this.pausedUntil - Date.now()
    if (wait > 0) {
      this.scheduleFlush(wait)
      return
    }
    while (this.inFlight < MAX_IN_FLIGHT && this.pending.size > 0) {
      const batch = this.takeBatch()
      if (batch.length === 0) break
      void this.send(batch)
    }
    // With a request free, what is left waits out a change's wait.
    if (this.inFlight < MAX_IN_FLIGHT && this.pending.size > 0) {
      let next = Number.POSITIVE_INFINITY
      for (const block of this.pending) next = Math.min(next, block.notBefore)
      this.scheduleFlush(Math.max(0, next - performance.now()))
    }
  }

  private takeBatch(): ScanBlock[] {
    const now = performance.now()
    const candidates: ScanBlock[] = []
    for (const block of this.pending) {
      if (!block.element.isConnected) this.drop(block)
      else if (block.notBefore <= now) candidates.push(block)
    }
    nearestFirst(candidates)

    const batch: ScanBlock[] = []
    let chars = 0
    for (const block of candidates) {
      if (batch.length >= VOCAB_JUDGE_MAX_BLOCKS) break
      const payload = this.prepare(block)
      if (!payload) {
        this.pending.delete(block)
        continue
      }
      if (chars + payload.text.length > VOCAB_JUDGE_MAX_TEXT_LENGTH) continue
      this.pending.delete(block)
      batch.push(block)
      chars += payload.text.length
    }
    return batch
  }

  /** Reads a paragraph into what is sent for it; `null` when it has no letters, or is left alone. */
  private prepare(block: ScanBlock): VocabJudgeBlock | null {
    if (this.skipDocument?.()) return this.markEmpty(block)
    const read = readBlockText(block.element, this.resolver)
    if (block.payload && block.read?.text === read.text) {
      block.read = read
      return block.payload
    }
    block.read = read
    block.payload = null

    const text = truncateText(read.text, VOCAB_JUDGE_MAX_TEXT_LENGTH)
    if (!/\p{L}/u.test(text)) return this.markEmpty(block)
    const payload: VocabJudgeBlock = { id: block.id, text }
    const hint = getLanguageHint(block.element)
    if (hint) payload.hint = hint
    // The server detects the short ones among neighbours together.
    const parent = block.element.parentElement
    if (parent) payload.group = this.groupOf(parent)
    block.payload = payload
    return payload
  }

  private markEmpty(block: ScanBlock): null {
    block.state = "empty"
    block.ask = null
    this.clearMarks(block)
    return null
  }

  /** Neighbouring paragraphs, the items of one list, say, share a group. */
  private groupOf(parent: Element) {
    let group = this.groups.get(parent)
    if (!group) {
      this.nextGroupId += 1
      group = `g${this.nextGroupId}`
      this.groups.set(parent, group)
    }
    return group
  }

  private async send(batch: ScanBlock[], events?: VocabEvent[]) {
    const sentAt = performance.now()
    const account = this.account
    const sent = batch.map((block) => {
      block.seq += 1
      block.state = "sending"
      block.dirty = false
      block.sentAt = sentAt
      return { block, seq: block.seq, payload: block.payload! }
    })
    this.inFlight += 1
    let response: DifficultWordsJudgeResponse
    try {
      response = await this.host.judge(
        sent.map((entry) => entry.payload),
        events,
      )
    } catch {
      response = { ok: false, failure: { kind: "offline" } }
    }
    this.inFlight -= 1
    if (this.disposed) return
    // Sent for the account before: what it says, a failure or a level to
    // ask, is not this account's. Its paragraphs went back to be judged.
    if (account !== this.account) {
      this.scheduleFlush(0)
      return
    }

    if (!response.ok) {
      this.onSendFailed(sent, response.failure)
      return
    }
    this.offlineFailures = 0
    // The server answered: a wait for the connection, set by another request, is over.
    this.endOfflineWait()
    if (this.failing) {
      this.failing = false
      this.host.onRecovered()
    }
    let asks = false
    response.output.blocks.forEach((result, index) => {
      const entry = sent[index]
      if (!entry || entry.block.seq !== entry.seq || result.id !== entry.payload.id) return
      this.apply(entry.block, result, sentAt)
      asks = asks || (entry.block.ask?.length ?? 0) > 0
    })
    if (response.output.needsLevel.length > 0) {
      this.host.onNeedsLevel(response.output.needsLevel, sentAt)
    }
    this.host.onMarksChange()
    if (asks) this.host.onAsks()
    this.scheduleFlush(0)
  }

  private onSendFailed(
    sent: Array<{ block: ScanBlock; seq: number }>,
    failure: DifficultWordsFailure,
  ) {
    for (const { block, seq } of sent) {
      if (block.seq !== seq) continue
      if (failure.kind === "error" && !this.isLearnedSince(block)) {
        // Refused as sent: not sent again until it changes.
        block.state = block.hard ? "judged" : "skipped"
      } else {
        // Marks already painted stay: they are still the best answer there is.
        block.state = block.hard ? "judged" : "new"
        if (block.state === "new" && this.near.has(block)) this.pending.add(block)
      }
      // Changed while it was out: read again, as an answer would have it.
      if (block.dirty) {
        block.dirty = false
        if (block.state !== "new") this.rereadSoon(block)
      }
    }
    this.failing = true
    this.host.onFailure(failure)

    const now = Date.now()
    switch (failure.kind) {
      case "signedOut":
      case "restricted":
        this.halted = failure
        break
      case "dailyLimit": {
        this.halted = failure
        const resetAt = failure.resetAt ? Date.parse(failure.resetAt) : Number.NaN
        if (Number.isFinite(resetAt) && resetAt - now < DAY_MS) {
          if (this.resumeTimer) clearTimeout(this.resumeTimer)
          this.resumeTimer = setTimeout(() => this.resume(), untilReset(resetAt, now))
        }
        break
      }
      case "rateLimited": {
        const resetAt = failure.resetAt ? Date.parse(failure.resetAt) : Number.NaN
        const wait = Number.isFinite(resetAt) ? untilReset(resetAt, now) : RATE_LIMIT_FALLBACK_MS
        this.pausedUntil = now + wait
        this.pausedOffline = false
        this.scheduleFlush(wait)
        break
      }
      case "offline": {
        const delay = OFFLINE_RETRY_MS[Math.min(this.offlineFailures, OFFLINE_RETRY_MS.length - 1)]!
        this.offlineFailures += 1
        this.pausedUntil = now + delay
        this.pausedOffline = true
        this.scheduleFlush(delay)
        break
      }
      case "error":
      default:
        this.scheduleFlush(FLUSH_DELAY_MS)
        break
    }
  }

  /**
   * The connection is back, as the browser or an answer says: the wait for
   * it is cut short, not waited out. A rate limit is still waited out.
   */
  private endOfflineWait() {
    if (!this.pausedOffline) return
    this.pausedOffline = false
    this.pausedUntil = 0
    if (this.flushTimer) clearTimeout(this.flushTimer)
    this.flushTimer = null
  }

  private apply(block: ScanBlock, result: VocabJudgedBlock | VocabSkippedBlock, sentAt: number) {
    const lang = isVocabLang(result.lang) ? result.lang : null
    const skip = isSkipped(result) ? result.skip : null
    // `unsupported` and `unsure` are found before the server looks at what the reader is
    // learning; `own` after it, but nothing in it is marked either way.
    const tellsLearning = skip === null || skip === "level" || skip === "not-learning"
    if (lang && tellsLearning && this.isNotLearning(lang, skip === "not-learning", sentAt)) {
      block.lang = lang
      this.skip(block)
      this.awaitLevel(block, lang)
    } else if (lang && skip === "not-learning") {
      // The reader took that back since the request went: judged like any other. Not a language
      // newer than this build, which nothing here can say that of: it would be sent without end.
      block.state = "new"
      if (this.near.has(block)) this.pending.add(block)
    } else if (isSkipped(result)) {
      block.lang = lang
      this.skip(block)
      if (skip === "level" && lang) this.awaitLevel(block, lang)
    } else {
      block.state = "judged"
      block.lang = result.lang
      block.v = result.v
      block.hard = result.hard
      block.ask = result.ask ?? null
      this.paint(block)
      this.noteVersion(result.lang, result.v, sentAt)
      // Judged with a threshold already gone: judged again, on screen too, since
      // it was painted only now.
      if (this.isStale(block) && this.near.has(block)) this.pending.add(block)
    }
    if (block.dirty) {
      block.dirty = false
      this.rereadSoon(block)
    }
  }

  /**
   * Whether the reader is not learning `lang`, once an answer to a request sent
   * at `sentAt` found them learning it or not (`skipped`). What they said here
   * since the request went stands; otherwise the answer is right, and one that
   * differs is news to this page, said before it opened or on another device,
   * for the rest of the page too.
   */
  private isNotLearning(lang: VocabLang, skipped: boolean, sentAt: number): boolean {
    const said = this.notLearning.get(lang)
    const known = said?.skipped ?? false
    if (skipped === known || (said && sentAt < said.at)) return known
    if (skipped) this.noteNotLearning(lang)
    else this.retryLevel(lang)
    return skipped
  }

  /**
   * Whether the reader took "not learning" back, or gave a level, in the
   * paragraph's language since it was last sent: marks it lost meanwhile are
   * only had back by sending it again.
   */
  private isLearnedSince({ lang, sentAt }: ScanBlock): boolean {
    const said = lang && this.notLearning.get(lang)
    return !!said && !said.skipped && said.at > sentAt
  }

  /** Leaves a paragraph alone: no marks, and no words to ask about. */
  private skip(block: ScanBlock) {
    block.state = "skipped"
    this.clearFindings(block)
  }

  private clearFindings(block: ScanBlock) {
    block.hard = null
    block.ask = null
    this.clearMarks(block)
  }

  private awaitLevel(block: ScanBlock, lang: VocabLang) {
    let waiting = this.awaitingLevel.get(lang)
    if (!waiting) {
      waiting = new Set()
      this.awaitingLevel.set(lang, waiting)
    }
    waiting.add(block)
  }

  /**
   * A request found `v` the current threshold in `lang`. Within one account a
   * version only goes up, so a higher one is newer, whichever tab asked. A
   * lower one is older, unless it answers a request of this page's sent
   * (`sentAt`) after the current one was learned: another account then, whose
   * threshold is numbered afresh, and its marks on screen are wrong too.
   * `force`: the marks on screen are wrong anyway (another level).
   */
  private noteVersion(lang: VocabLang, v: number, sentAt: number | null, force = false) {
    const current = this.versions.get(lang)
    const otherAccount =
      current !== undefined && v < current.v && sentAt !== null && sentAt > current.learnedAt
    if (current === undefined || v > current.v || otherAccount) {
      this.versions.set(lang, { v, learnedAt: performance.now() })
    } else if (!force) {
      return
    }
    this.queueStale(lang, force || otherAccount)
  }

  /**
   * Queues the near paragraphs in `lang` judged with another threshold than
   * the current one. Those on screen keep their marks while the reader may be
   * reading them, until they leave and come back, unless `force`. A hidden
   * page holds them back until it shows: a reader new to marking moves the
   * threshold often, and every open tab judging again each time would spend
   * the words and requests of the day.
   */
  private queueStale(lang: VocabLang, force: boolean) {
    if (document.visibilityState === "hidden") {
      this.heldBack.set(lang, force || this.heldBack.get(lang) === true)
      return
    }
    let queued = false
    const viewport = force ? null : visibleViewport()
    for (const block of this.near) {
      if (block.lang !== lang || !this.isStale(block)) continue
      if (!force && isOnScreen(block.element, viewport)) continue
      this.pending.add(block)
      queued = true
    }
    if (queued) this.scheduleFlush(0)
  }

  /** Queues the near paragraphs not judged yet, once the page shows. */
  private queueNew() {
    this.freshWhenShown = document.visibilityState === "hidden"
    if (this.freshWhenShown) return
    for (const block of this.near) {
      if (block.state === "new") this.pending.add(block)
    }
    this.scheduleFlush(0)
  }

  private paint(block: ScanBlock) {
    this.clearMarks(block)
    const { hard, read, lang, v } = block
    if (!hard || !read || !lang) return
    const tone = toneForColor(getComputedStyle(block.element).color)
    for (const word of hard) {
      const key = lemmaKey(lang, word.lemma)
      if (this.hidden.has(key)) continue
      for (const range of this.rangesFor(block, read, word)) {
        const mark: DifficultWordMark = {
          tone,
          range,
          word: word.w,
          lemma: word.lemma,
          lang,
          v,
          block: block.element,
        }
        block.marks.push(mark)
        this.highlights.add(tone, range)
        let marks = this.byLemma.get(key)
        if (!marks) {
          marks = new Set()
          this.byLemma.set(key, marks)
        }
        marks.add(mark)
      }
    }
  }

  // Adds the time since the last look to each lemma marked on screen, once
  // however many of its marks are; at a second in all, it was seen. Time with
  // the page hidden does not count.
  private sampleSeen() {
    const now = performance.now()
    const elapsed = Math.min(now - this.lastSeenSample, SEEN_SAMPLE_MS * 2)
    this.lastSeenSample = now
    if (document.visibilityState !== "visible" || this.byLemma.size === 0) return
    const viewport = visibleViewport()
    if (!viewport) return
    const seen = seenOnThisPage()
    const counted = new Set<string>()
    const done: DifficultWordMark[] = []
    for (const block of this.near) {
      if (block.marks.length === 0 || !isOnScreen(block.element, viewport)) continue
      for (const mark of block.marks) {
        const key = lemmaKey(mark.lang, mark.lemma)
        if (seen.has(key) || counted.has(key) || !isOnScreen(mark.range, viewport)) continue
        counted.add(key)
        const total = (this.onScreenMs.get(key) ?? 0) + elapsed
        if (total >= SEEN_AFTER_MS) done.push(mark)
        else this.onScreenMs.set(key, total)
      }
    }
    if (done.length > 0) this.reportSeen(done)
  }

  /** `marks` were seen: each lemma once a page, under the version that marked it. */
  private reportSeen(marks: SeenWord[]) {
    const seen = seenOnThisPage()
    const words: DifficultWordSeen[] = []
    for (const { lang, v, word, lemma } of marks) {
      const key = lemmaKey(lang, lemma)
      if (seen.has(key)) continue
      seen.add(key)
      this.onScreenMs.delete(key)
      if (word.length > VOCAB_WORD_MAX_LENGTH) continue
      words.push({ lang, v, word, lemma })
    }
    if (words.length > 0) this.host.seen(words)
  }

  /** Where `word` is in the text that was sent, each place checked against that text. */
  private rangesFor(block: ScanBlock, read: BlockText, word: VocabMarkedWord): Range[] {
    const sent = block.payload?.text
    if (sent === undefined) return []
    const ranges: Range[] = []
    for (const at of word.at) {
      if (!sent.startsWith(word.w, at)) continue
      const range = rangeForSpan(read, at, at + word.w.length)
      if (range) ranges.push(range)
    }
    return ranges
  }

  private clearMarks(block: ScanBlock) {
    if (block.marks.length === 0) return
    for (const mark of block.marks) {
      this.highlights.remove(mark.tone, mark.range)
      const key = lemmaKey(mark.lang, mark.lemma)
      const marks = this.byLemma.get(key)
      marks?.delete(mark)
      if (marks?.size === 0) this.byLemma.delete(key)
    }
    block.marks = []
  }

  // Paragraphs being watched are read again when their text changes. New
  // ones are found in what was added, a text node that was blank included:
  // an element that only had children come and go (a feed's list, or the
  // body itself) is no paragraph, and is not watched as one. Only the body
  // is read: of the root, a new body swapped in is taken as added content.
  private onMutations(records: MutationRecord[]) {
    const root = document.documentElement
    for (const record of records) {
      const target = record.target
      if (target === root) {
        for (const node of record.addedNodes) {
          if (!(node instanceof Element) || node.localName !== "body") continue
          this.resolver.forget(node)
          this.added.push(node)
          // A first walk not done yet was of the old body: the new one is read whole instead.
          this.stopDiscovery()
        }
        if (record.removedNodes.length > 0) this.sawRemovals = true
        continue
      }
      if (!document.body?.contains(target)) continue
      if (record.type === "characterData") {
        if (isInScanSkippedSubtree(target)) continue
        const parent = target.parentElement
        if (parent) this.markDirty(parent)
        this.added.push(target)
        continue
      }
      if (!(target instanceof Element) || isScanSkipped(target) || isInScanSkippedSubtree(target)) {
        continue
      }
      this.markDirty(target)
      for (const node of record.addedNodes) {
        if (node instanceof Element) this.resolver.forget(node)
        this.added.push(node)
      }
      if (record.removedNodes.length > 0) this.sawRemovals = true
    }
    this.scheduleDirty()
  }

  /** The paragraph `element`'s own text is in changed: read it again soon, if it is watched. */
  private markDirty(element: Element) {
    const block = this.resolver.blockOf(element)
    if (block && this.blocks.has(block)) this.dirty.add(block)
  }

  private rereadSoon(block: ScanBlock) {
    this.dirty.add(block.element)
    this.scheduleDirty()
  }

  private scheduleDirty() {
    if (this.disposed || this.dirtyTimer) return
    if (this.dirty.size === 0 && this.added.length === 0 && !this.sawRemovals) return
    this.dirtyTimer = setTimeout(() => {
      this.dirtyTimer = null
      this.processDirty()
    }, DIRTY_DELAY_MS)
  }

  private processDirty() {
    if (this.disposed) return
    for (const node of this.added.splice(0)) {
      if (!node.isConnected) continue
      for (const element of findBlocksIn(node, this.resolver)) {
        if (this.blocks.has(element)) this.dirty.add(element)
        else this.addBlock(element)
      }
    }
    let changed = false
    if (this.sawRemovals) {
      this.sawRemovals = false
      for (const block of [...this.blocks.values()]) {
        if (block.element.isConnected) continue
        changed = changed || block.marks.length > 0
        this.drop(block)
      }
    }
    for (const element of [...this.dirty]) {
      this.dirty.delete(element)
      const block = this.blocks.get(element)
      if (block) changed = this.refresh(block) || changed
    }
    if (changed) this.host.onMarksChange()
  }

  /** Reads a changed paragraph again; whether its marks changed. */
  private refresh(block: ScanBlock): boolean {
    if (block.state === "sending") {
      block.dirty = true
      return false
    }
    if (block.state === "new") return false
    const previous = block.read
    const read = readBlockText(block.element, this.resolver)
    if (previous && read.text === previous.text) {
      // The same words, maybe in new text nodes: paint them there.
      const sameNodes =
        read.nodes.length === previous.nodes.length &&
        read.nodes.every((node, index) => node === previous.nodes[index])
      block.read = read
      if (sameNodes || block.state !== "judged") return false
      this.paint(block)
      return true
    }
    const hadMarks = block.marks.length > 0
    this.clearMarks(block)
    block.state = "new"
    block.payload = null
    // The words marked were in the old text: a send that fails leaves none.
    block.hard = null
    block.ask = null
    // One that keeps changing waits longer each time, as CHANGE_WAIT_MIN_MS says.
    const now = performance.now()
    if (now - block.sentAt >= CHANGE_WAIT_MAX_MS) block.changeWait = 0
    block.notBefore = block.sentAt + block.changeWait
    block.changeWait = Math.min(
      Math.max(block.changeWait * 2, CHANGE_WAIT_MIN_MS),
      CHANGE_WAIT_MAX_MS,
    )
    if (this.near.has(block)) {
      this.pending.add(block)
      this.scheduleFlush(FLUSH_DELAY_MS)
    }
    return hadMarks
  }
}
