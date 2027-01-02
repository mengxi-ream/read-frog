import type { MangaPageStatus } from "./controller"
import type { MangaPageElement } from "./page-geometry"
import type { MangaPageRead, MangaPageResult } from "@/utils/manga/protocol"
import { sendMessage } from "@/utils/message"
import { isLoaded } from "./capture"
import { drawsAnything } from "./render"

/**
 * The pages on screen are looked at this often, for what can be seen of them. Nothing tells of a
 * change: a new way for a page to come by its translation would have to remember to.
 */
const LOOK_MS = 250
/** The reader goes past a page that was before them for less. */
const READ_MS = 500
/**
 * Not before the reader for this long, a page without its translation is left, and one that they
 * only went past is forgotten.
 */
const LEFT_AFTER_MS = 5000
/**
 * The first page that the reader can read counts as there from the start, and so do those that come
 * this soon after it. Not by when manga translation came on: a site's first picture may take longer
 * than this to load.
 */
const OPENING_MS = 1000
/** No more than this counts from one look to the next: the computer may have slept. */
const LONGEST_STEP_MS = 1000

/** A page on screen, as far as it is looked at here (`Page` in ./controller.ts). */
export interface PageOnScreen {
  element: MangaPageElement
  status: MangaPageStatus
  waitingSince: number | null
  skipped: boolean
  askedAhead: boolean
  result: MangaPageResult | null
}

type ReadSite = Pick<MangaPageRead, "ruleId" | "adapted" | "pagePerAddress">

/** What the reader has before them: the pages on screen, by the pictures they show. */
export interface ReaderView {
  site: ReadSite
  pages: ReadonlyMap<string, PageOnScreen>
}

interface Reading {
  site: ReadSite
  isOpening: boolean
  /** How long the reader had it before them. */
  readMs: number
  /** How long without its translation, with the time that manga translation took to come on (`start`). */
  waitedMs: number
  seenAt: number
  askedAhead: boolean
  wasQueued: boolean
  cached: boolean
  end: Exclude<MangaPageRead["end"], "left"> | null
  isTold: boolean
}

/** Whether a page can be read: its picture is there, and a quarter of it shows, or half a window. */
function isBeforeReader({ element, waitingSince }: PageOnScreen): boolean {
  if (waitingSince !== null || !isLoaded(element)) return false
  const { left, top, right, bottom, width, height } = element.getBoundingClientRect()
  const shownWidth = Math.min(right, window.innerWidth) - Math.max(left, 0)
  const shownHeight = Math.min(bottom, window.innerHeight) - Math.max(top, 0)
  if (shownWidth <= 0 || shownHeight <= 0) return false
  return shownWidth * shownHeight >= (width * height) / 4 || shownHeight >= window.innerHeight / 2
}

function endOf({ status, result }: PageOnScreen): Reading["end"] {
  // Drawn or not yet: that takes some milliseconds, and with a look in them a page that was ready
  // would count as waited for.
  if (result) return drawsAnything(result) ? "translated" : "empty"
  return status === "failed" ? "failed" : null
}

function reasonOf({ isOpening, waitedMs, askedAhead, wasQueued }: Reading): MangaPageRead["why"] {
  if (isOpening) return "opening"
  if (waitedMs === 0) return "ready"
  if (!askedAhead) return "late"
  return wasQueued ? "queued" : "working"
}

/**
 * Times how long the reader has each page before them without its translation, and reports it once
 * that is over: which sites keep readers waiting, and what for.
 */
export class ReaderWaits {
  private readonly readings = new Map<string, Reading>()
  private beforeReader: Reading[] = []
  private lookedAt = 0
  private openedAt: number | null = null
  private timer: ReturnType<typeof setInterval> | undefined

  constructor(private readonly view: () => ReaderView) {}

  /**
   * Manga translation came on. `askedAt` is when it was asked to, by `performance.now()`: by the
   * reader, or by itself (`isByItself` in ./controller.ts).
   */
  start(askedAt: number) {
    this.stop()
    this.readings.clear()
    this.openedAt = null
    this.timer = setInterval(this.look, LOOK_MS)
    window.addEventListener("pagehide", this.leave)
    this.look()
    for (const reading of this.beforeReader) reading.waitedMs = this.lookedAt - askedAt
  }

  /**
   * It went off. What the reader still waited for is left out: that wait was cut short. A site that
   * keeps its pictures from us is reported by itself (`blocked` in ./controller.ts).
   */
  stop() {
    if (this.timer === undefined) return
    this.look()
    for (const reading of this.beforeReader) reading.isTold ||= reading.end === null
    this.tell(() => true)
    this.beforeReader = []
    clearInterval(this.timer)
    this.timer = undefined
    window.removeEventListener("pagehide", this.leave)
  }

  private look = () => {
    const now = performance.now()
    const passed = Math.min(now - this.lookedAt, LONGEST_STEP_MS)
    this.lookedAt = now
    for (const reading of this.beforeReader) {
      reading.readMs += passed
      if (!reading.end) reading.waitedMs += passed
    }
    this.beforeReader = document.visibilityState === "visible" ? this.readNow(now) : []
    this.tell((reading) => now - reading.seenAt >= LEFT_AFTER_MS)
  }

  /** The pages that the reader has before them now. */
  private readNow(now: number): Reading[] {
    const { site, pages } = this.view()
    const read: Reading[] = []
    for (const [name, page] of pages) {
      if (page.skipped) {
        // It is no page, or an animated one.
        this.readings.delete(name)
        continue
      }
      if (!isBeforeReader(page)) continue
      this.openedAt ??= now
      const reading = this.readings.get(name) ?? {
        site,
        isOpening: now - this.openedAt < OPENING_MS,
        readMs: 0,
        waitedMs: 0,
        seenAt: now,
        askedAhead: false,
        wasQueued: false,
        cached: false,
        end: null,
        isTold: false,
      }
      this.readings.set(name, reading)
      reading.seenAt = now
      read.push(reading)
      if (reading.end) continue
      reading.end = endOf(page)
      // Only while it is asked for: a page that the reader turns back to may have its translation
      // already, and no longer says how it was asked for.
      if (page.status === "working" || page.status === "queued")
        reading.askedAhead = page.askedAhead
      reading.wasQueued ||= page.status === "queued"
      reading.cached = page.result?.cached ?? false
    }
    return read
  }

  private leave = () => {
    this.look()
    this.tell(() => true)
  }

  /** Reports what is over: the pages that the reader waited for to the end, and those they left. */
  private tell(isLeft: (reading: Reading) => boolean) {
    for (const [name, reading] of this.readings) {
      if (reading.readMs < READ_MS) {
        // What the reader saw of it as they went past isn't to count when they read it later.
        if (isLeft(reading)) this.readings.delete(name)
        continue
      }
      const end = reading.end ?? (isLeft(reading) ? "left" : null)
      if (reading.isTold || end === null) continue
      reading.isTold = true
      void sendMessage("reportMangaPageRead", {
        ...reading.site,
        why: reasonOf(reading),
        seconds: Math.round(reading.waitedMs / 100) / 10,
        end,
        cached: reading.cached,
      }).catch(() => {})
    }
  }
}
