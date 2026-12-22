import type { Browser } from "#imports"
import type { MangaCaptureMethod, MangaCaptureResult } from "./capture"
import type { MangaPageElement } from "./overlay"
import type { PreparedMangaPage } from "./render"
import type { Config } from "@/types/config/config"
import type { MangaQuotaExceededData, MangaUsage } from "@/utils/manga/contract"
import type {
  MangaAccess,
  MangaFailure,
  MangaPageResult,
  MangaPortRequest,
  MangaPortResponse,
  MangaPrepareResult,
  MangaReadFailure,
  MangaTabState,
} from "@/utils/manga/protocol"
import type { MangaSite } from "@/utils/manga/site"
import { browser } from "#imports"
import { toastManager } from "@/components/ui/base-ui/toast"
import { isBetaFeatureOn } from "@/utils/beta-features"
import { i18n } from "@/utils/i18n"
import { createLogger } from "@/utils/logging/logger"
import { MANGA_CANVAS_DRAWN_EVENT } from "@/utils/manga/canvas-protocol"
import { MANGA_PORT_NAME } from "@/utils/manga/protocol"
import { getMangaSite } from "@/utils/manga/site"
import { sendMessage } from "@/utils/message"
import { URL_CHANGE_EVENT } from "../../host/listen"
import { captureMangaPage, imageAddress, imageKey, lookAtPage } from "./capture"
import { MangaPageOverlay } from "./overlay"
import { drawsAnything, prepareMangaPage, releaseMangaPage } from "./render"

const log = createLogger("content-runtime/manga")

/** Smaller than this on screen, a picture is no manga page: an icon, a thumbnail, an ad. */
const MIN_DISPLAY_PX = 150
/** Pages past the last one on screen that are translated ahead of the reader. */
const AHEAD = 3
/** The reader stays this long before the pages that came into view are sent. */
const DWELL_MS = 500
/** Turned on, and no page found this long after: the reader is told. */
const NOT_FOUND_AFTER_MS = 3000
/** A finished page's bar shows this long, then waits for the pointer. */
const DONE_BAR_MS = 2000
/** Pages failing in a row, each after its one retry, that stop manga translation. */
const MAX_FAILURES_IN_A_ROW = 3
/** The first try and one retry. */
const MAX_ATTEMPTS = 2
const PING_MS = 20_000
const TICK_MS = 1000
/** Pages are followed frame by frame until they have been still this long. */
const STILL_MS = 300
/** Results kept for pages the site may show again. */
const MAX_CACHED_RESULTS = 150
const HINT_DELAY_MS = 2000
const HINT_SHOWN_MS = 8000

export const MANGA_TOAST_IDS = {
  notFound: "manga-not-found",
  blocked: "manga-blocked",
  unavailable: "manga-unavailable",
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
  peeking: boolean
}

export type MangaDialog =
  | { kind: "login" }
  | { kind: "quota"; plan: "free" | "pro" | "ultra"; limitPages: number; resetAt: string | null }

export interface MangaSnapshot {
  /** The button shows: a reading page of a manga site, the Beta on, an account that may. */
  available: boolean
  enabled: boolean
  /** Turning on is under way: the allowance is being asked for. */
  starting: boolean
  hint: boolean
  dialog: MangaDialog | null
  pages: readonly MangaPageView[]
}

interface Page {
  id: string
  element: MangaPageElement
  overlay: MangaPageOverlay
  /** Names the picture it shows (`MangaPageLook`). */
  key: string | null
  status: MangaPageStatus
  /** Its turn came before its picture did: it goes when the picture is there. */
  waiting: boolean
  startsAt: number | null
  /** The background's request for this page, while one runs. */
  job: string | null
  /** The background sent it to the server: it finishes even if the reader moves on. */
  sent: boolean
  method: MangaCaptureMethod | null
  attempts: number
  /** The background left it alone: animated, or too small. */
  skipped: boolean
  /** The reader closed its bar: it stays as it is until manga translation turns on again. */
  dismissed: boolean
  result: MangaPageResult | null
  prepared: PreparedMangaPage | null
  visibleArea: number
  near: boolean
  hovered: boolean
  doneAt: number | null
  priority: number | null
  /** Goes up whenever the page shows something else, so work for the old one is dropped. */
  generation: number
}

type TurnOnTrigger = "button" | "popup" | "restore"

function isPageElement(element: Element): element is MangaPageElement {
  return element instanceof HTMLImageElement || element instanceof HTMLCanvasElement
}

function isTyping() {
  const active = document.activeElement
  return (
    active instanceof HTMLInputElement ||
    active instanceof HTMLTextAreaElement ||
    (active instanceof HTMLElement && active.isContentEditable)
  )
}

/**
 * Manga translation on one page: finds the manga pages the site's rules point at, follows the
 * reader through them (the page on screen and the next three, as they settle), asks the
 * background for each one's translation, and lays it over the page. React reads it as an
 * external store (`subscribe`, `getSnapshot`).
 */
export class MangaController {
  private config: Config | null = null
  private site: MangaSite | null = null
  private url = ""
  private access: MangaAccess | null = null
  private accessAsked = false
  private enabled = false
  /**
   * Translations show: while manga translation is on, and once the allowance ran out, which
   * turns it off but leaves the pages translated till then.
   */
  private showing = false
  private starting = false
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

  private readonly pages = new Map<MangaPageElement, Page>()
  private ordered: Page[] | null = null
  /** The background's requests, by id, until each answers or is cancelled. */
  private readonly jobs = new Map<string, Page>()
  private readonly results = new Map<string, MangaPageResult>()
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
      if (page.status === "idle") continue
      pages.push({
        id: page.id,
        status: page.status,
        startsAt: page.startsAt,
        slot: page.overlay.barSlot,
        barOut:
          page.status !== "done" ||
          page.hovered ||
          page.overlay.isPeeking ||
          (page.doneAt !== null && Date.now() - page.doneAt < DONE_BAR_MS),
        peeking: page.overlay.isPeeking,
      })
    }
    this.snapshot = {
      available: this.isAvailable(),
      enabled: this.enabled,
      starting: this.starting,
      hint: this.hint === "shown",
      dialog: this.dialog,
      pages,
    }
    for (const listener of this.listeners) listener()
    this.maybeScheduleHint()
  }

  private isAvailable() {
    return (
      !!this.site &&
      this.betaOn() &&
      this.access !== null &&
      this.access !== "denied" &&
      (this.pages.size > 0 || this.enabled)
    )
  }

  private betaOn() {
    return !!this.config && isBetaFeatureOn(this.config, "manga")
  }

  private get targetLanguage() {
    return this.config?.language.targetCode ?? "en"
  }

  // ---------------------------------------------------------------- config and the page

  setConfig(config: Config) {
    if (this.disposed) return
    const previous = this.config
    this.config = config
    if (!this.betaOn()) {
      this.stop()
      this.emit()
      return
    }
    this.hearMoves(true)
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
    if (this.enabled) this.scheduleFollow(true)
  }

  setButtonMounted(mounted: boolean) {
    this.buttonMounted = mounted
    this.maybeScheduleHint()
  }

  private resolveSite() {
    if (!this.config) return
    this.url = window.location.href
    const site = getMangaSite(this.config, this.url)
    const changed =
      (site === null) !== (this.site === null) ||
      (site !== null && this.site !== null && site.imageSelector !== this.site.imageSelector)
    this.site = site
    if (!site) {
      this.stopWatching()
      for (const page of [...this.pages.values()]) this.removePage(page)
      return
    }
    if (changed || !this.listening) {
      this.startWatching()
      this.scan()
    }
  }

  private hearingMoves = false

  /**
   * A single-page app's moves, which the host part reports (host/listen.ts), heard on every
   * page while the Beta is on: the tick notices them too, but runs on reading pages only, and
   * a reader comes to one from a page that isn't.
   */
  private hearMoves(hear: boolean) {
    if (hear === this.hearingMoves) return
    this.hearingMoves = hear
    if (hear) window.addEventListener(URL_CHANGE_EVENT, this.onMove)
    else window.removeEventListener(URL_CHANGE_EVENT, this.onMove)
  }

  private onMove = () => {
    if (window.location.href === this.url) return
    this.resolveSite()
    this.emit()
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
        for (const entry of entries) {
          const page = this.pages.get(entry.target as MangaPageElement)
          if (!page) continue
          page.visibleArea = entry.isIntersecting
            ? entry.intersectionRect.width * entry.intersectionRect.height
            : 0
        }
        this.scheduleFollow()
      },
      { threshold: [0, 0.01, 0.1, 0.25, 0.5, 0.75, 1] },
    )
    this.nearObserver = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          const page = this.pages.get(entry.target as MangaPageElement)
          if (!page) continue
          page.near = entry.isIntersecting
          this.applyNear(page)
        }
      },
      { rootMargin: "150% 0px 150% 0px" },
    )
    this.resizeObserver = new ResizeObserver(() => this.scheduleAlign())
    document.addEventListener("load", this.onLoad, true)
    document.addEventListener("scroll", this.onScroll, { capture: true, passive: true })
    document.addEventListener(MANGA_CANVAS_DRAWN_EVENT, this.onCanvasDrawn, true)
    document.addEventListener("fullscreenchange", this.onFullscreenChange)
    document.addEventListener("pointermove", this.onPointerMove, { passive: true })
    document.addEventListener("transitionrun", this.stir, true)
    document.addEventListener("animationstart", this.stir, true)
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
    document.removeEventListener("transitionrun", this.stir, true)
    document.removeEventListener("animationstart", this.stir, true)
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
    if (!(event.target instanceof HTMLImageElement)) return
    this.scheduleScan()
    const page = this.pages.get(event.target)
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
    const key = look ? look.key : this.keyOf(page.element)
    if (key !== page.key) {
      const turned = page.key !== null
      this.resetPage(page)
      page.key = key
      this.emit()
      // The reader has to stay on a page they turned to as on one they scrolled to.
      if (turned) this.scheduleFollow()
    }
    if (!look || !this.showing || !this.isUntried(page)) return
    if (!this.showKept(page)) this.lookAgain()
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
      const rect = page.near ? page.overlay.screenRect : null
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

  /** Overlays realigned on the next frame: all of them, or (`scrolled`) those a scroll can move. */
  private scheduleAlign(scrolled = false) {
    this.alignAll ||= !scrolled
    if (this.alignFrame !== null) return
    this.alignFrame = requestAnimationFrame(() => {
      this.alignFrame = null
      const all = this.alignAll
      this.alignAll = false
      for (const page of this.laidOver()) {
        if (all || page.overlay.followsScroll) page.overlay.align()
      }
    })
  }

  private alignAll = false

  /** The pages near the screen that have something over them. */
  private laidOver(): Page[] {
    return [...this.pages.values()].filter(
      (page) => page.near && (page.overlay.hasResult || page.status !== "idle"),
    )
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
    for (const page of this.laidOver()) {
      if (page.element.isConnected) page.overlay.align(true)
    }
    // Not every canvas says that it was drawn.
    if ([...this.pages.values()].some((page) => page.waiting)) this.lookAgain()
    if (this.snapshot.pages.some((view) => view.status === "done" && view.barOut)) {
      // A finished bar's time is up.
      this.emit()
    }
  }

  /** The pages the site's rules find now, with new ones added and gone ones removed. */
  private scan() {
    const site = this.site
    if (!site || this.disposed) return
    const found = new Set<MangaPageElement>()
    for (const element of document.querySelectorAll(site.imageSelector)) {
      if (isPageElement(element)) {
        if (this.isCandidate(element, site)) found.add(element)
        continue
      }
      for (const inner of element.querySelectorAll("img, canvas")) {
        if (isPageElement(inner) && this.isCandidate(inner, site)) found.add(inner)
      }
    }
    let changed = false
    for (const page of [...this.pages.values()]) {
      if (!found.has(page.element)) {
        this.removePage(page)
        changed = true
      }
    }
    for (const element of found) {
      const page = this.pages.get(element)
      if (!page) {
        this.addPage(element)
        changed = true
      } else if (element instanceof HTMLImageElement && this.keyOf(element) !== page.key) {
        // Another page's picture, still loading: a loaded one has told.
        this.onPicture(page)
      }
    }
    if (changed) {
      this.ordered = null
      if (this.pages.size > 0) {
        toastManager.close(MANGA_TOAST_IDS.notFound)
        void this.askAccess()
        void this.checkRestore()
      }
      this.emit()
      this.scheduleFollow(true)
    }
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

  private keyOf(element: MangaPageElement): string | null {
    return element instanceof HTMLImageElement ? imageKey(element) : null
  }

  private addPage(element: MangaPageElement) {
    const page: Page = {
      id: `${this.session}-${this.nextPageId++}`,
      element,
      overlay: new MangaPageOverlay(element),
      key: this.keyOf(element),
      status: "idle",
      waiting: false,
      startsAt: null,
      job: null,
      sent: false,
      method: null,
      attempts: 0,
      skipped: false,
      dismissed: false,
      result: null,
      prepared: null,
      visibleArea: 0,
      near: false,
      hovered: false,
      doneAt: null,
      priority: null,
      generation: 0,
    }
    this.pages.set(element, page)
    this.visibleObserver?.observe(element)
    this.nearObserver?.observe(element)
    this.resizeObserver?.observe(element)
  }

  private removePage(page: Page) {
    this.cancelJob(page, true)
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
    page.waiting = false
    page.startsAt = null
    page.attempts = 0
    page.skipped = false
    page.dismissed = false
    page.result = null
    page.doneAt = null
    if (page.prepared) releaseMangaPage(page.prepared)
    page.prepared = null
    page.overlay.setResult(null)
    page.overlay.setPeeking(false)
  }

  private orderedPages(): Page[] {
    if (!this.ordered) {
      this.ordered = [...this.pages.values()].sort((a, b) =>
        a.element.compareDocumentPosition(b.element) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1,
      )
    }
    return this.ordered
  }

  // ---------------------------------------------------------------- access, turning on and off

  private async askAccess() {
    if (this.accessAsked || !this.site) return
    this.accessAsked = true
    try {
      this.access = await sendMessage("getMangaAccess", {})
    } catch {
      this.access = "unknown"
    }
    this.emit()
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
    if (this.enabled || this.starting || !this.site || !this.betaOn()) return
    this.starting = true
    this.emit()
    let prepared: MangaPrepareResult
    try {
      prepared = await sendMessage("fetchMangaUsage")
    } catch {
      prepared = { kind: "unknown" }
    }
    this.starting = false
    if (this.disposed) return
    switch (prepared.kind) {
      case "signedOut":
        this.access = "signedOut"
        if (trigger !== "restore") this.openDialog({ kind: "login" })
        this.emit()
        return
      case "restricted":
        this.access = "denied"
        this.emit()
        return
      case "ok":
        this.access = "allowed"
        if (prepared.usage.remainingPages <= 0) {
          if (trigger !== "restore") this.openQuotaDialog(prepared.usage)
          this.emit()
          return
        }
        break
      default:
        break
    }
    this.enabled = true
    this.showing = true
    this.failuresInARow = 0
    this.unreadableInARow = 0
    for (const page of this.pages.values()) {
      page.dismissed = false
      // Sent before it went off, and still under way.
      if (page.job) page.status = "working"
    }
    void sendMessage("setMangaTabSite", { site: window.location.hostname }).catch(() => {})
    this.applyCachedResults()
    this.emit()
    if (trigger !== "restore") this.armNotFound()
    this.scheduleFollow(true)
  }

  /** Back to the site's own pages: what wasn't sent won't be; results are kept for later. */
  turnOff(remember: boolean) {
    if (!this.showing) return
    this.goOff()
    this.showing = false
    if (remember) void sendMessage("setMangaTabSite", { site: null }).catch(() => {})
    for (const page of this.pages.values()) {
      if (!page.sent) this.cancelJob(page, false)
      page.generation++
      page.status = "idle"
      page.waiting = false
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
   * The allowance ran out: the button goes back to off, to ask again on a click, for a reader
   * who upgraded or whose month began anew. The pages translated so far stay, and so do those
   * the server is working on, which it charged for; the others go back to the site's own.
   */
  private runOut(data: MangaQuotaExceededData) {
    this.goOff()
    for (const page of this.pages.values()) {
      if (page.status !== "done" && !page.sent) this.drop(page)
    }
    this.openQuotaDialog(data)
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
      if (!this.enabled || this.pages.size > 0) return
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

  private openQuotaDialog(data: Pick<MangaUsage, "plan" | "limitPages" | "resetAt">) {
    this.openDialog({
      kind: "quota",
      plan: data.plan,
      limitPages: data.limitPages,
      resetAt: data.resetAt,
    })
  }

  closeDialog() {
    this.dialog = null
    this.emit()
  }

  // ---------------------------------------------------------------- the hint

  private maybeScheduleHint() {
    if (
      this.hint !== "waiting" ||
      !this.snapshot.available ||
      this.snapshot.enabled ||
      !this.buttonMounted ||
      !this.config?.siteIntros.enabled
    ) {
      return
    }
    this.hint = "pending"
    this.hintTimer = setTimeout(() => {
      if (
        !this.snapshot.available ||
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
          this.hintTimer = setTimeout(() => this.hideHint(null), HINT_SHOWN_MS)
        })
    }, HINT_DELAY_MS)
  }

  /** `close`: its ×; `open`: the button was clicked; null: its time was up. */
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

  private scheduleFollow(now = false) {
    clearTimeout(this.followTimer)
    this.followTimer = undefined
    if (!this.showing) return
    if (now) {
      this.follow()
      return
    }
    this.followTimer = setTimeout(() => {
      this.followTimer = undefined
      this.follow()
    }, DWELL_MS)
  }

  /** The picture a page was waiting for may be there. */
  private lookAgain() {
    // On the move, the reader is followed once they stay.
    if (this.followTimer === undefined) this.follow()
  }

  /** The pages to translate now, by priority: the page on screen 0, others on screen 1, then ahead. */
  private computeWindow(): Map<Page, number> {
    const window = new Map<Page, number>()
    const ordered = this.orderedPages().filter((page) => !page.skipped)
    if (ordered.length === 0) return window
    const visible = ordered.filter((page) => page.visibleArea > 0)
    let last: number
    if (visible.length > 0) {
      let current = visible[0]!
      for (const page of visible) if (page.visibleArea > current.visibleArea) current = page
      for (const page of visible) window.set(page, page === current ? 0 : 1)
      last = ordered.indexOf(visible.at(-1)!)
    } else {
      const next = ordered.findIndex((page) => page.element.getBoundingClientRect().top >= 0)
      if (next === -1) return window
      last = next - 1
    }
    for (
      let index = last + 1, ahead = 0;
      index < ordered.length && ahead < AHEAD;
      index++, ahead++
    ) {
      window.set(ordered[index]!, 2 + ahead)
    }
    return window
  }

  private follow() {
    if (!this.showing) return
    const window = this.computeWindow()
    for (const page of this.pages.values()) {
      const priority = window.get(page) ?? null
      const moved = priority !== page.priority
      page.priority = priority
      if (priority === null) {
        page.waiting = false
        if ((page.status === "queued" || page.status === "working") && !page.sent) this.drop(page)
        continue
      }
      if (page.job) {
        if (moved) this.post({ type: "priority", id: page.job, priority })
        continue
      }
      if (this.isUntried(page)) void this.start(page)
    }
    this.emit()
  }

  private isUntried(page: Page) {
    return page.status === "idle" && !page.dismissed && !page.result
  }

  /** Lets go of a page that isn't sent yet. */
  private drop(page: Page) {
    this.cancelJob(page, false)
    page.generation++
    page.status = "idle"
    page.waiting = false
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
    const look = lookAtPage(page.element)
    page.waiting = look === null
    if (!look) {
      page.status = "idle"
      this.emit()
      return
    }
    page.key = look.key
    if (this.showKept(page)) return
    // After the allowance ran out, the pages kept from before still show.
    if (!this.enabled) return
    page.status = "working"
    this.emit()
    await this.submit(page, null)
  }

  /**
   * Sends the page's picture the first way that works after `after`: the one the background
   * couldn't use, for `failure`.
   */
  private async submit(
    page: Page,
    after: MangaCaptureMethod | null,
    failure: MangaReadFailure | null = null,
  ) {
    const generation = page.generation
    let capture: MangaCaptureResult
    try {
      capture = await captureMangaPage(page.element, after)
    } catch (error) {
      log.warn("Could not read a manga page", { error })
      capture = { kind: "unreadable", reason: "unusable", status: null }
    }
    if (generation !== page.generation || !this.enabled || this.disposed) return
    if (capture.kind === "missed") {
      // Not the site's doing: it doesn't count towards the failures that stop manga translation.
      page.status = "failed"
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
    const id = `${this.session}-job-${this.nextJobId++}`
    page.job = id
    page.sent = false
    page.method = capture.method
    page.status = "working"
    this.jobs.set(id, page)
    this.post({
      type: "translate",
      id,
      source: capture.source,
      targetLanguage: this.targetLanguage,
      priority: page.priority,
    })
    this.emit()
  }

  private cancelJob(page: Page, force: boolean) {
    if (!page.job) return
    this.post({ type: "cancel", id: page.job, force })
    this.jobs.delete(page.job)
    page.job = null
    page.sent = false
  }

  // ---------------------------------------------------------------- the port

  private post(message: MangaPortRequest) {
    try {
      this.ensurePort().postMessage(message)
    } catch (error) {
      log.warn("Manga port closed", { error })
      this.port = null
    }
  }

  private ensurePort(): Browser.runtime.Port {
    if (this.port) return this.port
    const port = browser.runtime.connect({ name: MANGA_PORT_NAME })
    port.onMessage.addListener((message: MangaPortResponse) => this.onPortMessage(message))
    port.onDisconnect.addListener(() => {
      if (this.port === port) this.port = null
      clearInterval(this.pingTimer)
      this.pingTimer = undefined
      this.onPortLost()
    })
    this.port = port
    this.pingTimer = setInterval(() => {
      if (this.jobs.size > 0) this.post({ type: "ping" })
    }, PING_MS)
    return port
  }

  /** The background restarted: the pages it had are sent again. */
  private onPortLost() {
    if (this.disposed || !browser.runtime?.id) return
    const lost = [...this.jobs.values()]
    this.jobs.clear()
    for (const page of lost) {
      page.job = null
      page.sent = false
      page.generation++
      page.status = "idle"
      page.startsAt = null
    }
    if (lost.length > 0) {
      this.emit()
      this.scheduleFollow(true)
    }
  }

  private onPortMessage(message: MangaPortResponse) {
    const page = this.jobs.get(message.id)
    if (!page) return
    if (message.type !== "failure") this.readable = true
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
        this.jobs.delete(message.id)
        page.job = null
        page.sent = false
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
    if (!this.showing || page.dismissed) {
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
    page.doneAt = fresh ? Date.now() : null
    this.applyNear(page)
    page.overlay.align()
    this.emit()
  }

  /** Near the screen a page's translation is drawn; far from it, its memory goes. */
  private applyNear(page: Page) {
    page.overlay.setNear(page.near)
    if (!page.near) {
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
        if (generation !== page.generation || page.result !== result || !page.near) {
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

  private onFailure(page: Page, failure: MangaFailure) {
    if (!this.enabled) {
      // It went off while the page was under way.
      page.status = "idle"
      page.startsAt = null
      this.emit()
      return
    }
    switch (failure.kind) {
      case "signedOut":
        this.access = "signedOut"
        this.turnOff(true)
        this.openDialog({ kind: "login" })
        return
      case "restricted":
        this.access = "denied"
        this.turnOff(true)
        return
      case "quota":
        this.runOut(failure.data)
        return
      case "skipped":
        page.skipped = true
        page.status = "idle"
        this.emit()
        this.scheduleFollow(true)
        return
      case "unreadable":
        void this.submit(page, page.method, failure)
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
    page.dismissed = false
    this.failuresInARow = 0
    this.unreadableInARow = 0
    if (page.priority === null) page.priority = AHEAD + 2
    void this.start(page)
  }

  /** The bar's ×: the page goes back to the site's own, and stays so. */
  dismiss(id: string) {
    const page = this.findPage(id)
    if (!page) return
    this.cancelJob(page, true)
    page.generation++
    page.dismissed = true
    page.waiting = false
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

  // ---------------------------------------------------------------- the popup

  tabState(): MangaTabState {
    return {
      available: this.snapshot.available,
      enabled: this.enabled,
      inPage: this.buttonMounted,
    }
  }

  async setEnabledFromPopup(enabled: boolean): Promise<MangaTabState> {
    if (enabled) await this.turnOn("popup")
    else this.turnOff(true)
    return this.tabState()
  }

  // ---------------------------------------------------------------- the end

  private stop() {
    this.turnOff(false)
    this.hearMoves(false)
    this.stopWatching()
    for (const page of [...this.pages.values()]) this.removePage(page)
    this.site = null
  }

  dispose() {
    this.stop()
    this.disposed = true
    clearTimeout(this.hintTimer)
    clearTimeout(this.notFoundTimer)
    clearInterval(this.pingTimer)
    try {
      this.port?.disconnect()
    } catch {}
    this.port = null
  }
}

let controller: MangaController | null = null

export function getMangaController(): MangaController {
  controller ??= new MangaController()
  return controller
}
