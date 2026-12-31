import type { Browser } from "#imports"
import type { MangaCaptureMethod, MangaCaptureResult } from "./capture"
import type { MangaPageElement } from "./page-geometry"
import type { PickedPages } from "./pick-pages"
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
  MangaTabState,
} from "@/utils/manga/protocol"
import type { MangaSite } from "@/utils/manga/site"
import type { MangaUsage } from "@/utils/manga/usage-schema"
import { MANGA_RATE_BURST, mangaPageCount } from "@read-frog/api-contract"
import { browser, storage } from "#imports"
import { toastManager } from "@/components/ui/base-ui/toast"
import { canBuyCreditPack } from "@/utils/credit-packs"
import { buildFeaturebasePortalUrl } from "@/utils/featurebase"
import { getBuiltInAiUpgradePlan } from "@/utils/hosted-ai/upgrade-plan"
import { getUiLocale, i18n } from "@/utils/i18n"
import { createLogger } from "@/utils/logging/logger"
import {
  ADAPTED_SITES_KEY,
  addressShapes,
  areOfOneSite,
  readAdaptedSites,
  shapesToKeep,
} from "@/utils/manga/adapted-sites"
import { MANGA_CANVAS_DRAWN_EVENT } from "@/utils/manga/canvas-protocol"
import { readLastMangaAccess } from "@/utils/manga/last-access"
import { MANGA_PORT_NAME, MANGA_RAN_OUT } from "@/utils/manga/protocol"
import { getMangaSite } from "@/utils/manga/site"
import { sendMessage } from "@/utils/message"
import { URL_CHANGE_EVENT } from "../../host/listen"
import {
  captureMangaPage,
  hurryPictures,
  imageAddress,
  isLoaded,
  lookAtPage,
  pageKey,
  PRINT_KEY,
  wasHurried,
} from "./capture"
import { MangaPageOverlay } from "./overlay"
import { coveredPages, isShown, ownSize } from "./page-geometry"
import {
  pickChapter,
  pickMangaPages,
  pointedAtIn,
  UNRULED_SITE,
  withoutDoubles,
} from "./pick-pages"
import { isNextPageSize, isReadingSize, picturesForPages, withoutCovers } from "./reading-page"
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
 * As a chapter of a site opens that the reader had adapted, what is picked for its pages has to
 * stay the same this long, with the page loaded: an advert may be there before them.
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
  peeking: boolean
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

interface Page {
  id: string
  element: MangaPageElement
  overlay: MangaPageOverlay
  /** Names the picture it shows (`MangaPageLook`). */
  key: string | null
  /** It has been as large as a page: `isPageSize` takes it for one at any size since. */
  large: boolean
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
  /** The background left it alone: it is animated, or no page. */
  skipped: boolean
  /** It is no page, and may lie over one. */
  isLayer: boolean
  needsReload: boolean
  result: MangaPageResult | null
  prepared: PreparedMangaPage | null
  /** How much of it is in the window, where its reader may still hide it. */
  visibleArea: number
  onScreen: boolean
  near: boolean
  hovered: boolean
  doneAt: number | null
  priority: number | null
  /** Goes up whenever what is being read or drawn for the page is no use any more. */
  generation: number
  /** What a canvas known by its pixels showed a second ago, be it the picture of `key` or not. */
  otherKey: string | null
}

type TurnOnTrigger = "button" | "popup" | "restore"

function isTyping() {
  const active = document.activeElement
  return (
    active instanceof HTMLInputElement ||
    active instanceof HTMLTextAreaElement ||
    (active instanceof HTMLElement && active.isContentEditable)
  )
}

/** Those of `next`, the pictures after `last`, that make up `PAGES_AHEAD` pages of the allowance. */
function takePages(next: MangaPageElement[], last?: MangaPageElement): MangaPageElement[] {
  // Not as large as they are shown: Firefox rounds that, and one of 1 : 3 may count as two pages.
  const sizes = next.slice(0, PAGES_AHEAD).map(ownSize)
  return next.slice(0, picturesForPages(sizes, PAGES_AHEAD, last && ownSize(last)))
}

/** The tokens a page takes, as far as its size is known. */
function tokensOf({ element }: Page): number {
  const { width, height } = ownSize(element)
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

/** Whether a page lies in the window, by more than its outermost pixel, whether it shows or not. */
function isInWindow({ element }: Page): boolean {
  const { left, right, top, bottom } = element.getBoundingClientRect()
  return right > 1 && left < window.innerWidth - 1 && bottom > 1 && top < window.innerHeight - 1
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
  private restoreChecked = false

  /** The shapes of addresses (`addressShapes`) whose pages are picked where no rule finds any. */
  private readonly adapted = new Set<string>()
  /** Those of them that this browser keeps, as last read. */
  private kept: readonly string[] = []
  private stopHearingKept: (() => void) | undefined
  /** The shapes of `url`. */
  private shapes: readonly string[] = []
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
  /** Since when a page lies in the window and none is on screen. */
  private noneShownSince: number | null = null
  /** The pages with a `job`, by its id: also sent ones that were let go of. */
  private readonly jobs = new Map<string, Page>()
  private readonly results = new Map<string, MangaPageResult>()
  /**
   * The pages the reader closed, by `closedKey`: they stay as they are until manga translation
   * turns on again, also when the reader turns away and back.
   */
  private readonly closed = new Set<string>()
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
      if (page.status === "idle") {
        page.overlay.setBar("none")
        continue
      }
      const justDone = page.doneAt !== null && Date.now() - page.doneAt < DONE_BAR_MS
      const barOut = page.status !== "done" || page.hovered || page.overlay.isPeeking || justDone
      page.overlay.setBar(barOut ? "out" : "waiting")
      pages.push({
        id: page.id,
        status: page.status,
        startsAt: page.startsAt,
        slot: page.overlay.barSlot,
        barOut,
        justDone,
        peeking: page.overlay.isPeeking,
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
    // The server may have been out of reach on the last chapter.
    const hasMoved = href !== this.url
    if (hasMoved) this.accessAsked = false
    this.url = href
    this.shapes = addressShapes(href)
    // What was said of the last address isn't true of this one. A question is about all addresses of
    // its shape: a chapter's next page, and other chapters too.
    if (this.asking === null) {
      if (hasMoved) this.stopAsking()
    } else if (!this.shapes.includes(this.asking)) {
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
    if (!site || !this.allowed) {
      this.stopWatching()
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
    for (const page of this.pages.values()) if (page.status === "working") this.drop(page)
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
      this.scheduleScan()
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
    // The page itself, or a strip of it.
    const page = [...this.pages.values()].find(({ element }) => element.contains(image))
    if (page) this.onPicture(page)
  }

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
      this.resetPage(page)
      page.key = key
      this.emit()
      // The reader has to stay on a page they turned to as on one they scrolled to.
      if (turned) this.awaitStay()
    }
    if (!look || !this.showing || !this.isUntried(page)) return
    if (!this.showKept(page)) this.lookAgain()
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
      if (this.snapshot.available && !this.isAvailable()) this.emit()
    }
    this.updateOnScreen()
    for (const page of this.laidOver()) page.overlay.align(true)
    // Nothing else tells of some canvases that they are drawn, nor when `MAX_HOLD_MS` is over.
    const isWaiting = [...this.pages.values()].some((page) => page.waitingSince !== null)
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
    if (!site || this.disposed) return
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
        this.removePage(page)
        changed = true
      }
    }
    for (const element of found) {
      let page = this.pages.get(element)
      if (!page) {
        page = this.addPage(element)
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
    const mayPick = !site.canvas && !site.strips && this.mayBePicked()
    if (!mayPick || [...ruled].some((picture) => this.isPageSize(picture))) {
      this.forgetPick()
      return ruled
    }
    return this.pickPages(site)
  }

  /** Whether the address is one whose pages are picked where the site's rules find none. */
  private mayBePicked(): boolean {
    return this.isAdapted() || this.asking !== null
  }

  /** The reader said of this address, or of one like it, that what was picked are its pages. */
  private isAdapted(): boolean {
    return this.shapes.some((shape) => this.adapted.has(shape))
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
    if (element instanceof HTMLImageElement) {
      const address = imageAddress(element)
      if (!address) return false
      if (site.ignoreSources.some((source) => address.includes(source))) return false
      if (element.complete && element.naturalWidth > 0 && element.naturalWidth < 100) return false
    }
    const rect = element.getBoundingClientRect()
    return rect.width >= MIN_DISPLAY_PX && rect.height >= MIN_DISPLAY_PX
  }

  private addPage(element: MangaPageElement): Page {
    const page: Page = {
      id: `${this.session}-${this.nextPageId++}`,
      element,
      overlay: new MangaPageOverlay(
        element,
        (over) => this.pages.get(over)?.isLayer ?? false,
        this.site?.holder,
      ),
      key: pageKey(element),
      large: false,
      status: "idle",
      waitingSince: null,
      startsAt: null,
      job: null,
      sent: false,
      method: null,
      attempts: 0,
      skipped: false,
      isLayer: false,
      needsReload: false,
      result: null,
      prepared: null,
      visibleArea: 0,
      onScreen: false,
      near: false,
      hovered: false,
      doneAt: null,
      priority: null,
      generation: 0,
      otherKey: null,
    }
    this.pages.set(element, page)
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
    page.skipped = false
    page.isLayer = false
    page.needsReload = false
    page.result = null
    page.doneAt = null
    // It had no name to be known by, so it can't be told whether this is it again.
    this.closed.delete(page.id)
    if (page.prepared) releaseMangaPage(page.prepared)
    page.prepared = null
    page.overlay.setResult(null)
    page.overlay.setPeeking(false)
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
      this.turnOff(true)
      this.stopAsking()
    }
    this.allowed = allowed
    this.resolveSite()
    this.emit()
  }

  /** The site whose next chapter starts translated in this tab. */
  private rememberForTab(site: string | null) {
    void sendMessage("setMangaTabSite", { site }).catch(() => {})
  }

  /** Manga translation stays on in a tab for its site: the next chapter starts translated. */
  private async checkRestore() {
    if (this.restoreChecked || this.enabled) return
    this.restoreChecked = true
    const site = await sendMessage("getMangaTabSite").catch(() => null)
    if (site !== null && site === window.location.hostname && !this.enabled) {
      await this.turnOn("restore")
    }
  }

  /** The browser brought the page back on, as it was: it may have gone off since, on a later one. */
  private async checkStillOn() {
    if (!this.enabled) return
    const { asks } = this
    this.checking = asks
    const site = await sendMessage("getMangaTabSite").catch(() => undefined)
    let ranOut = site === MANGA_RAN_OUT
    if (site && !ranOut) {
      // The tab keeps its site with no page of the allowance left (`onFailure`).
      const prepared = await sendMessage("fetchMangaUsage").catch(() => null)
      ranOut = prepared?.kind === "ok" && prepared.usage.remainingPages <= 0
    }
    if (asks !== this.asks) return
    this.checking = null
    if (site === null) {
      this.turnOff(false)
    } else if (ranOut) {
      this.runOut()
      this.emit()
    }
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
      this.turnOff(true)
      return
    }
    void this.turnOn("button")
  }

  async turnOn(trigger: TurnOnTrigger) {
    if (this.enabled || !this.site || !this.allowed) return
    // It may be turning on by itself: a reader who clicks meanwhile is told what comes of it.
    if (!this.starting || trigger !== "restore") this.trigger = trigger
    if (this.starting) return
    const ask = ++this.asks
    this.starting = true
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
        if (this.trigger !== "restore") this.openDialog({ kind: "login" })
        this.emit()
        return
      case "restricted":
        this.setAllowed(false)
        return
      case "ok":
        if (prepared.usage.remainingPages <= 0) {
          if (this.trigger !== "restore") this.openQuotaDialog(prepared.usage, null)
          this.emit()
          return
        }
        break
      default:
        break
    }
    this.enabled = true
    // Turned on from the popup: the hint would still say to click the button, which turns it off.
    this.hideHint(null)
    this.showing = true
    this.failuresInARow = 0
    this.unreadableInARow = 0
    this.closed.clear()
    for (const page of this.pages.values()) {
      // Sent before it went off, and still under way.
      if (page.job) page.status = "working"
    }
    this.rememberForTab(window.location.hostname)
    this.applyCachedResults()
    this.emit()
    if (this.trigger !== "restore") this.armNotFound()
    this.followNow()
    this.justTurnedOn = this.trigger !== "restore"
  }

  /** Back to the site's own pages: what wasn't sent won't be; results are kept for later. */
  turnOff(remember: boolean) {
    if (!this.showing) return
    this.goOff()
    this.showing = false
    if (remember) this.rememberForTab(null)
    for (const page of this.pages.values()) {
      this.cancelJob(page, false)
      page.generation++
      page.status = "idle"
      page.waitingSince = null
      page.startsAt = null
      page.attempts = 0
      page.overlay.setResult(null)
      page.overlay.setPeeking(false)
      if (page.prepared) releaseMangaPage(page.prepared)
      page.prepared = null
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
    for (const page of this.pages.values()) if (page.status !== "done") this.letGo(page)
  }

  private goOff() {
    this.enabled = false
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
    this.turnOff(true)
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
    this.turnOff(false)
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
    if (!this.showing) return
    this.followTimer = setTimeout(() => this.followNow(), DWELL_MS)
  }

  private followNow() {
    clearTimeout(this.followTimer)
    this.followTimer = undefined
    this.justTurnedOn = false
    this.follow()
  }

  /** Something else than the reader changed, such as a picture that came. */
  private lookAgain() {
    // On the move, the reader is followed once they stay.
    if (this.followTimer === undefined) this.follow()
  }

  /** The pages to translate now, by priority: the page on screen 0, others on screen 1, then ahead. */
  private wantedPages(): Map<Page, number> {
    const wanted = new Map<Page, number>()
    const ordered = this.orderedPages().filter((page) => !page.skipped)
    const onScreen = ordered.filter((page) => page.onScreen)
    let next: number
    if (onScreen.length > 0) {
      this.noneShownSince = null
      let current = onScreen[0]!
      for (const page of onScreen) if (page.visibleArea > current.visibleArea) current = page
      for (const page of onScreen) wanted.set(page, page === current ? 0 : 1)
      next = ordered.indexOf(onScreen.at(-1)!) + 1
    } else {
      // One in the window that isn't on screen will be, and goes first then: the browser hasn't
      // told of it yet, or the site fades it in once its picture is there, if that ever comes.
      this.noneShownSince = ordered.some(isInWindow) ? (this.noneShownSince ?? Date.now()) : null
      if (this.noneShownSince !== null && Date.now() - this.noneShownSince < MAX_HOLD_MS) {
        return wanted
      }
      // The pages below the window are still to come. In a reader that goes sideways none is
      // below it, and the pages the reader passed are as high up as the others.
      next = ordered.findIndex(
        (page) => page.element.getBoundingClientRect().top >= window.innerHeight - 1,
      )
      if (next === -1) return wanted
    }
    const below = ordered.slice(next).map(({ element }) => element)
    takePages(below, onScreen.at(-1)?.element).forEach((element, index) => {
      wanted.set(this.pages.get(element)!, 2 + index)
    })
    return wanted
  }

  /**
   * Has the pictures load that the site leaves to the browser, as far ahead as pages are wanted.
   * Until it has loaded, one may have no height, and isn't found as a page.
   */
  private hurryPages(wanted: ReadonlyMap<Page, number>) {
    const [first] = wanted.keys()
    if (!first || !this.site) return
    const last = [...wanted.keys()].findLast((page) => page.onScreen)?.element
    const order = this.readingOrder()
    const toCome = this.pointedAt(this.site)
      .sort(order)
      .filter((element) => (last ? order(element, last) > 0 : order(element, first.element) >= 0))
    const lastKnown = toCome.findLastIndex((element) => this.pages.has(element))
    const mayBePages = toCome.filter((element, index) => {
      const page = this.pages.get(element)
      if (page) return !page.skipped
      // Past the last page known, one that loaded for nothing keeps its place: or the covers under
      // a chapter would load one after the other, to the last.
      return !isLoaded(element) || (index > lastKnown && wasHurried(element))
    })
    takePages(mayBePages, last).forEach(hurryPictures)
  }

  private follow() {
    if (!this.showing || this.checking === this.asks) return
    // A reader may move its pages in the document instead of adding and removing them.
    this.ordered = null
    const wanted = this.wantedPages()
    this.hurryPages(wanted)
    for (const page of this.orderedPages()) {
      const priority = wanted.get(page) ?? null
      const moved = priority !== page.priority
      page.priority = priority
      if (moved) this.applyNear(page)
      if (priority === null) {
        page.waitingSince = null
        const underWay = page.status === "queued" || page.status === "working"
        if (underWay && (moved || !page.sent)) this.letGo(page)
      } else if (moved && page.job) {
        this.post({ type: "priority", id: page.job, priority })
      }
    }
    const onScreen = [...wanted.keys()].filter((page) => page.onScreen)
    for (const page of onScreen) if (this.isUntried(page)) void this.start(page)
    let tokens = this.tokensForAhead(onScreen)
    for (const page of wanted.keys()) {
      if (page.onScreen) continue
      tokens -= tokensOf(page)
      if (tokens < 0) break
      if (this.isUntried(page)) void this.start(page)
    }
    this.emit()
  }

  /**
   * The tokens that the pages ahead may take now. The background keeps them for the pages nearest
   * the reader, but only of those it knows: as long as one on screen isn't with it yet, none. An
   * empty canvas may never be drawn, though, which nothing tells: then those of a full bucket that
   * the pages on screen don't need.
   */
  private tokensForAhead(onScreen: Page[]): number {
    const toCome = onScreen.filter((page) => this.isStillToGo(page))
    if (toCome.length === 0) return Number.POSITIVE_INFINITY
    const isEmptyCanvas = ({ element, waitingSince }: Page) =>
      waitingSince !== null && element instanceof HTMLCanvasElement
    if (!toCome.every(isEmptyCanvas)) return 0
    return onScreen.reduce((left, page) => left - tokensOf(page), MANGA_RATE_BURST)
  }

  /** Whether a page on screen isn't with the background yet: its picture may come, or is read. */
  private isStillToGo({ waitingSince, status, job }: Page): boolean {
    if (waitingSince !== null) return Date.now() - waitingSince < MAX_HOLD_MS
    return status === "working" && job === null
  }

  private isUntried(page: Page) {
    return page.status === "idle" && !page.result && !this.closed.has(this.closedKey(page))
  }

  private closedKey(page: Page) {
    return page.key ?? page.id
  }

  /** The reader has no use for a page now. */
  private letGo(page: Page) {
    if (page.sent) this.cancelJob(page, false)
    else this.drop(page)
  }

  /** Lets go of a page that isn't sent yet. */
  private drop(page: Page) {
    this.cancelJob(page, false)
    page.generation++
    page.status = "idle"
    page.waitingSince = null
    page.startsAt = null
    page.attempts = 0
  }

  private applyCachedResults() {
    for (const page of this.pages.values()) {
      if (page.result) this.showResult(page, false)
      else this.showKept(page)
    }
  }

  /** Shows the translation this tab has of the page's picture, if it has one. */
  private showKept(page: Page): boolean {
    const kept = page.key === null ? undefined : this.results.get(this.resultKey(page.key))
    if (!kept) return false
    page.result = kept
    this.showResult(page, false)
    return true
  }

  private resultKey(key: string) {
    return `${this.targetLanguage}|${key}`
  }

  private async start(page: Page) {
    // Manga translation may be on in the tab already, but these pages may not be any.
    if (this.asking !== null) return
    const look = lookAtPage(page.element)
    if (!look) {
      page.waitingSince ??= Date.now()
      page.status = "idle"
      this.emit()
      return
    }
    page.waitingSince = null
    page.key = look.key
    if (this.closed.has(this.closedKey(page)) || this.showKept(page)) return
    // After the allowance or the credit ran out, the pages kept from before still show.
    if (!this.enabled) return
    page.needsReload = false
    page.status = "working"
    this.emit()
    await this.submit(page, null)
  }

  private async submit(
    page: Page,
    after: MangaCaptureMethod | null,
    failure: MangaReadFailure | null = null,
  ) {
    await this.sendPicture(page, after, failure)
    // Those ahead waited for it.
    if (page.onScreen) this.lookAgain()
  }

  /**
   * Sends the page's picture the first way that works after `after`: the one the background
   * couldn't use, for `failure`.
   */
  private async sendPicture(
    page: Page,
    after: MangaCaptureMethod | null,
    failure: MangaReadFailure | null,
  ) {
    const generation = page.generation
    let capture: MangaCaptureResult
    try {
      capture = await captureMangaPage(page.element, after, failure?.reason === "refused")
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
      page.needsReload = true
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
   * Stops the background's work on a page. One that was sent goes on without `force`, unless the
   * server answers that it needs the picture first, or has no room for it; the background still
   * says how it went.
   */
  private cancelJob(page: Page, force: boolean) {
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
    if (message.type !== "failure" || message.failure.kind === "skipped") this.readable = true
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

  private onResult(page: Page, result: MangaPageResult) {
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
    if (!this.showing) {
      page.status = "idle"
      this.emit()
      return
    }
    this.showResult(page, true)
  }

  private showResult(page: Page, fresh: boolean) {
    page.startsAt = null
    if (!page.result || !drawsAnything(page.result)) {
      // A page without text looks as the site made it, and has no bar.
      page.status = "idle"
      this.emit()
      return
    }
    page.status = "done"
    this.proveAdaptation()
    page.doneAt = fresh ? Date.now() : null
    this.applyNear(page)
    page.overlay.align()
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

  private onFailure(page: Page, failure: Exclude<MangaFailure, { kind: "unreadable" }>) {
    if (!this.enabled) {
      // It went off while the page was under way.
      page.status = "idle"
      page.startsAt = null
      this.emit()
      return
    }
    switch (failure.kind) {
      case "signedOut":
        this.turnOff(true)
        this.openDialog({ kind: "login" })
        return
      case "restricted":
        this.setAllowed(false)
        return
      case "quota": {
        const { remainingPages: left, pages: needed } = failure.data
        this.runOut()
        // With pages left, the next chapter would turn it on, to be refused again.
        if (left > 0) this.rememberForTab(MANGA_RAN_OUT)
        this.openQuotaDialog(failure.data, left > 0 ? { left, needed } : null)
        return
      }
      case "credit":
        this.runOut()
        // The allowance doesn't tell of it: the next chapter would do the same.
        this.rememberForTab(MANGA_RAN_OUT)
        void this.openCreditDialog(failure.resetAt)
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

  /** The page gets one more try, then shows it failed. */
  private onTryFailed(page: Page) {
    page.attempts++
    if (page.attempts < MAX_ATTEMPTS) void this.start(page)
    else this.fail(page, null)
  }

  /** No way to read the page's picture worked. */
  private onUnreadable(page: Page, failure: MangaReadFailure) {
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

  private fail(page: Page, unreadable: MangaReadFailure | null) {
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
    this.failuresInARow = 0
    this.unreadableInARow = 0
    if (page.priority === null) page.priority = PAGES_AHEAD + 2
    void this.start(page)
  }

  /** The bar's ×: the page goes back to the site's own, and stays so. */
  dismiss(id: string) {
    const page = this.findPage(id)
    if (!page) return
    this.closed.add(this.closedKey(page))
    this.cancelJob(page, true)
    page.generation++
    page.waitingSince = null
    page.status = "idle"
    page.startsAt = null
    page.overlay.setPeeking(false)
    page.overlay.setResult(null)
    if (page.prepared) releaseMangaPage(page.prepared)
    page.prepared = null
    this.emit()
  }

  peek(id: string, peeking: boolean) {
    const page = this.findPage(id)
    if (!page || page.overlay.isPeeking === peeking) return
    page.overlay.setPeeking(peeking)
    this.emit()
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
    if (!this.config) return null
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
    if (![...this.pages.values()].some(isInWindow)) {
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
    this.reportAdaptation("unreadable")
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
    this.turnOff(false)
    this.emit()
    void this.turnOn("popup")
  }

  private decline(shape: string) {
    if (this.asking !== shape) return
    this.reportAdaptation("declined")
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

  // ---------------------------------------------------------------- the popup

  async tabState(): Promise<MangaTabState> {
    // Nothing tells of a move that changes only the parameters of the address (host/listen.ts).
    this.onMove()
    const state = { available: true, enabled: this.enabled, adapted: this.picked !== null }
    if (this.snapshot.available) return state
    if (this.asking === null && !this.lookForChapter()) return { ...state, available: false }
    // The popup doesn't wait for the background, which may have to start for the question.
    const available = await readLastMangaAccess()
    if (!available) void sendMessage("getMangaAccess", {}).catch(() => {})
    // On a chapter of a site that was kept, the pages are still to settle.
    if (this.isAdapted()) return { ...state, available }
    return { available, enabled: false, adapted: false }
  }

  async setEnabledFromPopup(enabled: boolean): Promise<MangaTabState> {
    this.onMove()
    if (!enabled) this.turnOff(true)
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
    this.turnOff(true)
    this.undoAdaptation()
  }

  // ---------------------------------------------------------------- the end

  dispose() {
    this.turnOff(false)
    this.losePort()
    this.hearMoves(false)
    this.stopHearingKept?.()
    this.stopAsking()
    this.stopWatching()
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
