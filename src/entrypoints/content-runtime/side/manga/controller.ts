import type { MangaUsage } from "@read-frog/api-contract"
import type { Browser } from "#imports"
import type { Original } from "../original"
import type { MangaCaptureMethod, MangaCaptureResult } from "./capture"
import type { MangaPageElement, Size } from "./page-geometry"
import type { PickedPages } from "./pick-pages"
import type { ReaderView } from "./reader-waits"
import type { PreparedMangaPage } from "./render"
import type { Config } from "@/types/config/config"
import type {
  MangaAdaptation,
  MangaFailure,
  MangaPageResult,
  MangaPortRequest,
  MangaPortResponse,
  MangaPrepareResult,
  MangaReadFailure,
  MangaTabChange,
  MangaTabState,
} from "@/utils/manga/protocol"
import type { MangaSite } from "@/utils/manga/site"
import { MANGA_RATE_BURST, mangaPageCount } from "@read-frog/api-contract"
import { browser, storage } from "#imports"
import { toastManager } from "@/components/ui/base-ui/toast"
import { canBuyCreditPack } from "@/utils/credit-packs"
import { buildFeaturebasePortalUrl } from "@/utils/featurebase"
import { isFeatureOn } from "@/utils/features"
import { getBuiltInAiUpgradePlan } from "@/utils/hosted-ai/upgrade-plan"
import { getUiLocale, i18n } from "@/utils/i18n"
import { createLogger } from "@/utils/logging/logger"
import { readMangaAccess } from "@/utils/manga/access"
import {
  ADAPTED_SITES_KEY,
  addressShapes,
  areOfOneSite,
  chapterAddress,
  readAdaptedSites,
  shapesToKeep,
} from "@/utils/manga/adapted-sites"
import { MANGA_CANVAS_DRAWN_EVENT, MANGA_PAGE_READIED_EVENT } from "@/utils/manga/canvas-protocol"
import { MANGA_PORT_NAME } from "@/utils/manga/protocol"
import { getAutoTranslatePatterns, getMangaSite } from "@/utils/manga/site"
import { isOffInMangaTab } from "@/utils/manga/tab-memory"
import { sendMessage } from "@/utils/message"
import { URL_CHANGE_EVENT } from "../../host/listen"
import {
  captureMangaPage,
  hurryLoader,
  hurryPictures,
  imageAddress,
  isLoaded,
  lookAtPage,
  pageKey,
  PRINT_KEY,
  shownKey,
  wasHurried,
  wasLoaderTold,
} from "./capture"
import { hurryPlacesAfter } from "./empty-places"
import { lateAddresses, LateFile } from "./late-pictures"
import { NextPages } from "./next-pages"
import { MangaPageOverlay } from "./overlay"
import { coveredPages, isLaidOut, isShown, ownSize } from "./page-geometry"
import {
  pickChapter,
  pickMangaPages,
  pointedAtIn,
  UNRULED_SITE,
  withoutDoubles,
} from "./pick-pages"
import {
  areTogether,
  differInOnePart,
  hasAddress,
  LoadedPictures,
  pagesAfter,
  pictureId,
} from "./pictures-ahead"
import { ReaderWaits } from "./reader-waits"
import {
  isNextPageSize,
  isPageFile,
  isReadingSize,
  linkedPage,
  picturesForPages,
  withoutCovers,
} from "./reading-page"
import { readyPagesAfter } from "./ready-pages"
import { drawsAnything, prepareMangaPage, releaseMangaPage } from "./render"

const log = createLogger("content-runtime/manga")

/** Smaller than this on screen, a picture is no manga page: an icon, a thumbnail, an ad. */
const MIN_DISPLAY_PX = 150
/** Pages past the last one on screen that are translated ahead, as the allowance counts them. */
const PAGES_AHEAD = 4
/** The reader stays this long before the pages that came into view are sent. */
const DWELL_MS = 500
/** Pages ahead wait this long at most for one in the window to show, or for its picture to come. */
const MAX_HOLD_MS = 5000
/** Turned on, and no page found this long after: the reader is told. */
const NOT_FOUND_AFTER_MS = 3000
/** The button stays this long without a page: a reader may be between two. */
const LEFT_AFTER_MS = 5000
/**
 * As a chapter of a site opens that the reader had adapted, the first picture picked for its pages
 * has to stay the first this long, and the page has to have loaded: an advert may be there before
 * them.
 */
const PICK_SETTLES_MS = 1000
/** A finished page's bar shows this long, then waits for the pointer. */
const DONE_BAR_MS = 2000
/** Pages in a row that couldn't be translated: manga translation stops after them. */
const MAX_FAILURES_IN_A_ROW = 3
/** The first try and one retry. */
const MAX_ATTEMPTS = 2
const PING_MS = 20_000
const TICK_MS = 1000
/** Pages are followed frame by frame until they have been still this long. */
const STILL_MS = 300
/** A transition's end counts too: a page that faded out is only then hidden. */
const STIRRING_EVENTS = ["transitionrun", "transitionend", "animationstart", "animationend"]
/** Results kept for pages the site may show again. */
const MAX_CACHED_RESULTS = 150
const HINT_DELAY_MS = 2000
const HINT_SHOWN_MS = 8000

export const MANGA_TOAST_IDS = {
  notFound: "manga-not-found",
  blocked: "manga-blocked",
  unavailable: "manga-unavailable",
  adapt: "manga-adapt",
} as const

export type MangaPageStatus = "idle" | "working" | "queued" | "done" | "failed"

export interface MangaPageView {
  id: string
  status: MangaPageStatus
  /** When a queued page goes, in ms since the epoch. */
  startsAt: number | null
  slot: HTMLElement
  /** A finished page's bar is out: it just finished, or the pointer is over the page. */
  barOut: boolean
  justDone: boolean
  original: Original
  /** Can't be read before the site's page is loaded again, or its reader draws it again. */
  needsReload: boolean
}

export type MangaDialog =
  | { kind: "login" }
  | {
      kind: "quota"
      plan: "free" | "pro" | "ultra"
      limitPages: number
      resetAt: string | null
      /** Some pages are left, but not as many as a long strip counts. */
      short: { left: number; needed: number } | null
    }
  | {
      kind: "credit"
      plan: "free" | "pro" | "ultra"
      resetAt: string | null
      /** The account may buy an AI credit pack now. */
      creditPack: boolean
    }

export interface MangaSnapshot {
  /** The button shows: a reading page, and an account the server lets use manga translation. */
  available: boolean
  enabled: boolean
  /** Turning on is under way: the allowance is being asked for. */
  starting: boolean
  hint: boolean
  /** The reader is asked whether the framed pictures are the chapter's pages. */
  asking: boolean
  dialog: MangaDialog | null
  pages: readonly MangaPageView[]
}

/** A picture to translate, and how far that is. */
interface Picture {
  element: MangaPageElement
  /** Of one that the site is still to put in its document: no element shows it. */
  file: LateFile | null
  /** Names the picture `element` shows (`MangaPageLook`). */
  key: string | null
  /** Names the chapter it is of (`chapterOf`). */
  chapter: string
  status: MangaPageStatus
  /** When its turn came before its picture did: it goes when the picture is there. */
  waitingSince: number | null
  startsAt: number | null
  /** The background's request for this page, while one runs, or the page looks for another way. */
  job: string | null
  /**
   * The background asked the server for it: as the reader scrolls on it goes on, unless the server
   * answers that it needs the picture first, or has no room for it.
   */
  sent: boolean
  method: MangaCaptureMethod | null
  attempts: number
  /** It was asked for before the reader had it on screen. */
  askedAhead: boolean
  /** The background left it alone: it is animated, or no page. */
  skipped: boolean
  /** It is no page, and may lie over one. */
  isLayer: boolean
  /**
   * Nothing is done for it ahead of the reader: its picture couldn't be had, where a page has more
   * ways and tries them all, or it is of another size than the pages.
   */
  leftForReader: boolean
  result: MangaPageResult | null
  priority: number | null
  /** Goes up whenever what is being read or drawn for it is no use any more. */
  generation: number
}

/** A page of the site's that shows a picture, and what is laid over it. */
interface Page extends Picture {
  id: string
  overlay: MangaPageOverlay
  /** It has been as large as a page: `isPageSize` takes it for one at any size since. */
  large: boolean
  needsReload: boolean
  prepared: PreparedMangaPage | null
  /** How much of it is in the window, where its reader may still hide it. */
  visibleArea: number
  onScreen: boolean
  near: boolean
  hovered: boolean
  doneAt: number | null
  /** What a canvas known by its pixels showed a second ago, be it the picture of `key` or not. */
  otherKey: string | null
}

/** Nothing done for a picture yet. */
function newPicture(element: MangaPageElement, key: string | null, chapter: string): Picture {
  return {
    element,
    file: null,
    key,
    chapter,
    status: "idle",
    waitingSince: null,
    startsAt: null,
    job: null,
    sent: false,
    method: null,
    attempts: 0,
    askedAhead: false,
    skipped: false,
    isLayer: false,
    leftForReader: false,
    result: null,
    priority: null,
    generation: 0,
  }
}

/** How far a picture is, as it goes from an element that shows it to one that does next. */
function progressOf(picture: Picture) {
  const { startsAt, job, sent, method, attempts, askedAhead, skipped, isLayer, priority } = picture
  // Without a job it is still being read, from the element it leaves.
  const status = picture.status === "working" && job === null ? "idle" : picture.status
  return { status, startsAt, job, sent, method, attempts, askedAhead, skipped, isLayer, priority }
}

/** Whether something was done for a picture that isn't to be done again. Its result is kept apart. */
function isTried(picture: Picture): boolean {
  const { result, job, attempts, skipped, leftForReader, status } = picture
  if (result) return false
  return job !== null || attempts > 0 || skipped || leftForReader || status === "failed"
}

function isOnPage(picture: Picture): picture is Page {
  return "overlay" in picture
}

function isOnScreen(picture: Picture): boolean {
  return isOnPage(picture) && picture.onScreen
}

/** `restore`: it was on as the tab left the last page. `auto`: the site is on the reader's list. */
type TurnOnTrigger = "button" | "popup" | "restore" | "auto"

/** Nobody asked for it on this page: the reader isn't told why it can't, or where no page is. */
function isByItself(trigger: TurnOnTrigger): boolean {
  return trigger === "restore" || trigger === "auto"
}

function isTyping() {
  const active = document.activeElement
  return (
    active instanceof HTMLInputElement ||
    active instanceof HTMLTextAreaElement ||
    (active instanceof HTMLElement && active.isContentEditable)
  )
}

/** How large a picture's file or canvas is: zero until it is there. */
function sizeOf(picture: Picture): Size {
  const own = ownSize(picture.element)
  if (own.width || isOnPage(picture)) return own
  // No element shows it. Once it is translated, its file is let go of.
  return picture.result ?? picture.file ?? own
}

/**
 * Those of `next`, the pictures after `last`, that make up `PAGES_AHEAD` pages of the allowance, by
 * their own sizes: Firefox rounds the size they are shown in, and one of 1 : 3 may count as two.
 */
function takePages<T>(next: T[], size: (picture: T) => Size, last?: MangaPageElement): T[] {
  const sizes = next.slice(0, PAGES_AHEAD).map(size)
  return next.slice(0, picturesForPages(sizes, PAGES_AHEAD, last && ownSize(last)))
}

/** The tokens a page takes, as far as its size is known. */
function tokensOf(picture: Picture): number {
  const { width, height } = sizeOf(picture)
  return width && height ? mangaPageCount(width, height) : 1
}

/** `[loading="lazy"]` in a rule, however it is written. */
const LOADING_TEST = /\[\s*loading\s*(?:[~|^$*]?=[^\]]*)?\]/gi

/** `selector` with each test of `loading` replaced by what it says of a lazy picture. */
function asForLazy(selector: string): string {
  const lazy = document.createElement("img")
  lazy.setAttribute("loading", "lazy")
  return selector.replace(LOADING_TEST, (test) => (lazy.matches(test) ? ":where(*)" : ":not(*)"))
}

/** Which of two pages is read first, as the numbers `sort` takes. */
type ReadingOrder = (a: Element, b: Element) => number

const byDocument: ReadingOrder = (a, b) => {
  if (a === b) return 0
  return a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1
}

/** By where they lie: the upper one first, and of two side by side the left one, or the right one. */
function byPlace(rightToLeft: boolean): ReadingOrder {
  return (a, b) => {
    const [one, other] = [a.getBoundingClientRect(), b.getBoundingClientRect()]
    const shared = Math.min(one.bottom, other.bottom) - Math.max(one.top, other.top)
    if (shared <= Math.min(one.height, other.height) / 2) return one.top - other.top
    return rightToLeft ? other.left - one.left : one.left - other.left
  }
}

/** Whether the site's rule says that the picture at `address` is no page. */
function isIgnored(address: string, { ignoreSources }: MangaSite): boolean {
  return ignoreSources.some((source) => address.includes(source))
}

/** Whether a page lies in the window, by more than its outermost pixel, whether it shows or not. */
function isInWindow(element: MangaPageElement): boolean {
  const { left, right, top, bottom } = element.getBoundingClientRect()
  return right > 1 && left < window.innerWidth - 1 && bottom > 1 && top < window.innerHeight - 1
}

/** Whether a page lies below the window. */
function isBelowWindow(element: MangaPageElement): boolean {
  return element.getBoundingClientRect().top >= window.innerHeight - 1
}

/** Whether a picture is on its way: one that was blocked, as adverts are, never comes. */
function isComing(element: MangaPageElement): boolean {
  return element instanceof HTMLImageElement && !element.complete
}

/**
 * A margin around the window that also counts for the pages of a slider or a pane, which clips
 * them: `scrollMargin`, in browsers that have it. With `rootMargin` too, Chrome and Safari would
 * add the two up.
 */
function margin(size: string): IntersectionObserverInit {
  return "scrollMargin" in IntersectionObserver.prototype
    ? { scrollMargin: size }
    : { rootMargin: size }
}

/**
 * Manga translation on one page: finds the manga pages, by the site's rules or, where none works
 * and the reader said so, by the look of them (./pick-pages.ts), follows the reader through them
 * (the page on screen and the next `PAGES_AHEAD`, as they settle), asks the background for each
 * one's translation, and lays it over the page. React reads it as an external store (`subscribe`,
 * `getSnapshot`).
 */
export class MangaController {
  private config: Config | null = null
  private site: MangaSite | null = null
  private url = ""
  /** The server lets the account use manga translation: until then the page is left alone. */
  private allowed = false
  private accessAsked = false
  /** Once what the server said last has been gone by. */
  private accessAnswered = Promise.resolve()
  private enabled = false
  /**
   * Translations show: while manga translation is on, and once the allowance or the credit ran
   * out, which turns it off but leaves the pages translated till then.
   */
  private showing = false
  private starting = false
  /** What turned it on last, or is turning it on. */
  private trigger: TurnOnTrigger = "restore"
  /** The reader turned it on, and hasn't moved on since. */
  private justTurnedOn = false
  /**
   * Goes up as the reader turns it on, as the credit dialog looks up its offer, and as the browser
   * brings the page back: whatever was still to be answered then is too late.
   */
  private asks = 0
  /**
   * `asks`, while `checkStillOn` waits for its answer. Till then no page is sent by itself, only by
   * a click on Retry: one that is sent may go on, and count, though the answer is that it is off.
   */
  private checking: number | null = null
  private dialog: MangaDialog | null = null
  private hint: "waiting" | "pending" | "shown" | "done" = "waiting"
  private hintTimer: ReturnType<typeof setTimeout> | undefined
  private openedReported = false
  private buttonMounted = false
  private failuresInARow = 0
  /** Those of the failures in a row that came from a picture that couldn't be read. */
  private unreadableInARow = 0
  /** A page's picture could be read here: the site doesn't keep its pictures from extensions. */
  private readable = false
  /** The background was given the very picture a page shows, by its address. */
  private givesByAddress = false
  private restoreChecked = false
  /**
   * The patterns of the reader's list that have the page's address: with one, it starts by itself
   * once pages are found.
   */
  private listedAs: string[] = []
  /**
   * `checkRestore` looked with it there, or manga translation was on: from then on this page stays
   * as the reader has it.
   */
  private listChecked = false
  /**
   * It came on as the site is on the reader's list, and nothing is translated yet: they have seen
   * nothing of it, and no dialog tells them why it goes off again. Nor is it on for the tab, or the
   * next page would start as one of a site they saw it on.
   */
  private unnoticed = false
  /** Tells them after all, once a page shows that was still under way as it went off. */
  private untold: (() => void) | null = null
  /**
   * It came on as the site is on the reader's list, and they haven't stayed on the page yet. None
   * of it is sent before: it may be one of many tabs they only go past.
   */
  private arriving = false

  /** The shapes of addresses (`addressShapes`) whose pages are picked where no rule finds any. */
  private readonly adapted = new Set<string>()
  /** Those of them that this browser keeps, as last read. */
  private kept: readonly string[] = []
  private stopHearingKept: (() => void) | undefined
  /** The shapes of `url`. */
  private shapes: readonly string[] = []
  /** The chapter of `url` (`chapterAddress`). */
  private chapter = ""
  /**
   * The chapters where the reader said no since the document was loaded. A yes in another tab adds
   * their shape to `adapted`, and must start nothing here: they have answered for these. A yes to a
   * question asked here forgets them all (`adapt`).
   */
  private readonly declined = new Set<string>()
  /** The shape of the address the reader is being asked about. */
  private asking: string | null = null
  /** Those the reader said yes to, of an address none of whose pages is translated yet. */
  private unproven: readonly string[] = []
  /** What was picked last, while pages come from there and not from the site's rules. */
  private picked: PickedPages | null = null
  /** The first picture picked, and since when it is. */
  private pickedFirst: { element: MangaPageElement; since: number } | null = null
  /** The pick is the chapter: only more pictures like it are taken from now on. */
  private isSettled = false

  private readonly pages = new Map<MangaPageElement, Page>()
  private ordered: Page[] | null = null
  /** Since when no page is on screen, though one, or a picture still to come, lies in the window. */
  private noneShownSince: number | null = null
  /** The pictures with a `job`, by its id: also sent ones that were let go of. */
  private readonly jobs = new Map<string, Picture>()
  private readonly results = new Map<string, MangaPageResult>()
  /**
   * The pictures of pages to come that no page shows yet, by `keptAs`, and those of pages the reader
   * turned from while they were under way. The page that shows one takes it over (`takeOver`).
   */
  private readonly ahead = new Map<string, Picture>()
  private readonly loaded = new LoadedPictures(() => this.onLoadedAhead())
  private readonly nextPages = new NextPages(() => this.onLoadedAhead())
  private readonly waits = new ReaderWaits(() => this.readerView())
  /**
   * The next pages are looked for past those in the document: there are no more of them than are
   * wanted, or some only have their places there.
   */
  private looksPast = false
  /** The next pages that the site's reader has ready out of the document, as last found. */
  private ready: MangaPageElement[] = []
  /** Where the pictures are that the site is still to put in its document, by the `<img>` of each. */
  private late: ReadonlyMap<MangaPageElement, string> = new Map()
  /** The `<img>`s that the site is still to put a picture in, where nothing tells where it is. */
  private unknownLate: ReadonlySet<MangaPageElement> = new Set()
  /**
   * By `pictureId`, the key by which each picture found ahead of the reader, and each page that
   * `picturesAhead` found them for, was first known, also where the page shows it by another address
   * (`recognize`).
   */
  private readonly firstKeys = new Map<string, string>()
  /** By each address the reader was at (`chapterAddress`), the chapter they read there. */
  private readonly chapterAt = new Map<string, string>()
  /**
   * The pages the reader closed, by `keptAs`: they stay as they are until manga translation
   * turns on again, also when the reader turns away and back.
   */
  private readonly closed = new Set<string>()
  /** The pages the reader turned back to the original, named and kept as the closed ones are. */
  private readonly originals = new Set<string>()
  private originalsHeld = false
  private nextPageId = 0
  private nextJobId = 0
  private readonly session = Math.random().toString(36).slice(2, 10)
  private port: Browser.runtime.Port | null = null

  private mutationObserver: MutationObserver | null = null
  private visibleObserver: IntersectionObserver | null = null
  private nearObserver: IntersectionObserver | null = null
  private resizeObserver: ResizeObserver | null = null
  private scanTimer: ReturnType<typeof setTimeout> | undefined
  private followTimer: ReturnType<typeof setTimeout> | undefined
  private notFoundTimer: ReturnType<typeof setTimeout> | undefined
  private tickTimer: ReturnType<typeof setInterval> | undefined
  private pingTimer: ReturnType<typeof setInterval> | undefined
  private alignFrame: number | null = null
  private trailFrame: number | null = null
  private stirredAt = 0
  private pointerFrame: number | null = null
  private pointer: { x: number; y: number } | null = null
  private listening = false
  private disposed = false

  private snapshot: MangaSnapshot = {
    available: false,
    enabled: false,
    starting: false,
    hint: false,
    asking: false,
    dialog: null,
    pages: [],
  }

  private readonly listeners = new Set<() => void>()

  subscribe = (listener: () => void) => {
    this.listeners.add(listener)
    return () => {
      this.listeners.delete(listener)
    }
  }

  getSnapshot = () => this.snapshot

  private emit() {
    const pages: MangaPageView[] = []
    for (const page of this.orderedPages()) {
      page.overlay.setFramed(this.asking !== null)
      // Here only, with what the page's eye shows: the choice is by name, which two pages may share.
      page.overlay.showOriginal(this.originalOf(page) !== null)
      if (page.status === "idle") {
        page.overlay.setBar("none")
        continue
      }
      const justDone = page.doneAt !== null && Date.now() - page.doneAt < DONE_BAR_MS
      const barOut = page.status !== "done" || page.hovered || justDone
      page.overlay.setBar(barOut ? "out" : "waiting")
      pages.push({
        id: page.id,
        status: page.status,
        startsAt: page.startsAt,
        slot: page.overlay.barSlot,
        barOut,
        justDone,
        original: this.originalOf(page),
        // Without its id, the extension was updated or reloaded since: nothing here reaches it.
        needsReload: page.needsReload || !browser.runtime?.id,
      })
    }
    const available = this.isAvailable()
    this.snapshot = {
      available,
      enabled: this.enabled,
      starting: this.starting,
      hint: this.hint === "shown" && available,
      asking: this.asking !== null,
      dialog: this.dialog,
      pages,
    }
    for (const listener of this.listeners) listener()
    this.maybeScheduleHint()
  }

  private isAvailable() {
    return (
      !!this.site &&
      this.allowed &&
      this.asking === null &&
      (this.pages.size > 0 || Date.now() - this.hadPagesAt < LEFT_AFTER_MS)
    )
  }

  private get targetLanguage() {
    return this.config?.language.targetCode ?? "en"
  }

  // ---------------------------------------------------------------- config and the page

  setConfig(config: Config) {
    if (this.disposed) return
    const previous = this.config
    this.config = config
    this.hearMoves(true)
    if (!previous) {
      this.stopHearingKept = storage.watch(ADAPTED_SITES_KEY, () => void this.recallAdaptedSites())
      void this.recallAdaptedSites()
    }
    if (previous && previous.language.targetCode !== config.language.targetCode) {
      // Every translation is into the old language.
      this.results.clear()
      this.forgetAhead()
      for (const page of this.pages.values()) this.resetPage(page)
    }
    this.resolveSite()
    if (previous?.siteIntros.enabled && !config.siteIntros.enabled && this.hint === "shown") {
      this.hideHint(null)
    }
    this.emit()
    if (this.enabled) this.lookAgain()
  }

  setButtonMounted(mounted: boolean) {
    this.buttonMounted = mounted
    this.maybeScheduleHint()
  }

  private resolveSite() {
    if (!this.config) return
    const { href } = window.location
    this.listedAs = getAutoTranslatePatterns(this.config, href)
    const hasMoved = href !== this.url
    if (hasMoved) {
      // The server may have been out of reach on the last chapter.
      this.accessAsked = false
      // A single-page app went on to a chapter that is on the reader's list, from one that wasn't.
      // A list that changes under a chapter starts nothing there: it may be open in many tabs.
      if (this.listedAs.length > 0 && !this.listChecked) this.restoreChecked = false
    }
    this.url = href
    this.shapes = addressShapes(href)
    this.chapter = chapterAddress(href)
    // What was said of the last address isn't true of this one. A question is about all addresses of
    // its shape: a chapter's next page, and other chapters too.
    if (this.asking === null) {
      if (hasMoved) this.stopAsking()
    } else if (!this.shapes.includes(this.asking) || !isFeatureOn(this.config, "manga")) {
      this.stopAsking()
      this.removePicked()
    }
    const isPicked = this.mayBePicked()
    const site = getMangaSite(this.config, href) ?? (isPicked ? UNRULED_SITE : null)
    const changed =
      (site === null) !== (this.site === null) ||
      (site !== null && this.site !== null && site.imageSelector !== this.site.imageSelector)
    this.site = site
    if (!isPicked) this.forgetPick()
    // Before the server has let the account in: what the site clears from the browser's list till
    // then would never be heard of.
    if (site) {
      this.loaded.watch(site.loadsInOrder)
    } else {
      this.loaded.stop()
      this.nextPages.stop()
    }
    if (!site || !this.allowed) {
      this.stopWatching()
      this.forgetAhead()
      for (const page of [...this.pages.values()]) this.removePage(page)
      this.askAccess()
      return
    }
    if (changed || !this.listening) {
      this.startWatching()
      this.scan()
    }
  }

  /** When a page was last on the page. */
  private hadPagesAt = 0
  private hearingMoves = false

  /**
   * A single-page app's moves, which the host part reports (host/listen.ts), heard on every
   * page: the tick notices them too, but runs on reading pages only, and a reader comes to one
   * from a page that isn't. The browser's Back and Forward, which may bring a page back as it was
   * left. And the reader's going to another tab or window and back.
   */
  private hearMoves(hear: boolean) {
    if (hear === this.hearingMoves) return
    this.hearingMoves = hear
    const change = hear ? "addEventListener" : "removeEventListener"
    window[change](URL_CHANGE_EVENT, this.onMove)
    window[change]("pagehide", this.onPageHide)
    window[change]("pageshow", this.onPageShow)
    window[change]("blur", this.onLeave)
    window[change]("focus", this.onReturn)
    document[change]("visibilitychange", this.onVisibilityChange)
  }

  private onMove = () => {
    if (window.location.href === this.url) return
    this.resolveSite()
    this.emit()
  }

  // While the browser keeps a page it left, the port to the background is of no use: Chrome
  // closes it and tells the page nothing, not even by failing when it is written to, and in
  // Firefox what the background says is lost. So it ends as the page is left.
  private onPageHide = () => this.losePort()

  private onPageShow = (event: Event) => {
    if (!(event as PageTransitionEvent).persisted) return
    // One may have been opened as the page was on its way out.
    this.losePort()
    // Nor did it hear of a site that was kept or forgotten.
    void this.recallAdaptedSites()
    // What was asked of the background before gets no answer either.
    this.asks++
    this.starting = false
    for (const picture of this.everyPicture()) if (picture.status === "working") this.drop(picture)
    this.accessAsked = false
    this.askAccess()
    if (!this.enabled) this.restoreChecked = false
    if (this.pages.size > 0) void this.checkRestore()
    this.emit()
    void this.checkStillOn().then(() => this.awaitStay())
  }

  private startWatching() {
    if (this.listening) return
    this.listening = true
    this.mutationObserver = new MutationObserver(() => {
      const ready = this.ready.filter((element) => !element.isConnected)
      const isTurnedTo = ready.length < this.ready.length
      this.ready = ready
      // Translated before the reader turned to it, a page needs no wait to be found either.
      if (isTurnedTo) this.scan()
      else this.scheduleScan()
      this.stir()
    })
    this.mutationObserver.observe(document.documentElement, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ["src", "srcset", "style", "class", "hidden", "width", "height"],
    })
    this.visibleObserver = new IntersectionObserver(
      (entries) => {
        const moved: Page[] = []
        for (const entry of entries) {
          const page = this.pages.get(entry.target as MangaPageElement)
          if (!page) continue
          const { width, height } = entry.intersectionRect
          // Of a page that lies right beside the window, a hundred-thousandth of a pixel may show.
          const area = width < 1 || height < 1 ? 0 : width * height
          // A page just found further down says so too: the reader didn't move for that.
          if (area === page.visibleArea) continue
          page.visibleArea = area
          moved.push(page)
        }
        this.updateOnScreen()
        // The hidden pages of a stack are near until it comes into the window.
        for (const page of moved) if (!this.isNear(page)) this.applyNear(page)
        if (moved.length > 0) this.awaitStay()
      },
      // The window without its outermost pixel: once less than a hundredth of a page shows, Chrome
      // says no more of it until it is out. One that was turned may stop right at the edge, or
      // with a part of a pixel in the window, and would count as on screen for good.
      { ...margin("-1px"), threshold: [0, 0.01, 0.1, 0.25, 0.5, 0.75, 1] },
    )
    this.nearObserver = new IntersectionObserver((entries) => {
      for (const entry of entries) {
        const page = this.pages.get(entry.target as MangaPageElement)
        if (!page) continue
        page.near = entry.isIntersecting
        this.applyNear(page)
      }
    }, margin("150%"))
    this.resizeObserver = new ResizeObserver(() => this.scheduleAlign())
    document.addEventListener("load", this.onLoad, true)
    document.addEventListener("scroll", this.onScroll, { capture: true, passive: true })
    document.addEventListener(MANGA_CANVAS_DRAWN_EVENT, this.onCanvasDrawn, true)
    document.addEventListener(MANGA_PAGE_READIED_EVENT, this.onPageReadied)
    document.addEventListener("fullscreenchange", this.onFullscreenChange)
    document.addEventListener("pointermove", this.onPointerMove, { passive: true })
    for (const type of STIRRING_EVENTS) document.addEventListener(type, this.stir, true)
    window.addEventListener("resize", this.onResize)
    this.tickTimer = setInterval(() => this.tick(), TICK_MS)
  }

  private stopWatching() {
    if (!this.listening) return
    this.listening = false
    this.mutationObserver?.disconnect()
    this.visibleObserver?.disconnect()
    this.nearObserver?.disconnect()
    this.resizeObserver?.disconnect()
    this.mutationObserver = null
    this.visibleObserver = null
    this.nearObserver = null
    this.resizeObserver = null
    document.removeEventListener("load", this.onLoad, true)
    document.removeEventListener("scroll", this.onScroll, true)
    document.removeEventListener(MANGA_CANVAS_DRAWN_EVENT, this.onCanvasDrawn, true)
    document.removeEventListener(MANGA_PAGE_READIED_EVENT, this.onPageReadied)
    document.removeEventListener("fullscreenchange", this.onFullscreenChange)
    document.removeEventListener("pointermove", this.onPointerMove)
    for (const type of STIRRING_EVENTS) document.removeEventListener(type, this.stir, true)
    window.removeEventListener("resize", this.onResize)
    clearInterval(this.tickTimer)
    clearTimeout(this.scanTimer)
    // A scan waiting here would otherwise keep `scheduleScan` from ever scheduling another.
    this.scanTimer = undefined
    clearTimeout(this.followTimer)
    this.followTimer = undefined
    if (this.trailFrame !== null) cancelAnimationFrame(this.trailFrame)
    this.trailFrame = null
  }

  private onLoad = (event: Event) => {
    const image = event.target
    if (!(image instanceof HTMLImageElement)) return
    this.scheduleScan()
    const page = this.pageWith(image)
    if (page) this.onPicture(page)
    else this.onLoadedAhead()
  }

  /** A picture that may be one of the next pages has loaded, or another page may be asked for. */
  private onLoadedAhead() {
    if (!this.looksPast) return
    // Or it is on the page that comes in now. Until a scan finds that page, the picture counts as
    // one the site shows besides, and what is under way for it would be let go of.
    this.scan()
    this.lookAgain()
  }

  private onPageReadied = () => this.onLoadedAhead()

  private onScroll = () => this.scheduleAlign(true)

  private onResize = () => this.scheduleAlign()

  private onFullscreenChange = () => this.scheduleAlign()

  private onCanvasDrawn = (event: Event) => {
    const canvas = event.composedPath()[0]
    if (!(canvas instanceof HTMLCanvasElement)) return
    const page = this.pages.get(canvas)
    if (page) this.onPicture(page)
    else this.scheduleScan()
  }

  /** A page's picture came or went, or its reader put another page there, or the rest of this one. */
  private onPicture(page: Page) {
    const look = lookAtPage(page.element)
    const key = look ? look.key : pageKey(page.element)
    // A canvas can be without a name (`MangaPageLook`): drawn on again, it may be another page, to
    // be tried in its turn until it is clear that the site has none that can be read.
    const unnamed = key === null && page.status === "failed" && !this.readable
    if (key !== page.key || unnamed) {
      const turned = page.key !== null || unnamed
      this.setAside(page)
      this.resetPage(page)
      page.key = key
      page.chapter = this.chapterOf(key)
      this.loaded.pass(key)
      this.emit()
      // The reader has to stay on a page they turned to as on one they scrolled to.
      if (turned) this.awaitStay()
    }
    if (!look) return
    // Those ahead wait for a page on screen only until its picture is there.
    page.waitingSince = null
    this.recognize(page)
    if (!this.showing || !this.isUntried(page)) return
    this.showKept(page)
    // Also where it is translated by now: the next ones are looked for from a page that shows.
    this.lookAgain()
  }

  /**
   * A canvas known by its pixels may show another page now: where no recorder is, nothing else
   * tells of it. One that never rests, being animated, stays the page it was; one that is blank
   * for a moment may only be cleared.
   */
  private lookForRedraw(page: Page) {
    if (!page.key?.startsWith(PRINT_KEY)) return
    const key = lookAtPage(page.element)?.key ?? null
    if (key !== null && key !== page.key && key === page.otherKey) this.onPicture(page)
    page.otherKey = key
  }

  private onPointerMove = (event: PointerEvent) => {
    this.pointer = { x: event.clientX, y: event.clientY }
    if (this.pointerFrame !== null) return
    this.pointerFrame = requestAnimationFrame(() => {
      this.pointerFrame = null
      this.updateHover()
    })
  }

  private updateHover() {
    if (!this.pointer) return
    let changed = false
    for (const page of this.pages.values()) {
      if (page.status !== "done") {
        if (page.hovered) {
          page.hovered = false
          changed = true
        }
        continue
      }
      const rect = page.overlay.screenRect
      const hovered =
        !!rect &&
        this.pointer.x >= rect.left &&
        this.pointer.x <= rect.right &&
        this.pointer.y >= rect.top &&
        this.pointer.y <= rect.bottom
      if (hovered !== page.hovered) {
        page.hovered = hovered
        changed = true
      }
    }
    if (changed) this.emit()
  }

  private scheduleScan() {
    if (this.scanTimer !== undefined) return
    this.scanTimer = setTimeout(() => {
      this.scanTimer = undefined
      this.scan()
    }, 250)
  }

  /** Overlays put over their pages on the next frame; `scrolled` when nothing else moved those. */
  private scheduleAlign(scrolled = false) {
    this.alignAll ||= !scrolled
    if (this.alignFrame !== null) return
    this.alignFrame = requestAnimationFrame(() => {
      this.alignFrame = null
      const all = this.alignAll
      this.alignAll = false
      for (const page of this.laidOver()) {
        if (all) page.overlay.align()
        else page.overlay.followScroll()
      }
    })
  }

  private alignAll = false

  /** The pages near the screen that have something over them. */
  private laidOver(): Page[] {
    return [...this.pages.values()].filter(
      (page) =>
        this.isNear(page) &&
        (page.overlay.hasResult || page.status !== "idle" || this.asking !== null),
    )
  }

  /**
   * Near the screen, and no page that its reader hides there: one that stacks its pages has all
   * of them near. Of those only the next ones count.
   */
  private isNear(page: Page) {
    return page.near && (page.visibleArea === 0 || page.onScreen || page.priority !== null)
  }

  /** Which pages the reader sees: of pages stacked in one place, the one that shows. */
  private updateOnScreen() {
    const pages = [...this.pages.values()]
    const inWindow = pages.filter((page) => page.visibleArea > 0 && isShown(page.element))
    // One that turned out to have no picture may be a layer over the page too. A page without
    // text is none: the page under it doesn't show.
    const opaque = inWindow.filter(({ waitingSince, isLayer }) => waitingSince === null && !isLayer)
    const covered = coveredPages(
      inWindow.map(({ element }) => element),
      new Set(opaque.map(({ element }) => element)),
      this.site?.curtain ? [...document.querySelectorAll(this.site.curtain)] : [],
    )
    let turned = false
    for (const page of pages) {
      page.overlay.setCovered(covered.has(page.element))
      const onScreen = inWindow.includes(page) && !covered.has(page.element)
      if (onScreen === page.onScreen) continue
      page.onScreen = onScreen
      turned = true
      this.applyNear(page)
    }
    if (turned) this.awaitStay()
  }

  /**
   * Something changed that may move pages: a style, a class, a transition. A reader that turns
   * or zooms its pages with CSS transforms does it without a scroll or a resize, and says
   * nothing as they go, so the overlays go with them frame by frame until they are still.
   */
  private stir = () => {
    this.stirredAt = Date.now()
    if (this.trailFrame !== null) return
    this.scheduleAlign()
    this.trailFrame = requestAnimationFrame(this.trail)
  }

  private trail = () => {
    this.trailFrame = null
    this.updateOnScreen()
    for (const page of this.laidOver()) {
      if (page.overlay.trail()) this.stirredAt = Date.now()
    }
    if (Date.now() - this.stirredAt < STILL_MS) {
      this.trailFrame = requestAnimationFrame(this.trail)
    } else {
      this.scheduleAlign()
    }
  }

  /** Every second: the URL a single-page app moved to, and overlays the page moved. */
  private tick() {
    if (window.location.href !== this.url) {
      this.resolveSite()
      this.emit()
    }
    if (this.pages.size === 0) {
      // A reader may open its pages with nothing but a change of size.
      this.scan()
      if (!this.isAvailable()) {
        // The reader left the chapter, and won't see the pages under way.
        this.forgetAhead()
        if (this.snapshot.available) this.emit()
      }
    }
    this.updateOnScreen()
    for (const page of this.laidOver()) page.overlay.align(true)
    // Nothing else tells of some canvases that they are drawn, nor when `MAX_HOLD_MS` is over.
    const isWaiting = this.everyPicture().some(({ waitingSince }) => waitingSince !== null)
    if (isWaiting || this.noneShownSince !== null) this.lookAgain()
    if (this.showing) {
      for (const page of this.pages.values()) if (page.onScreen) this.lookForRedraw(page)
    }
    if (this.snapshot.pages.some((view) => view.status === "done" && view.barOut)) {
      // A finished bar's time is up.
      this.emit()
    }
  }

  /** Looks for the pages (`findPages`): new ones are added, and gone ones removed. */
  private scan() {
    const site = this.site
    // A page is given to the observers as it is added, and only then: added without them, it would
    // never count as on screen.
    if (!site || !this.listening) return
    if (this.pages.size > 0) this.hadPagesAt = Date.now()
    let found = this.findPages(site)
    // A rule may go by a picture's neighbours (`:only-child`), and its translation is one.
    const crowded = [...this.pages.values()].filter(
      ({ element, overlay }) =>
        !found.has(element) && this.isCandidate(element, site) && overlay.leavePicture(),
    )
    if (crowded.length > 0) found = this.findPages(site)
    const large = new Set([...found].filter((element) => this.isPageSize(element)))
    // Nothing here is a page: this is the series' own page, say, which a single-page app may have
    // gone back to from a chapter.
    if (large.size === 0) found.clear()
    let changed = false
    let turned = false
    for (const page of [...this.pages.values()]) {
      if (!found.has(page.element)) {
        turned ||= page.onScreen
        this.setAside(page)
        this.removePage(page)
        changed = true
      }
    }
    for (const element of found) {
      let page = this.pages.get(element)
      if (!page) {
        page = this.addPage(element)
        // Translated before the reader turned to it, it needs no wait for them to stay.
        const isNamed = page.key !== null && isLoaded(element)
        if (isNamed) this.recognize(page)
        if (this.showing && isNamed && this.isUntried(page)) this.showKept(page)
        changed = true
      } else if (!(element instanceof HTMLCanvasElement) && pageKey(element) !== page.key) {
        // Another page's picture, still loading: a loaded one has told.
        this.onPicture(page)
      }
      page.large = large.has(element)
    }
    if (large.size > 0) this.pageSizes = [...large].map((page) => page.getBoundingClientRect())
    if (changed) {
      this.ordered = null
      if (this.pages.size > 0) {
        toastManager.close(MANGA_TOAST_IDS.notFound)
        void this.checkRestore()
      }
      this.emit()
      // Many sites add and swap pages as the reader goes past them: that hurries nothing.
      if (turned || this.followTimer === undefined) this.awaitStay()
    }
    // The site's rule found them after all.
    if (this.asking !== null && this.picked === null) this.goAhead()
    this.updateOnScreen()
  }

  /** All that may be pages of the chapter once they are loaded, whether they are or not. */
  private pointedAt(site: MangaSite): MangaPageElement[] {
    if (!this.picked) return this.ruledPictures(site)
    return [...new Set([...this.pages.keys(), ...pointedAtIn(this.picked)])]
  }

  /** All that the site's rules point at, in the document's order, whether it is a page or not. */
  private ruledPictures(site: MangaSite): MangaPageElement[] {
    const pointed = new Set<MangaPageElement>()
    // A picture loaded early (`hurryPictures`) is found as it was while it was lazy.
    const selector = `${site.imageSelector},${asForLazy(site.imageSelector)}`
    for (const element of document.querySelectorAll<HTMLElement>(selector)) {
      if (!element.matches(site.imageSelector) && !wasHurried(element)) continue
      const isPage = site.strips || element.matches("img, canvas")
      const pages = isPage ? [element] : element.querySelectorAll<HTMLElement>("img, canvas")
      for (const page of pages) pointed.add(page)
    }
    return [...pointed]
  }

  private findPages(site: MangaSite): Set<MangaPageElement> {
    const pointedAt = this.ruledPictures(site).filter((element) => this.isCandidate(element, site))
    const ruled = withoutCovers(new Set(pointedAt), (picture) => this.isPageSize(picture))
    // The pages that a rule says are drawn or cut aren't pictures to pick, there yet or not.
    const mayPick = !site.canvas && !site.strips && this.mayBePicked() && !this.isDeclined()
    if (!mayPick || [...ruled].some((picture) => this.isPageSize(picture))) {
      this.forgetPick()
      return ruled
    }
    return this.pickPages(site)
  }

  /**
   * Whether the address is one whose pages are picked where the site's rules find none. It is true
   * as well where the reader said no on a site that is kept: what picks has to ask `isDeclined` too.
   */
  private mayBePicked(): boolean {
    if (!this.config || !isFeatureOn(this.config, "manga")) return false
    return this.hasAdaptedShape() || this.asking !== null
  }

  /**
   * The reader said no to what would be picked here. On a site that is kept the page is watched all
   * the same: only the tick notices a single-page app that goes on to another chapter by nothing but
   * the parameters of its address (host/listen.ts).
   */
  private isDeclined(): boolean {
    return this.asking === null && this.declined.has(this.chapter)
  }

  /** The reader said of this address, or of one like it, that what was picked are its pages. */
  private hasAdaptedShape(): boolean {
    return this.shapes.some((shape) => this.adapted.has(shape))
  }

  /** `hasAdaptedShape`, and the reader didn't say no to this very chapter. */
  private isAdapted(): boolean {
    return this.hasAdaptedShape() && !this.declined.has(this.chapter)
  }

  private forgetPick() {
    this.picked = null
    this.pickedFirst = null
    this.isSettled = false
  }

  /**
   * The pages picked from the page itself. While the reader is asked whether they are the pages,
   * all that is picked, for them to see. Later, only more like those; and where there were none
   * for a while, as a chapter opens, nothing until the pick has settled.
   */
  private pickPages(site: MangaSite): Set<MangaPageElement> {
    // A single-page app opens a chapter without loading a new page.
    if (this.pages.size === 0 && Date.now() - this.hadPagesAt >= LEFT_AFTER_MS) {
      this.isSettled = false
    }
    if (this.asking !== null) {
      this.picked = pickMangaPages()
      return new Set(this.picked.strips ? [] : this.picked.pages)
    }
    if (!this.isSettled) {
      const picked = pickChapter()
      this.picked = picked
      if (!picked || picked.strips) return new Set()
      const element = picked.pages[0]!
      if (this.pickedFirst?.element !== element) this.pickedFirst = { element, since: Date.now() }
      const hasStayed = Date.now() - this.pickedFirst.since >= PICK_SETTLES_MS
      if (!hasStayed || document.readyState !== "complete") return new Set()
      this.isSettled = true
      return new Set(picked.pages)
    }
    this.picked = pickMangaPages(this.pageSizes)
    const known = [...this.pages.keys()].filter((element) => this.isCandidate(element, site))
    return new Set(withoutDoubles([...new Set([...known, ...this.picked.pages])]))
  }

  /** How large the site showed its pages when it was last looked at. */
  private pageSizes: DOMRect[] = []

  /**
   * Whether a picture is as large as a page: one to read, or one that was before its reader made
   * it smaller, or the next one of a reader that has a new element for each (`isNextPageSize`).
   */
  private isPageSize(picture: MangaPageElement): boolean {
    if (this.pages.get(picture)?.large || isReadingSize(picture)) return true
    const shown = picture.getBoundingClientRect()
    return this.pageSizes.some((page) => isNextPageSize(shown, page))
  }

  private isCandidate(element: MangaPageElement, site: MangaSite) {
    if (!element.isConnected) return false
    if (element instanceof HTMLImageElement && this.isStandIn(element, site)) return false
    const rect = element.getBoundingClientRect()
    return rect.width >= MIN_DISPLAY_PX && rect.height >= MIN_DISPLAY_PX
  }

  /** Whether an `<img>` shows nothing, or something that no page is: what a site has there till then. */
  private isStandIn(image: HTMLImageElement, site: MangaSite) {
    const address = imageAddress(image)
    if (!address || isIgnored(address, site)) return true
    return image.complete && image.naturalWidth > 0 && image.naturalWidth < 100
  }

  private addPage(element: MangaPageElement): Page {
    const key = shownKey(element)
    const page: Page = {
      ...newPicture(element, key, this.chapterOf(key)),
      id: `${this.session}-${this.nextPageId++}`,
      overlay: new MangaPageOverlay(
        element,
        (over) => over instanceof HTMLElement && !!this.pages.get(over)?.isLayer,
        this.site?.holder,
      ),
      large: false,
      needsReload: false,
      prepared: null,
      visibleArea: 0,
      onScreen: false,
      near: false,
      hovered: false,
      doneAt: null,
      otherKey: null,
    }
    this.pages.set(element, page)
    this.loaded.pass(page.key)
    this.visibleObserver?.observe(element)
    this.nearObserver?.observe(element)
    this.resizeObserver?.observe(element)
    return page
  }

  private removePage(page: Page) {
    this.cancelJob(page, true)
    // Its picture may still be being read, to be sent then.
    page.generation++
    this.visibleObserver?.unobserve(page.element)
    this.nearObserver?.unobserve(page.element)
    this.resizeObserver?.unobserve(page.element)
    if (page.prepared) releaseMangaPage(page.prepared)
    page.overlay.destroy()
    this.pages.delete(page.element)
    this.ordered = null
  }

  /** The page shows something else now: nothing of what was done for it applies. */
  private resetPage(page: Page) {
    this.cancelJob(page, true)
    page.generation++
    page.status = "idle"
    page.waitingSince = null
    page.startsAt = null
    page.attempts = 0
    page.askedAhead = false
    page.skipped = false
    page.isLayer = false
    page.needsReload = false
    page.result = null
    page.doneAt = null
    // It had no name to be known by, so it can't be told whether this is it again.
    this.closed.delete(page.id)
    this.originals.delete(page.id)
    if (page.prepared) releaseMangaPage(page.prepared)
    page.prepared = null
    page.overlay.setResult(null)
  }

  /** How the site has its pages read: in the document's order, or by where they lie. */
  private readingOrder(): ReadingOrder {
    const rightToLeft = this.site?.rightToLeft
    return rightToLeft ? byPlace(document.querySelector(rightToLeft) !== null) : byDocument
  }

  /** The pages as they are read, but for those the site took out or hid, until a scan removes them. */
  private orderedPages(): Page[] {
    if (!this.ordered) {
      const order = this.readingOrder()
      this.ordered = [...this.pages.values()]
        .filter(({ element }) => element.getBoundingClientRect().width > 0)
        .sort((a, b) => order(a.element, b.element))
    }
    return this.ordered
  }

  // ---------------------------------------------------------------- access, turning on and off

  /**
   * Asked once the reader looks at the page: Chrome may render the next chapter before they go to
   * it, if they ever do. Until then nothing of it is sent, and the hint would show to nobody.
   */
  private askAccess() {
    if (this.accessAsked || !this.site || document.visibilityState !== "visible") return
    this.accessAsked = true
    this.accessAnswered = sendMessage("getMangaAccess", {})
      .catch(() => this.allowed)
      .then((allowed) => this.setAllowed(allowed))
  }

  // The reader may log in on another tab, or in a window beside this one: asked again as they
  // come back, or they would have to load the page again to find the button.
  private onLeave = () => {
    this.accessAsked = false
  }

  private onReturn = () => this.askAccess()

  private setAllowed(allowed: boolean) {
    if (this.disposed) return
    if (!allowed) {
      this.turnOff("ended")
      this.stopAsking()
    }
    this.allowed = allowed
    this.resolveSite()
    this.emit()
  }

  private rememberForTab(kind: MangaTabChange["kind"]) {
    const { listedAs } = this
    const host = window.location.hostname
    void sendMessage("changeMangaTabMemory", { kind, host, listedAs }).catch(() => {})
  }

  /**
   * A chapter starts translated where manga translation is on in the tab for its site, and on the
   * sites of the reader's list, but for those they turned it off on in this tab.
   */
  private async checkRestore() {
    if (this.restoreChecked || this.enabled) return
    // The reader is only asked yet whether these are pages: turned on now, it would stay on after a no.
    if (this.asking !== null) return
    this.restoreChecked = true
    this.listChecked ||= this.listedAs.length > 0
    const memory = await sendMessage("getMangaTabMemory").catch(() => null)
    if (!memory || memory.ranOut || this.enabled) return
    const { listedAs } = this
    if (memory.on === window.location.hostname) await this.turnOn("restore")
    else if (listedAs.length > 0 && !isOffInMangaTab(memory, listedAs)) await this.turnOn("auto")
  }

  /** The browser brought the page back on, as it was: it may have gone off since, on a later one. */
  private async checkStillOn() {
    if (!this.enabled) return
    const { asks } = this
    this.checking = asks
    const memory = await sendMessage("getMangaTabMemory").catch(() => null)
    const { listedAs } = this
    const wentOff =
      memory !== null &&
      (isOffInMangaTab(memory, listedAs) || !(memory.on || memory.ranOut || listedAs.length > 0))
    let ranOut = memory?.ranOut ?? false
    if (memory && !wentOff && !ranOut) {
      // It stays on in the tab with no page of the allowance left (`onFailure`).
      const prepared = await sendMessage("fetchMangaUsage").catch(() => null)
      ranOut = prepared?.kind === "ok" && prepared.usage.remainingPages <= 0
    }
    if (asks !== this.asks) return
    this.checking = null
    if (wentOff) this.turnOff()
    else if (ranOut) this.runOut()
  }

  /** The manga button. */
  onButtonClick() {
    if (this.hint === "shown") {
      this.hideHint("open")
    } else if (!this.openedReported) {
      this.openedReported = true
      this.hint = "done"
      clearTimeout(this.hintTimer)
      void sendMessage("markSiteIntroOpened", { introId: "manga" }).catch(() => {})
    }
    if (this.enabled) {
      this.turnOff("off")
      return
    }
    void this.turnOn("button")
  }

  async turnOn(trigger: TurnOnTrigger) {
    if (this.enabled || !this.site || !this.allowed) return
    // It may be turning on by itself: a reader who clicks meanwhile is told what comes of it.
    if (!this.starting || !isByItself(trigger)) this.trigger = trigger
    if (this.starting) return
    const ask = ++this.asks
    const askedAt = performance.now()
    this.starting = true
    this.untold = null
    this.emit()
    let prepared: MangaPrepareResult
    try {
      prepared = await sendMessage("fetchMangaUsage")
    } catch {
      prepared = { kind: "unknown" }
    }
    if (this.disposed || ask !== this.asks) return
    this.starting = false
    // The reader may have left the reading page meanwhile, or the server no longer lets them in.
    if (!this.site || !this.allowed) {
      this.emit()
      return
    }
    switch (prepared.kind) {
      case "signedOut":
        if (!isByItself(this.trigger)) this.openDialog({ kind: "login" })
        this.emit()
        return
      case "restricted":
        this.setAllowed(false)
        return
      case "ok":
        if (prepared.usage.remainingPages <= 0) {
          if (!isByItself(this.trigger)) this.openQuotaDialog(prepared.usage, null)
          this.emit()
          return
        }
        break
      default:
        break
    }
    this.enabled = true
    this.restoreChecked = true
    this.listChecked = true
    this.unnoticed = this.trigger === "auto"
    this.arriving = this.trigger === "auto"
    // Turned on from the popup: the hint would still say to click the button, which turns it off.
    this.hideHint(null)
    this.showing = true
    this.failuresInARow = 0
    this.unreadableInARow = 0
    this.closed.clear()
    this.originals.clear()
    for (const picture of this.everyPicture()) {
      // Sent before it went off, and still under way.
      if (picture.job) picture.status = "working"
    }
    if (!this.unnoticed) this.rememberForTab("on")
    this.applyCachedResults()
    this.emit()
    if (!isByItself(this.trigger)) this.armNotFound()
    if (this.arriving) this.awaitStay()
    else this.followNow()
    this.justTurnedOn = !isByItself(this.trigger)
    this.waits.start(askedAt)
  }

  /** There is a translation for the reader now, or they ask for one. */
  private notice() {
    if (!this.unnoticed) return
    this.unnoticed = false
    if (this.enabled) this.rememberForTab("on")
    else this.untold?.()
  }

  /** Says why it went off, to a reader who has seen something of it. */
  private explain(open: () => void) {
    if (this.unnoticed) this.untold = open
    else open()
  }

  /**
   * Back to the site's own pages: what wasn't sent won't be; results are kept for later. The tab
   * remembers `change`, or without one what it did.
   */
  turnOff(change?: "off" | "ended") {
    if (!this.showing) return
    this.goOff()
    this.showing = false
    if (change) this.rememberForTab(change)
    for (const page of this.pages.values()) {
      this.cancelJob(page, false)
      page.generation++
      page.status = "idle"
      page.waitingSince = null
      page.startsAt = null
      page.attempts = 0
      page.overlay.setResult(null)
      if (page.prepared) releaseMangaPage(page.prepared)
      page.prepared = null
    }
    for (const [key, picture] of this.ahead) {
      if (picture.sent) this.letGo(picture)
      else this.forget(key, picture)
    }
    this.emit()
  }

  /**
   * The allowance or the credit ran out: the button goes back to off, to ask again on a click,
   * for a reader who upgraded or whose month began anew. The pages translated so far stay, and
   * so do those the server is working on, which may still come and be charged for; the others go
   * back to the site's own.
   */
  private runOut() {
    this.goOff()
    for (const picture of this.everyPicture()) if (picture.status !== "done") this.letGo(picture)
    this.emit()
  }

  private goOff() {
    this.enabled = false
    this.waits.stop()
    clearTimeout(this.followTimer)
    this.followTimer = undefined
    clearTimeout(this.notFoundTimer)
    toastManager.close(MANGA_TOAST_IDS.notFound)
  }

  private armNotFound() {
    clearTimeout(this.notFoundTimer)
    this.notFoundTimer = setTimeout(() => {
      if (!this.enabled || !this.site || this.pages.size > 0) return
      if (this.picked && !this.picked.strips && !this.isSettled) {
        // There are some, which are still to settle: the page loads.
        this.armNotFound()
        return
      }
      toastManager.add({
        id: MANGA_TOAST_IDS.notFound,
        type: "warning",
        title: i18n.t("manga.toast.notFound.title"),
        description: i18n.t("manga.toast.notFound.description"),
      })
    }, NOT_FOUND_AFTER_MS)
  }

  /** The site keeps its pictures from extensions: manga translation goes off here. */
  private blocked(status: number | null) {
    if (!this.enabled) return
    const ruleId = this.site?.ruleIds[0]
    this.turnOff("off")
    if (this.picked) {
      this.reportAdaptation("blocked")
      this.undoAdaptation()
    }
    toastManager.add({
      id: MANGA_TOAST_IDS.blocked,
      type: "error",
      title: i18n.t("manga.toast.blocked.title"),
      description: i18n.t("manga.toast.blocked.description"),
    })
    if (ruleId) void sendMessage("reportMangaBlocked", { ruleId, status }).catch(() => {})
  }

  private stopForFailures() {
    this.turnOff()
    toastManager.add({
      id: MANGA_TOAST_IDS.unavailable,
      type: "error",
      title: i18n.t("manga.toast.unavailable.title"),
      description: i18n.t("manga.toast.unavailable.description"),
    })
  }

  private openDialog(dialog: MangaDialog) {
    // The side UI isn't drawn over a fullscreen reader.
    if (document.fullscreenElement) void document.exitFullscreen().catch(() => {})
    this.dialog = dialog
    this.emit()
  }

  private openQuotaDialog(
    usage: Pick<MangaUsage, "plan" | "limitPages" | "resetAt" | "pools">,
    short: { left: number; needed: number } | null,
  ) {
    // The dialog says what the plan has, and the totals count given pages too.
    const { limitPages, resetAt } = usage.pools?.find((pool) => pool.source === "plan") ?? usage
    this.openDialog({ kind: "quota", plan: usage.plan, limitPages, resetAt, short })
  }

  /** Offers what every Built-in AI feature does then: a bigger plan, or a credit pack. */
  private async openCreditDialog(resetAt: string | null) {
    const ask = ++this.asks
    this.emit()
    const plan = (await getBuiltInAiUpgradePlan())?.plan ?? "ultra"
    const creditPack = plan !== "free" && (await canBuyCreditPack("aiCredit"))
    // The reader may have turned it on again meanwhile.
    if (this.disposed || ask !== this.asks) return
    this.openDialog({ kind: "credit", plan, resetAt, creditPack })
  }

  closeDialog() {
    this.dialog = null
    this.emit()
  }

  // ---------------------------------------------------------------- the hint

  private onVisibilityChange = () => {
    if (document.visibilityState === "visible") this.onReturn()
    else this.onLeave()
    if (this.arriving) this.awaitStay()
    // In a tab behind nobody sees the hint, and its time waits.
    if (this.hint === "shown") this.timeHint()
  }

  private maybeScheduleHint() {
    if (
      this.hint !== "waiting" ||
      document.visibilityState !== "visible" ||
      !this.snapshot.available ||
      this.snapshot.enabled ||
      !this.buttonMounted ||
      // Its event says which site it showed on, and the reader knows the button already.
      this.isAdapted() ||
      !this.config?.siteIntros.enabled
    ) {
      return
    }
    this.hint = "pending"
    this.hintTimer = setTimeout(() => {
      if (
        document.visibilityState !== "visible" ||
        !this.snapshot.available ||
        // The button may only be staying (`LEFT_AFTER_MS`).
        this.pages.size === 0 ||
        this.enabled ||
        !this.buttonMounted ||
        isTyping() ||
        document.fullscreenElement
      ) {
        this.hint = "waiting"
        return
      }
      void sendMessage("claimSiteIntro", { introId: "manga" })
        .catch(() => false)
        .then((granted) => {
          if (!granted || this.hint !== "pending") {
            if (this.hint === "pending") this.hint = "done"
            return
          }
          this.hint = "shown"
          this.emit()
          this.timeHint()
        })
    }, HINT_DELAY_MS)
  }

  private timeHint() {
    clearTimeout(this.hintTimer)
    if (document.visibilityState !== "visible") return
    this.hintTimer = setTimeout(() => this.hideHint(null), HINT_SHOWN_MS)
  }

  /** `close`: its × or Escape; `open`: the button was clicked; null: it goes by itself. */
  hideHint(action: "close" | "open" | null) {
    if (this.hint !== "shown") return
    clearTimeout(this.hintTimer)
    this.hint = "done"
    this.openedReported ||= action === "open"
    if (action)
      void sendMessage("reportSiteIntroAction", { introId: "manga", action }).catch(() => {})
    this.emit()
  }

  // ---------------------------------------------------------------- following the reader

  /** The reader moved: they are followed once they stay. */
  private awaitStay() {
    clearTimeout(this.followTimer)
    this.followTimer = undefined
    if (!this.showing || (this.arriving && document.visibilityState !== "visible")) return
    this.followTimer = setTimeout(() => this.followNow(), DWELL_MS)
  }

  private followNow() {
    clearTimeout(this.followTimer)
    this.followTimer = undefined
    this.justTurnedOn = false
    this.arriving = false
    this.follow()
  }

  /** Something else than the reader changed, such as a picture that came. */
  private lookAgain() {
    // On the move, the reader is followed once they stay.
    if (this.followTimer === undefined) this.follow()
  }

  /** What to translate now, by priority: the page on screen 0, others on screen 1, then ahead. */
  private wantedPages(): Map<Picture, number> {
    const wanted = new Map<Picture, number>()
    const ordered = this.orderedPages().filter((page) => !page.skipped)
    const onScreen = ordered.filter((page) => page.onScreen)
    // The browser may tell that a picture is there before its `load` does (`onPicture`).
    for (const page of onScreen) this.recognize(page)
    const order = this.readingOrder()
    let next: number
    let isToCome: (element: MangaPageElement) => boolean
    if (onScreen.length > 0) {
      this.noneShownSince = null
      let current = onScreen[0]!
      for (const page of onScreen) if (page.visibleArea > current.visibleArea) current = page
      for (const page of onScreen) {
        // Its picture may be under way from before, and isn't there on the page yet.
        const late = this.latePicture(page.element)
        wanted.set(late && !late.leftForReader ? late : page, page === current ? 0 : 1)
      }
      const { element: at } = onScreen.at(-1)!
      isToCome = (element) => order(element, at) > 0
      next = ordered.indexOf(onScreen.at(-1)!) + 1
    } else {
      const at = this.pictureInWindow()
      // In a reader that goes sideways, or has its whole chapter in one place, none is below the
      // window, and the pages the reader passed are as high up as the others.
      isToCome = (element) =>
        element === at || isBelowWindow(element) || (!!at && order(element, at) > 0)
      // One in the window that isn't on screen will be, and goes first then: the browser hasn't
      // told of it yet, or the site fades it in once its picture is there, if that ever comes. One
      // that is still loading may be too small for a page until then.
      const areToShow = [...ordered.map(({ element }) => element), ...this.late.keys()]
      const isToShow = areToShow.some(isInWindow) || (!!at && isComing(at))
      this.noneShownSince = isToShow ? (this.noneShownSince ?? Date.now()) : null
      if (this.noneShownSince !== null && Date.now() - this.noneShownSince < MAX_HOLD_MS) {
        // What is under way for the places there, and those after them, goes on.
        const underWay = this.withLate([], isToCome).filter(({ job }) => job !== null)
        return new Map(underWay.map((picture, index) => [picture, 2 + index]))
      }
      next = ordered.findIndex(({ element }) => isToCome(element) && !isInWindow(element))
      if (next === -1) next = ordered.length
    }
    const last = onScreen.at(-1)?.element
    const toCome = this.withLate(ordered.slice(next), isToCome)
    const seen = this.orderedPages().filter((page) => page.onScreen)
    const areFew = seen.length > 0 && takePages(toCome, sizeOf, last).length === toCome.length
    if (areFew) {
      const found = this.picturesAhead([...seen, ...ordered.slice(next)])
      // The site may have loaded one besides that it is still to put in its place.
      toCome.push(...found.filter((picture) => !toCome.includes(picture)))
    }
    this.looksPast = areFew || !toCome.every(isOnPage)
    takePages(toCome, sizeOf, last).forEach((picture, index) => wanted.set(picture, 2 + index))
    return wanted
  }

  /**
   * Where the reader is while no page shows: at a place that the site is still to fill, or at a
   * picture that is no page, such as an advert. Where the whole chapter lies in one place, it is the
   * one that the site doesn't hide.
   */
  private pictureInWindow(): MangaPageElement | undefined {
    if (!this.site) return undefined
    const there = this.pointedAt(this.site).filter(isInWindow).sort(this.readingOrder())
    return there.find(isShown) ?? there[0]
  }

  /** The pages that show their own picture, and no placeholder. */
  private shownPages(): MangaPageElement[] {
    return [...this.pages.keys()].filter((page) => isLoaded(page) && pageKey(page) !== null)
  }

  /** Finds the pictures that the site is still to put in its document (./late-pictures.ts). */
  private findLate() {
    const { site } = this
    const late = new Map<MangaPageElement, string>()
    const unknownLate = new Set<MangaPageElement>()
    this.late = late
    this.unknownLate = unknownLate
    if (!site || !this.enabled) return
    const areImages = [...this.pages.keys()].every((page) => page instanceof HTMLImageElement)
    // Where pages are drawn or cut, an `<img>` that is still to come is an advert after the last.
    if (site.canvas || site.strips || !areImages) return
    const shown = this.shownPages() as HTMLImageElement[]
    // An advert among the pages, or a cover under them, leads elsewhere than they do.
    const links = new Set([null, ...shown.map(linkedPage)])
    const places = this.pointedAt(site).filter(
      (element): element is HTMLImageElement =>
        element instanceof HTMLImageElement &&
        !shown.includes(element) &&
        // One the site hides may be a copy of another, or for another way to read.
        isLaidOut(element) &&
        links.has(linkedPage(element)),
    )
    const addresses = lateAddresses(places, shown)
    for (const place of places) {
      // Before a page shows, nothing tells yet which of them have their address in an attribute.
      if (shown.length === 0 || addresses.has(place)) continue
      if (pageKey(place) === null || this.isStandIn(place, site)) unknownLate.add(place)
    }
    // Some servers give another picture, and no error, to who isn't to have theirs. Held against a
    // page it is found out, but one that no page shows yet would be translated.
    if (!this.givesByAddress) return
    const inPlace = new Set(shown.map((page) => pictureId(pageKey(page)!)))
    for (const place of places) {
      const there = imageAddress(place)
      // Some sites take the attribute off as they put the picture there.
      const address = addresses.get(place) ?? there
      const name = `img:${address}`
      if (!address || isIgnored(address, site) || inPlace.has(pictureId(name))) continue
      const known = this.ahead.get(this.keptAs(name))
      // Put there by now: what is under way for it goes on till a page shows it. Until it is there,
      // one that is no page is among the next four too: where all pages are of another size than
      // those on show, file after file would be fetched otherwise.
      if (address === there && (!known || known.leftForReader || known.skipped)) continue
      late.set(place, address)
      inPlace.add(pictureId(name))
    }
  }

  /**
   * `pages`, and between them the pictures that the site is still to put in those of its places that
   * `isToCome` has: no more of them than can be wanted.
   */
  private withLate(pages: Page[], isToCome: (place: MangaPageElement) => boolean): Picture[] {
    const places = [...this.late.keys()].filter(isToCome)
    if (places.length === 0) return pages
    const pageIn = new Map(pages.map((page) => [page.element, page]))
    // One may be known for a page already, without its picture.
    return [...new Set([...places, ...pageIn.keys()])]
      .sort(this.readingOrder())
      .slice(0, PAGES_AHEAD)
      .map((element) => this.latePicture(element) ?? pageIn.get(element)!)
  }

  /** The picture that the site is still to put in `place`, as one ahead of the reader. */
  private latePicture(place: MangaPageElement): Picture | null {
    const address = this.late.get(place)
    if (address === undefined) return null
    const name = `img:${address}`
    const key = this.keptAs(name)
    const picture =
      this.ahead.get(key) ?? newPicture(document.createElement("img"), name, this.chapterOf(name))
    picture.result ??= this.results.get(this.resultKey(name)) ?? null
    if (!isLoaded(picture.element)) {
      picture.file ??= new LateFile(address, place as HTMLImageElement)
    }
    this.firstKeys.set(pictureId(name), key)
    this.ahead.set(key, picture)
    return picture
  }

  /** Has the background fetch a picture that the site is still to put in its document. */
  private async fetchLate(picture: Picture) {
    const { file } = picture
    if (!file || !this.isUntried(picture)) return
    const pages = this.shownPages().map(ownSize)
    const isPage = (size: Size) =>
      pages.some((page) => isPageFile(size, page) || isNextPageSize(size, page))
    if (!(await file.fetch(isPage))) return
    // Meanwhile it may be under way from where the site has it loaded besides.
    if (!file.base64 && this.isUntried(picture)) this.leaveForReader(picture)
    this.lookAgain()
  }

  /**
   * The pictures of the pages after `known` that the site has at hand and doesn't show, the next one
   * first. The site is asked for none it hasn't loaded by itself, but where its rule says so
   * (`nextPages`).
   */
  private picturesAhead(known: Page[]): Picture[] {
    const { site } = this
    if (!site || !this.enabled) return []
    this.ready = site.canvas ? this.readyAhead(known) : []
    const found = this.ready.length > 0 ? this.ready : this.imagesAhead(known, site)
    if (found.length === 0) return []
    for (const name of [...known.map((page) => page.key), ...found.map(shownKey)]) {
      if (name === null || this.firstKeys.has(pictureId(name))) continue
      this.firstKeys.set(pictureId(name), name)
    }
    const { chapter } = known.at(-1)!
    return found
      .slice(0, PAGES_AHEAD)
      .map((element) => this.pictureOf(element, chapter))
      .filter((picture) => !picture.skipped)
  }

  /** The next pages that its reader has drawn or put together, and will insert as they are turned to. */
  private readyAhead(known: Page[]): MangaPageElement[] {
    const inPlace = new Set([...this.pages.values()].map((page) => page.key))
    const size = ownSize(known.at(-1)!.element)
    return known
      .map(({ element }) => readyPagesAfter(element, PAGES_AHEAD))
      // Of two pages side by side, the later one has more of them after it.
      .reduce((most, pages) => (pages.length > most.length ? pages : most))
      .filter((element) => {
        const key = shownKey(element)
        return key !== null && !inPlace.has(key) && isPageFile(ownSize(element), size)
      })
  }

  /**
   * The pictures of the next pages that the site has loaded, in the document or out of it, or that
   * `nextPages` has, where the site's rule says so.
   */
  private imagesAhead(known: Page[], site: MangaSite): HTMLImageElement[] {
    // Of two pages side by side, the later one may be the first in the document.
    const last = known.reduce(
      (page, other) => ((pagesAfter(page.key, other.key) ?? 0) > 0 ? other : page),
      known.at(-1)!,
    )
    const { element: shown, key } = last
    if (!(shown instanceof HTMLImageElement) || key === null || !isLoaded(shown)) return []
    const others = this.pointedAt(site).filter(
      (element): element is HTMLImageElement =>
        element instanceof HTMLImageElement && !this.pages.has(element),
    )
    const displayed = others.filter(isShown)
    // Those are the next pages, in the document: they become pages as they load (`hurryPages`).
    const order = this.readingOrder()
    const areToCome = displayed.some(
      (element) => imageAddress(element) && !isLoaded(element) && order(element, shown) > 0,
    )
    if (areToCome) return []

    const inPlace = [...[...this.pages.values()].map((page) => page.key), ...displayed.map(pageKey)]
    const seen = new Set(inPlace.map((other) => other && pictureId(other)))
    const isNew = (address: string | null, name: string | null) => {
      return !!address && !!name && !seen.has(pictureId(name)) && !isIgnored(address, site)
    }
    const steps = new Map(
      others
        .filter((element) => !displayed.includes(element))
        .map((element) => [element, pagesAfter(key, pageKey(element))]),
    )
    const hidden = [...steps.keys()]
    const isPageSize = (image: MangaPageElement) => isPageFile(ownSize(image), ownSize(shown))
    const isPageAfter = (image: HTMLImageElement) =>
      isLoaded(image) && isNew(imageAddress(image), pageKey(image)) && isPageSize(image)
    const fits = (address: string, size: Size) =>
      isNew(address, `img:${address}`) && isPageFile(size, ownSize(shown))
    // Safari counts what `nextPages` has loaded among what the site has: to go by that where the
    // files are numbered would end at the last one asked for.
    if (site.nextPage) return this.nextPages.after(shown, site, PAGES_AHEAD).filter(isPageAfter)
    if (site.loadsInOrder) {
      const keys = known.flatMap((page) => page.key ?? [])
      return this.loaded.inOrder(keys, PAGES_AHEAD, shown, fits)
    }
    const numbered = Array.from({ length: PAGES_AHEAD }, (_, index) => index + 1).flatMap(
      (count) =>
        hidden.find((image) => steps.get(image) === count && isPageAfter(image)) ??
        this.loaded.after(key, count, shown, fits) ??
        [],
    )
    // One that is no step away is a copy of the page on screen, and tells nothing of the others.
    const hasNumbers = hidden.some((image) => (steps.get(image) ?? 0) !== 0)
    return numbered.length > 0 || hasNumbers
      ? numbered
      : this.nextInOrder(hidden, shown, isPageSize).filter(isPageAfter)
  }

  /** Of the `hidden` pictures without numbers to go by, those after `shown` in the document. */
  private nextInOrder(
    hidden: HTMLImageElement[],
    shown: HTMLImageElement,
    isPageSize: (image: MangaPageElement) => boolean,
  ): HTMLImageElement[] {
    // Where pages are read as they lie: a hidden one lies nowhere.
    if (this.site?.rightToLeft) return []
    const next = hidden.filter((image) => byDocument(image, shown) > 0)
    const missing = next.findIndex((image) => !isLoaded(image))
    const there = missing === -1 ? next : next.slice(0, missing)
    const pages = withoutCovers(new Set([shown, ...there]), isPageSize)
    return there.filter((image) => pages.has(image))
  }

  /** The picture `element` shows, as one ahead of the reader in `chapter`. */
  private pictureOf(element: MangaPageElement, chapter: string): Picture {
    const key = shownKey(element)!
    const known = this.ahead.get(this.keptAs(key))
    if (known) {
      // One the reader turned from has no picture of its own (`setAside`).
      known.element = element
      return known
    }
    const picture = newPicture(element, key, chapter)
    this.ahead.set(this.keptAs(key), picture)
    return picture
  }

  /**
   * Names the chapter of a page that comes to show, by the address at which the reader came to it. Some
   * sites change that with every page: one that was found ahead is of the chapter it was found in, and
   * one at an address where the reader was before is of the chapter they read there.
   */
  private chapterOf(key: string | null): string {
    // Not by `url`: the move may not have been noticed yet.
    const address = chapterAddress(window.location.href)
    const found = key === null ? undefined : this.ahead.get(this.keptAs(key))
    const chapter = found?.chapter ?? this.chapterAt.get(address) ?? address
    this.chapterAt.set(address, chapter)
    return chapter
  }

  /**
   * What a picture's translation and its × are kept by: the key it was first known by, as the site
   * may show it by another address than it loaded it by.
   */
  private keptAs(key: string): string {
    return this.firstKeys.get(pictureId(key)) ?? key
  }

  /**
   * A page whose picture was found ahead of the reader may show it by another address by now: it goes
   * by the one it was found by.
   */
  private recognize({ element, key }: Page) {
    if (!this.site?.nextPage || !(element instanceof HTMLImageElement)) return
    if (key === null || this.firstKeys.has(pictureId(key))) return
    const found = this.nextPages.find(element, this.site)
    if (found) this.firstKeys.set(pictureId(key), this.keptAs(pageKey(found)!))
  }

  /**
   * Whether manga translation is at a picture while it is off: some pages keep their bars when the
   * month's pages run out, and others the reader has just asked for, or is asked about.
   */
  isAt(picture: HTMLImageElement): boolean {
    const page = this.pageWith(picture)
    return page !== undefined && (page.status !== "idle" || this.starting || this.asking !== null)
  }

  /** The page an image is, or is a strip of. */
  private pageWith(image: HTMLImageElement): Page | undefined {
    return [...this.pages.values()].find(({ element }) => element.contains(image))
  }

  private everyPicture(): Picture[] {
    return [...this.pages.values(), ...this.ahead.values()]
  }

  /**
   * The page is about to show something else. In a reader that turns its pages, what was sent goes
   * on as in one that scrolls, and what came of the picture is kept for a reader who turns back.
   */
  private setAside(page: Page) {
    if (page.key === null || !this.firstKeys.has(pictureId(page.key))) return
    if (page.job === null ? !isTried(page) : !page.sent) return
    const { key, chapter } = page
    const picture = {
      ...newPicture(document.createElement("img"), key, chapter),
      ...progressOf(page),
    }
    this.ahead.set(this.keptAs(key), picture)
    if (picture.job) this.jobs.set(picture.job, picture)
    page.job = null
    page.sent = false
  }

  /** The page shows a picture that was ahead of the reader, and goes on where that is. */
  private takeOver(page: Page, key: string): boolean {
    const picture = this.ahead.get(key)
    if (!picture) return false
    this.ahead.delete(key)
    // What is still being read for it is of no use now.
    picture.generation++
    if (!isTried(picture)) return false
    Object.assign(page, progressOf(picture))
    if (page.job) this.jobs.set(page.job, page)
    this.emit()
    return page.job !== null || page.status === "failed" || page.skipped
  }

  /** Ends all that is done for a picture ahead of the reader. */
  private forget(key: string, picture: Picture) {
    this.cancelJob(picture, true)
    picture.generation++
    this.ahead.delete(key)
  }

  private forgetAhead() {
    this.ready = []
    for (const [key, picture] of [...this.ahead]) this.forget(key, picture)
  }

  /**
   * Has the pictures load that the site leaves for later, as far ahead as pages are wanted.
   * Until it has loaded, one may have no height, and isn't found as a page.
   */
  private hurryPages(wanted: ReadonlyMap<Picture, number>) {
    for (const picture of wanted.keys()) void this.fetchLate(picture)
    const first = [...wanted.keys()].find(isOnPage)
    const { site, unknownLate } = this
    if (!first || !site) return
    const last = [...wanted.keys()].findLast(isOnScreen)?.element
    const order = this.readingOrder()
    const toCome = this.pointedAt(site)
      .sort(order)
      .filter((element) => (last ? order(element, last) > 0 : order(element, first.element) >= 0))
    const lastKnown = toCome.findLastIndex((element) => this.pages.has(element))
    const mayBePages = (
      isToCome: (element: MangaPageElement) => boolean,
      wasTold: (element: MangaPageElement) => boolean,
    ) =>
      toCome.filter((element, index) => {
        const page = this.pages.get(element)
        if (page) return !page.skipped
        // Past the last page known, one that loaded for nothing keeps its place: or the covers under
        // a chapter would load one after the other, to the last.
        return isToCome(element) || (index > lastKnown && wasTold(element))
      })
    const isToLoad = (element: MangaPageElement) => !isLoaded(element)
    takePages(mayBePages(isToLoad, wasHurried), ownSize, last).forEach(hurryPictures)

    // Another pick for what only the site's loader puts in: that may as well be a small sign between
    // the pages, which would take the place of one that the browser has yet to load.
    const isForLoader = (element: MangaPageElement) => unknownLate.has(element)
    const places = mayBePages((element) => isToLoad(element) || isForLoader(element), wasLoaderTold)
    // What is there till then doesn't tell how large the picture will be.
    const sizeToCome = (element: MangaPageElement) =>
      isForLoader(element) ? { width: 0, height: 0 } : ownSize(element)
    for (const element of takePages(places, sizeToCome, last)) {
      if (isForLoader(element)) hurryLoader(element as HTMLImageElement)
    }
    if (last && site.canvas) hurryPlacesAfter(last, PAGES_AHEAD)
  }

  private follow() {
    if (!this.showing || this.arriving || this.checking === this.asks) return
    // A reader may move its pages in the document instead of adding and removing them.
    this.ordered = null
    this.findLate()
    const wanted = this.wantedPages()
    this.hurryPages(wanted)
    const seen = this.orderedPages().findLast((page) => page.onScreen)
    // Between two pages of a reader that has a new element for each, nothing tells which come next.
    // Those that have their places in the document are let go of then, as its pages are.
    const isTurning = !seen && this.pages.size > 0
    const ahead = [...this.ahead.values()].filter(({ file }) => !isTurning || file !== null)
    for (const picture of [...this.orderedPages(), ...ahead]) {
      const priority = wanted.get(picture) ?? null
      const moved = priority !== picture.priority
      picture.priority = priority
      if (moved && isOnPage(picture)) this.applyNear(picture)
      if (priority === null) {
        picture.waitingSince = null
        const underWay = picture.status === "queued" || picture.status === "working"
        if (underWay && (moved || !picture.sent)) this.letGo(picture)
      } else if (moved && picture.job) {
        this.post({ type: "priority", id: picture.job, priority })
      }
    }
    if (!isTurning) this.tidyAhead()
    const onScreen = [...wanted.keys()].filter((picture) => wanted.get(picture)! < 2)
    for (const page of onScreen) if (this.isUntried(page)) void this.start(page)
    let tokens = this.tokensForAhead(onScreen)
    for (const picture of wanted.keys()) {
      if (onScreen.includes(picture)) continue
      tokens -= tokensOf(picture)
      if (tokens < 0) break
      if (this.isUntried(picture)) void this.start(picture)
    }
    this.emit()
  }

  /**
   * Lets the pictures go that the reader has no use for any more. One that could be found again
   * stays, or a skipped one would be asked for without end.
   */
  private tidyAhead() {
    const rest = [...this.ahead].filter(([, { priority }]) => priority === null)
    const { site } = this
    if (rest.length === 0 || !site) return
    const late = [...this.late.values()].map((address) => `img:${address}`)
    const names = [...this.pointedAt(site).map(pageKey), ...late]
    const inDocument = new Set(names.map((name) => name && pictureId(name)))
    const pages = [...this.pages.values()]
    for (const [key, picture] of rest) {
      const isOfChapter = (page: Page) => {
        // What its reader made in the page has no address that could tell.
        if (!hasAddress(key)) return page.chapter === picture.chapter
        if (areTogether(page.key, key)) return true
        // Under hashes for names, each page may be in a folder of its own.
        return site.loadsInOrder && page.key !== null && differInOnePart(page.key, key)
      }
      // Of a chapter that the reader left. Out of the document alone doesn't tell: a site may take
      // the address off a page as soon as the reader is some pages on. One that has an address for
      // each page may have each of its files in a folder of its own.
      const isLeft =
        !site.nextPage &&
        pages.length > 0 &&
        !inDocument.has(pictureId(key)) &&
        !pages.some(isOfChapter)
      if (isLeft || !isTried(picture)) this.forget(key, picture)
    }
  }

  /**
   * The tokens that the pages ahead may take now. The background keeps them for the pages nearest
   * the reader, but only of those it knows: as long as one on screen isn't with it yet, none. An
   * empty canvas may never be drawn, though, which nothing tells: then those of a full bucket that
   * the pages on screen don't need.
   */
  private tokensForAhead(onScreen: Picture[]): number {
    const toCome = onScreen.filter((page) => this.isStillToGo(page))
    if (toCome.length === 0) return Number.POSITIVE_INFINITY
    const isEmptyCanvas = ({ element, waitingSince }: Picture) =>
      waitingSince !== null && element instanceof HTMLCanvasElement
    if (!toCome.every(isEmptyCanvas)) return 0
    return onScreen.reduce((left, page) => left - tokensOf(page), MANGA_RATE_BURST)
  }

  /** Whether a page on screen isn't with the background yet: its picture may come, or is read. */
  private isStillToGo({ waitingSince, status, job }: Picture): boolean {
    if (waitingSince !== null) return Date.now() - waitingSince < MAX_HOLD_MS
    return status === "working" && job === null
  }

  private isUntried(picture: Picture) {
    const { status, result, skipped, leftForReader } = picture
    return status === "idle" && !result && !skipped && !leftForReader && !this.isClosed(picture)
  }

  private isClosed(picture: Picture) {
    if (picture.key !== null) return this.closed.has(this.keptAs(picture.key))
    return isOnPage(picture) && this.closed.has(picture.id)
  }

  /** What the reader's choice for a page is kept by. */
  private nameOf({ key, id }: Page): string {
    return key === null ? id : this.keptAs(key)
  }

  /** The reader has no use for a picture now. */
  private letGo(picture: Picture) {
    if (picture.sent) this.cancelJob(picture, false)
    else this.drop(picture)
  }

  /** Lets go of a picture that isn't sent yet. */
  private drop(picture: Picture) {
    this.cancelJob(picture, false)
    picture.generation++
    picture.status = "idle"
    picture.waitingSince = null
    picture.startsAt = null
    picture.attempts = 0
  }

  private applyCachedResults() {
    for (const page of this.pages.values()) {
      if (page.result) this.showResult(page, false)
      else this.showKept(page)
    }
  }

  /** Shows what this tab has of the picture: its translation, or how far that is; false for nothing. */
  private showKept(picture: Picture): boolean {
    // While the reader is asked, a page is as the site made it.
    if (picture.key === null || this.asking !== null) return false
    const kept = this.results.get(this.resultKey(picture.key))
    if (!kept) return isOnPage(picture) && this.takeOver(picture, this.keptAs(picture.key))
    picture.result = kept
    this.showResult(picture, false)
    return true
  }

  private resultKey(key: string) {
    return `${this.targetLanguage}|${this.keptAs(key)}`
  }

  private async start(picture: Picture) {
    // Manga translation may be on in the tab already, but these pages may not be any.
    if (this.asking !== null) return
    const look = picture.file?.base64 ? { key: picture.key } : lookAtPage(picture.element)
    if (!look) {
      picture.waitingSince ??= Date.now()
      picture.status = "idle"
      this.emit()
      return
    }
    picture.waitingSince = null
    picture.key = look.key
    if (this.isClosed(picture) || this.showKept(picture)) return
    // After the allowance or the credit ran out, the pages kept from before still show.
    if (!this.enabled) return
    if (isOnPage(picture)) picture.needsReload = false
    // 0 and 1 are on screen (`wantedPages`). Another try goes by the first one.
    if (picture.attempts === 0) picture.askedAhead = (picture.priority ?? 0) > 1
    picture.status = "working"
    this.emit()
    await this.submit(picture, null)
  }

  private async submit(
    picture: Picture,
    after: MangaCaptureMethod | null,
    failure: MangaReadFailure | null = null,
  ) {
    await this.sendPicture(picture, after, failure)
    // Those ahead waited for it.
    if (isOnScreen(picture)) this.lookAgain()
  }

  /**
   * Sends the picture the first way that works after `after`: the one the background couldn't use,
   * for `failure`.
   */
  private async sendPicture(
    page: Picture,
    after: MangaCaptureMethod | null,
    failure: MangaReadFailure | null,
  ) {
    const generation = page.generation
    let capture: MangaCaptureResult
    try {
      capture =
        page.file?.capture() ??
        (await captureMangaPage(page.element, after, failure?.reason === "refused"))
    } catch (error) {
      log.warn("Could not read a manga page", { error })
      capture = { kind: "unreadable", reason: "unusable", status: null }
    }
    if (generation !== page.generation || !this.enabled || this.disposed) return
    if (capture.kind === "missed") {
      if (this.justTurnedOn) {
        // The recorder comes once the server has let the account in, and the first time the site
        // may have drawn its pages by then. Loaded again, it finds the recorder there, and manga
        // translation turns on by itself, as on a next chapter.
        this.justTurnedOn = false
        window.location.reload()
        return
      }
      // Not the site's doing: it doesn't count towards the failures that stop manga translation.
      page.status = "failed"
      if (isOnPage(page)) page.needsReload = true
      this.emit()
      return
    }
    if (capture.kind === "unreadable") {
      this.onUnreadable(page, failure ?? capture)
      return
    }
    if (page.priority === null) {
      page.status = "idle"
      this.emit()
      return
    }
    const id = page.job ?? `${this.session}-job-${this.nextJobId++}`
    const posted = this.post({
      type: "translate",
      id,
      source: capture.source,
      targetLanguage: this.targetLanguage,
      priority: page.priority,
    })
    if (!posted) {
      this.onTryFailed(page)
      return
    }
    page.job = id
    page.sent = false
    page.method = capture.method
    page.status = "working"
    this.jobs.set(id, page)
    this.emit()
  }

  /**
   * Stops the background's work on a picture. One that was sent goes on without `force`, unless the
   * server answers that it needs the picture first, or has no room for it; the background still
   * says how it went.
   */
  private cancelJob(page: Picture, force: boolean) {
    const id = page.job
    if (!id) return
    if (force || !page.sent) {
      // First, or a port found dead here would have the page sent again.
      this.jobs.delete(id)
      page.job = null
      page.sent = false
    }
    this.post({ type: "cancel", id, force })
  }

  // ---------------------------------------------------------------- the port

  /** False when it didn't go: the port was dead, and a new one is opened next time. */
  private post(message: MangaPortRequest): boolean {
    try {
      this.ensurePort().postMessage(message)
      return true
    } catch (error) {
      log.warn("Manga port closed", { error })
      if (this.losePort()) this.lookAgain()
      return false
    }
  }

  private ensurePort(): Browser.runtime.Port {
    if (this.port) return this.port
    const port = browser.runtime.connect({ name: MANGA_PORT_NAME })
    port.onMessage.addListener((message: MangaPortResponse) => this.onPortMessage(message))
    port.onDisconnect.addListener(() => {
      if (this.port !== port) return
      // The background restarted, or is gone: what it had counts as tried, or a page that brings
      // it down would do so for ever.
      const lost = [...this.jobs.values()]
      this.losePort()
      if (this.enabled) for (const page of lost) this.onTryFailed(page)
      this.emit()
    })
    this.port = port
    this.pingTimer = setInterval(() => {
      if (this.jobs.size > 0) this.post({ type: "ping" })
    }, PING_MS)
    return port
  }

  /** Ends the port, and with it what the background was doing here: true when that was something. */
  private losePort(): boolean {
    const { port } = this
    const lost = [...this.jobs.values()]
    this.port = null
    clearInterval(this.pingTimer)
    this.pingTimer = undefined
    this.jobs.clear()
    for (const page of lost) {
      page.job = null
      page.sent = false
      page.generation++
      page.status = "idle"
      page.startsAt = null
    }
    try {
      port?.disconnect()
    } catch {}
    return lost.length > 0
  }

  private onPortMessage(message: MangaPortResponse) {
    const page = this.jobs.get(message.id)
    if (!page) return
    if (message.type !== "failure" || message.failure.kind === "skipped") {
      this.readable = true
      if (!this.givesByAddress && page.method === "address") {
        this.givesByAddress = true
        // For the pictures that are still to come (`findLate`), once the message is dealt with.
        queueMicrotask(() => this.lookAgain())
      }
    }
    switch (message.type) {
      case "queued":
        // Also a page that was sent: the server had no room for it, and it goes only if the
        // reader is still there.
        page.sent = false
        if (!this.enabled || page.priority === null) {
          this.drop(page)
        } else {
          page.status = "queued"
          page.startsAt = message.startsAt
        }
        this.emit()
        return
      case "working":
        page.sent = true
        if (!this.showing) return
        page.status = "working"
        page.startsAt = null
        this.emit()
        return
      case "result":
        this.jobs.delete(message.id)
        page.job = null
        page.sent = false
        this.onResult(page, message.result)
        return
      case "failure":
        page.sent = false
        if (message.failure.kind === "unreadable") {
          if (!isOnPage(page)) {
            this.leaveForReader(page)
            return
          }
          // Read another way, it goes under the same id, which keeps its place in the line.
          void this.submit(page, page.method, message.failure)
          return
        }
        this.jobs.delete(message.id)
        page.job = null
        this.onFailure(page, message.failure)
        return
      default:
        // A message of a newer background.
        return
    }
  }

  private onResult(page: Picture, result: MangaPageResult) {
    this.failuresInARow = 0
    this.unreadableInARow = 0
    if (page.key) {
      const key = this.resultKey(page.key)
      this.results.delete(key)
      this.results.set(key, result)
      while (this.results.size > MAX_CACHED_RESULTS) {
        this.results.delete(this.results.keys().next().value!)
      }
    }
    page.result = result
    page.file = null
    if (!this.showing) {
      page.status = "idle"
      this.emit()
      return
    }
    if (drawsAnything(result)) this.notice()
    this.showResult(page, true)
  }

  private showResult(page: Picture, fresh: boolean) {
    page.startsAt = null
    if (!page.result || !drawsAnything(page.result)) {
      // A page without text looks as the site made it, and has no bar.
      page.status = "idle"
      this.emit()
      return
    }
    page.status = "done"
    this.proveAdaptation()
    if (isOnPage(page)) {
      page.doneAt = fresh ? Date.now() : null
      this.applyNear(page)
      page.overlay.align()
    }
    this.emit()
  }

  /** Near the screen a page's translation is drawn; far from it, its memory goes. */
  private applyNear(page: Page) {
    const near = this.isNear(page)
    page.overlay.setNear(near)
    if (!near) {
      if (page.prepared) {
        releaseMangaPage(page.prepared)
        page.prepared = null
        page.overlay.setResult(null)
      }
      return
    }
    if (page.status !== "done" || !page.result || page.prepared) {
      if (page.status !== "idle") page.overlay.align()
      return
    }
    const generation = page.generation
    const result = page.result
    void prepareMangaPage(result, this.targetLanguage)
      .then((prepared) => {
        const wanted = generation === page.generation && page.result === result
        if (!wanted || page.prepared || !this.isNear(page)) {
          releaseMangaPage(prepared)
          return
        }
        page.prepared = prepared
        page.overlay.setResult(prepared)
        page.overlay.align()
      })
      .catch((error: unknown) => {
        log.warn("Could not draw a manga page", { error })
      })
  }

  private onFailure(page: Picture, failure: Exclude<MangaFailure, { kind: "unreadable" }>) {
    if (!this.enabled) {
      // It went off while the page was under way.
      page.status = "idle"
      page.startsAt = null
      this.emit()
      return
    }
    switch (failure.kind) {
      case "signedOut":
        this.turnOff("ended")
        if (!this.unnoticed) this.openDialog({ kind: "login" })
        return
      case "restricted":
        this.setAllowed(false)
        return
      case "quota": {
        const { remainingPages: left, pages: needed } = failure.data
        this.runOut()
        // With pages left, the next chapter would turn it on, to be refused again.
        if (left > 0) this.rememberForTab("ranOut")
        this.explain(() => this.openQuotaDialog(failure.data, left > 0 ? { left, needed } : null))
        return
      }
      case "credit":
        this.runOut()
        // The allowance doesn't tell of it: the next chapter would do the same.
        this.rememberForTab("ranOut")
        this.explain(() => void this.openCreditDialog(failure.resetAt))
        return
      case "dropped":
        // The reader may have come back to it meanwhile.
        page.status = "idle"
        this.emit()
        this.lookAgain()
        return
      case "skipped":
        page.skipped = true
        page.isLayer = failure.isLayer
        page.status = "idle"
        this.emit()
        this.updateOnScreen()
        this.lookAgain()
        return
      case "rejected":
        page.status = "failed"
        this.emit()
        return
      default:
        this.onTryFailed(page)
    }
  }

  /** The picture gets one more try, then its page shows it failed. */
  private onTryFailed(page: Picture) {
    page.attempts++
    if (page.attempts < MAX_ATTEMPTS) void this.start(page)
    else this.fail(page, null)
  }

  /**
   * The picture couldn't be had by its address, ahead of the reader, or isn't as large as a page.
   * That says nothing of the site, and isn't tried again: the page that shows it will, and has more
   * ways. One of those lets the site's scripts read the picture too (./read-leave.ts), so none is
   * for a picture not shown yet.
   */
  private leaveForReader(picture: Picture) {
    this.cancelJob(picture, true)
    picture.leftForReader = true
    picture.status = "idle"
    picture.waitingSince = null
    picture.startsAt = null
  }

  /** No way to read the picture worked. */
  private onUnreadable(page: Picture, failure: MangaReadFailure) {
    if (!isOnPage(page)) {
      this.leaveForReader(page)
      return
    }
    this.cancelJob(page, true)
    if (failure.reason === "unreachable") {
      this.onTryFailed(page)
      return
    }
    const othersUnderWay = [...this.pages.values()].some(
      (other) => other !== page && (other.status === "working" || other.status === "queued"),
    )
    if (failure.reason === "refused" && !this.readable && !othersUnderWay) {
      this.blocked(failure.status)
      return
    }
    this.fail(page, failure)
  }

  private fail(page: Picture, unreadable: MangaReadFailure | null) {
    page.status = "failed"
    page.startsAt = null
    if (unreadable?.reason === "unusable" && this.readable) {
      // Something odd among the site's pictures: nothing to stop for.
      this.emit()
      return
    }
    this.failuresInARow++
    this.unreadableInARow = unreadable ? this.unreadableInARow + 1 : 0
    this.emit()
    if (this.failuresInARow < MAX_FAILURES_IN_A_ROW) return
    if (unreadable && this.unreadableInARow >= MAX_FAILURES_IN_A_ROW && !this.readable) {
      this.blocked(unreadable.status)
    } else {
      this.stopForFailures()
    }
  }

  // ---------------------------------------------------------------- the page bars

  retry(id: string) {
    const page = this.findPage(id)
    if (!page || !this.enabled) return
    page.attempts = 0
    this.notice()
    this.failuresInARow = 0
    this.unreadableInARow = 0
    page.priority ??= PAGES_AHEAD + 2
    void this.start(page)
  }

  /** The bar's ×: the page goes back to the site's own, and stays so. */
  dismiss(id: string) {
    const page = this.findPage(id)
    if (!page) return
    this.closed.add(this.nameOf(page))
    this.originals.delete(this.nameOf(page))
    this.cancelJob(page, true)
    page.generation++
    page.waitingSince = null
    page.status = "idle"
    page.startsAt = null
    page.overlay.setResult(null)
    if (page.prepared) releaseMangaPage(page.prepared)
    page.prepared = null
    this.emit()
  }

  /** The bar's eye: the page shows the site's own picture until the reader wants it back. */
  keepOriginal(id: string, keep: boolean) {
    const page = this.findPage(id)
    if (!page) return
    if (keep) this.originals.add(this.nameOf(page))
    else this.originals.delete(this.nameOf(page))
    this.emit()
  }

  /** While the shortcut is held, every page shows the site's own picture. */
  holdOriginals = (held: boolean) => {
    this.originalsHeld = held
    this.emit()
  }

  private originalOf(page: Page): Original {
    if (this.originals.has(this.nameOf(page))) return "kept"
    return this.originalsHeld ? "held" : null
  }

  private findPage(id: string): Page | undefined {
    for (const page of this.pages.values()) if (page.id === id) return page
    return undefined
  }

  // ---------------------------------------------------------------- sites no rule works on

  /** The sites this browser keeps, which another tab may have added to, or taken from. */
  private async recallAdaptedSites() {
    const kept = await readAdaptedSites().catch(() => this.kept)
    if (this.disposed || kept.join() === this.kept.join()) return
    // Not all of `adapted` is kept: not till a page is translated, and nothing in a private window.
    for (const shape of this.kept) if (!kept.includes(shape)) this.adapted.delete(shape)
    for (const shape of kept) this.adapted.add(shape)
    this.kept = kept
    if (this.picked !== null && !this.mayBePicked()) {
      this.leavePicked()
      return
    }
    this.resolveSite()
    this.emit()
  }

  /** What looks like a chapter's pages; null where nothing does, or a rule says they can't be picked. */
  private lookForChapter(): PickedPages | null {
    if (!this.config || !isFeatureOn(this.config, "manga")) return null
    const site = getMangaSite(this.config, window.location.href)
    return site?.canvas || site?.strips ? null : pickChapter()
  }

  /** Frames what looks like the chapter's pages, and asks the reader whether they are. */
  private async askToAdapt() {
    // The question is still there.
    if (this.asking !== null) return
    const picked = this.lookForChapter()
    if (!picked) {
      toastManager.add({
        id: MANGA_TOAST_IDS.notFound,
        type: "warning",
        title: i18n.t("manga.toast.notFound.title"),
        description: i18n.t("manga.adapt.notFound"),
      })
      return
    }
    // A canvas may not be drawn yet, which tells nothing.
    const looks = picked.pages.map(lookAtPage).filter((look) => look !== null)
    const areUnreadable = looks.length > 0 && looks.every(({ key }) => key === null)
    if (picked.strips || areUnreadable) {
      this.tellUnreadable(picked.strips ? "strips" : "canvas")
      return
    }
    const shape = this.shapes[0]!
    this.asking = shape
    this.accessAsked = true
    // The popup goes by the last answer.
    const allowed = await sendMessage("getMangaAccess", {}).catch(() => false)
    if (this.disposed || this.asking !== shape) return
    this.setAllowed(allowed)
    // Where it watched the page already, nothing changed in it that would have it look.
    this.scan()
    if (this.asking === null) return
    if (![...this.pages.keys()].some(isInWindow)) {
      this.orderedPages()[0]?.element.scrollIntoView({ behavior: "smooth" })
    }
    const isPrivate = browser.extension?.inIncognitoContext ?? false
    toastManager.add({
      id: MANGA_TOAST_IDS.adapt,
      type: "info",
      timeout: 0,
      title: i18n.t("manga.adapt.question"),
      description: isPrivate ? i18n.t("manga.adapt.cost") : i18n.t("manga.adapt.costAndKeep"),
      actionProps: { children: i18n.t("manga.adapt.start"), onClick: () => this.adapt(shape) },
      data: {
        secondaryActions: [
          { children: i18n.t("manga.adapt.no"), onClick: () => this.decline(shape) },
        ],
      },
      onClose: () => this.decline(shape),
    })
  }

  private tellUnreadable(why: "strips" | "canvas") {
    this.reportAdaptation(why)
    toastManager.add({
      id: MANGA_TOAST_IDS.adapt,
      type: "warning",
      timeout: 0,
      title: i18n.t("manga.adapt.unreadable.title"),
      description: i18n.t(`manga.adapt.unreadable.${why}`),
      actionProps: {
        children: i18n.t("manga.adapt.unreadable.feedback"),
        onClick: () => {
          toastManager.close(MANGA_TOAST_IDS.adapt)
          const url = buildFeaturebasePortalUrl({ destination: "feedback", locale: getUiLocale() })
          void sendMessage("openPage", { url, active: true })
        },
      },
      data: { actionBelow: true },
    })
  }

  private adapt(shape: string) {
    if (this.asking !== shape) return
    this.declined.clear()
    this.unproven = shapesToKeep(this.url)
    for (const other of this.unproven) this.adapted.add(other)
    this.isSettled = true
    this.reportAdaptation("started")
    this.goAhead()
  }

  /** What was asked is settled: the reader's click turns it on. */
  private goAhead() {
    this.stopAsking()
    // It may be on in the tab already, and is turned on anew: nothing was sent while it was asked.
    this.turnOff()
    this.emit()
    void this.turnOn("popup")
  }

  private decline(shape: string) {
    if (this.asking !== shape) return
    this.reportAdaptation("declined")
    // Not by `url`: a move within a single-page app may not have been noticed yet.
    this.declined.add(chapterAddress(window.location.href))
    this.stopAsking()
    this.leavePicked()
  }

  /** What was picked aren't the pages: only those that a rule finds are, and the button goes at once. */
  private leavePicked() {
    this.removePicked()
    this.resolveSite()
    this.scan()
    this.emit()
  }

  private removePicked() {
    for (const page of [...this.pages.values()]) this.removePage(page)
    this.hadPagesAt = 0
  }

  private stopAsking() {
    this.asking = null
    toastManager.close(MANGA_TOAST_IDS.adapt)
  }

  /** A page of the chapter is translated: the site is kept for its next ones. */
  private proveAdaptation() {
    const shapes = this.unproven
    if (shapes.length === 0) return
    this.unproven = []
    // The site's rule found them after all.
    if (!this.picked) return
    void sendMessage("keepAdaptedMangaSite", { shapes: [...shapes] }).catch(() => {})
    this.reportAdaptation("translated")
  }

  /** Nothing of the site is kept. */
  private undoAdaptation() {
    const shape = this.shapes[0]!
    for (const other of this.adapted) if (areOfOneSite(other, shape)) this.adapted.delete(other)
    this.unproven = []
    void sendMessage("forgetAdaptedMangaSite", { shape }).catch(() => {})
    this.leavePicked()
  }

  private reportAdaptation(result: MangaAdaptation) {
    const ruleId = this.site?.ruleIds[0] ?? null
    void sendMessage("reportMangaAdaptation", { result, ruleId }).catch(() => {})
  }

  /** What `ReaderWaits` times. A page the reader closed stays as it is, and is waited for no more. */
  private readerView(): ReaderView {
    const pages = new Map<string, Page>()
    // What is framed while the reader is asked may be no pages.
    for (const page of this.asking === null ? this.pages.values() : []) {
      if (!page.onScreen || page.key === null || this.isClosed(page)) continue
      // Its picture is there a moment before its `load`, with which what is kept of it shows
      // (`onPicture`).
      if (this.isUntried(page) && this.hasKept(page)) continue
      // Not as it is kept (`keptAs`): that may become another name as the reader waits.
      pages.set(pictureId(page.key), page)
    }
    const ruleId = this.site?.ruleIds[0] ?? null
    const pagePerAddress = !!this.site?.nextPage
    return { site: { ruleId, adapted: this.picked !== null, pagePerAddress }, pages }
  }

  /** Whether `showKept` may find something for a page. */
  private hasKept(page: Page): boolean {
    if (page.key === null) return false
    this.recognize(page)
    return this.results.has(this.resultKey(page.key)) || this.ahead.has(this.keptAs(page.key))
  }

  // ---------------------------------------------------------------- the popup

  async tabState(): Promise<MangaTabState> {
    // Nothing tells of a move that changes only the parameters of the address (host/listen.ts).
    this.onMove()
    const startsByItself = this.listedAs.length > 0
    const adapted = this.picked !== null
    const state = { available: true, enabled: this.enabled, startsByItself, adapted }
    if (this.snapshot.available) return state
    if (this.asking === null && !this.lookForChapter()) return { ...state, available: false }
    // The popup doesn't wait for the background, which may have to start for the question.
    const available = (await readMangaAccess().catch(() => null))?.allowed ?? false
    if (!available) void sendMessage("getMangaAccess", {}).catch(() => {})
    // On a chapter of a site that was kept, the pages are still to settle.
    if (this.isAdapted()) return { ...state, available }
    return { ...state, available, enabled: false, adapted: false }
  }

  async setEnabledFromPopup(enabled: boolean): Promise<MangaTabState> {
    this.onMove()
    if (!enabled) this.turnOff("off")
    else if (await this.isChapter()) await this.turnOn("popup")
    else await this.askToAdapt()
    return this.tabState()
  }

  /** Whether the reader needn't be asked: a rule finds the pages, or they said before what they are. */
  private async isChapter(): Promise<boolean> {
    // The popup goes by the server's last answer, and the page may still wait for its own.
    await this.accessAnswered
    return this.snapshot.available || this.isAdapted()
  }

  undoAdaptationFromPopup() {
    this.turnOff("off")
    this.undoAdaptation()
  }

  // ---------------------------------------------------------------- the end

  dispose() {
    this.turnOff()
    this.losePort()
    this.hearMoves(false)
    this.stopHearingKept?.()
    this.stopAsking()
    this.stopWatching()
    this.loaded.stop()
    this.nextPages.stop()
    this.forgetAhead()
    for (const page of [...this.pages.values()]) this.removePage(page)
    this.site = null
    this.disposed = true
    clearTimeout(this.hintTimer)
    clearTimeout(this.notFoundTimer)
  }
}

let controller: MangaController | null = null

export function getMangaController(): MangaController {
  controller ??= new MangaController()
  return controller
}
