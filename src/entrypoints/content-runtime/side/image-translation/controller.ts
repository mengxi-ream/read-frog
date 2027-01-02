import type { MangaUsage } from "@read-frog/api-contract"
import type { LanguageTag } from "@read-frog/definitions"
import type { MangaDialog } from "../manga/controller"
import type { Original } from "../original"
import type { PictureGate } from "./gate"
import type { PreparedPicture } from "./render"
import type { PictureAnswer } from "./run"
import type { Surface } from "./surface"
import type { AnalyticsFailureReason, SurfaceByFeature } from "@/types/analytics"
import type { Config } from "@/types/config/config"
import type { Point } from "@/types/dom"
import type {
  ImageText,
  ImageTranslationKind,
  ImageTranslationResult,
} from "@/utils/image-translation/contract"
import type { ImageTranslationFailure } from "@/utils/image-translation/protocol"
import type { MangaReadFailure } from "@/utils/manga/protocol"
import { getLanguageDirection } from "@read-frog/definitions"
import { storage } from "#imports"
import { addSitePattern } from "@/components/hide-menu-items"
import { toastManager } from "@/components/ui/base-ui/toast"
import { trackFeatureUsed } from "@/utils/analytics"
import { BUILT_IN_AI_FEATURE_PROVIDER } from "@/utils/analytics-provider"
import { writeConfigAtom } from "@/utils/atoms/config"
import { OVERLAY_HOST_ATTRIBUTE } from "@/utils/constants/dom-labels"
import { canBuyCreditPack } from "@/utils/credit-packs"
import { getBuiltInAiUpgradePlan } from "@/utils/hosted-ai/upgrade-plan"
import { i18n } from "@/utils/i18n"
import { IMAGE_REDRAW_MAX_ASPECT } from "@/utils/image-translation/contract"
import { readInPagePanelLeft } from "@/utils/in-page-panel"
import { createLogger } from "@/utils/logging/logger"
import { isPhoneOrTabletBrowser } from "@/utils/side-panel"
import { store } from "../atoms"
import { pageKey } from "../manga/capture"
import { elementsAt, isInTopLayer, ownSize, topLayerAround } from "../manga/page-geometry"
import { colorsBehind, isNear } from "./colors-behind"
import { isClickOn, pickableAt } from "./find-picture"
import { ImageOverlay } from "./overlay"
import { isTooDense, passageAt, passageBox, preparePicture, releasePicture } from "./render"
import { translateImage } from "./run"
import { scrollToShow } from "./scroll-to-show"
import { createSurface } from "./surface"

const log = createLogger("image-translation")

export type WayIn = SurfaceByFeature["image_translation"]

const NOTICE_SHOWN_KEY = "local:imageTranslationNoticeShown" as const

export const PICTURE_CONTROLLER_TOAST_IDS = {
  notice: "picture-notice",
  buttonsHidden: "picture-buttons-hidden",
} as const

/** Translations kept for pictures the reader may ask for again on this page. */
const MAX_CACHED_RESULTS = 30
/** A finished picture's bar stays out this long, for the reader to see that it is there. */
const JUST_DONE_MS = 2000
/** A line that offers nothing to do goes by itself. */
const NOTE_MS = 6000
/** A plan that isn't enough is asked again when it was heard longer ago than this. */
const PLAN_TRUSTED_MS = 60_000
/** A click on the list's own button comes this soon after what its press did. */
const JUST_CLOSED_MS = 400
/** A mouse that went this far while its button was down dragged something. */
const DRAG_PX = 5
const TICK_MS = 1000
const STILL_MS = 300
const STIRRING_EVENTS = ["transitionrun", "transitionend", "animationstart", "animationend"]
/** What a click in the page is made of: all of it is the reader's pick while they pick. */
const PRESS_EVENTS = [
  "pointerdown",
  "pointerup",
  "mousedown",
  "mouseup",
  "touchstart",
  "touchend",
  "dblclick",
  "auxclick",
] as const

const NARROW_PX = 290
/** The hint shown while picking is this far down the window, at its middle (ui/pick-layer.tsx). */
const PICK_HINT_Y = 32
/** The site may open something over it meanwhile. */
const LOOK_AGAIN_MS = 250

/** One line in the bar, for what there is no translation for. */
export type PictureNote =
  | "nothing"
  | "unsupported"
  | "refused"
  | "unreadable"
  | "tooLong"
  | "failed"

/** What the bar offers beside a note; the others only say so. */
const NOTE_ACTIONS: Partial<Record<PictureNote, "retry" | "standard">> = {
  failed: "retry",
  tooLong: "standard",
}

export type PictureBar =
  | { type: "offer" }
  | { type: "working"; kind: ImageTranslationKind }
  | { type: "done"; kind: ImageTranslationKind }
  | { type: "note"; note: PictureNote; action: "retry" | "standard" | null }

export interface PictureView {
  id: string
  slot: HTMLElement
  bar: PictureBar
  barOut: boolean
  original: Original
  /** The picture has no room for the buttons' names. */
  narrow: boolean
}

export type Plan = MangaUsage["plan"]

export type PictureDialog =
  /** `plan`: null for someone who isn't signed in. */
  | { kind: "upgrade"; translation: ImageTranslationKind; plan: Plan | null }
  | Extract<MangaDialog, { kind: "quota" | "credit" }>

export interface PicturePassages {
  /** The picture's id. */
  id: string
  /** Where its bar is. */
  slot: HTMLElement
  texts: readonly ImageText[]
  /** Which way the translations run. */
  dir: "ltr" | "rtl"
  /** The one the reader picked, and the frame around it in the picture. */
  picked: ImageText | null
  mark: HTMLElement
}

export interface PictureSnapshot {
  pictures: readonly PictureView[]
  /**
   * A picture has a translation, be it while another is made, after that failed, or while the
   * original shows: the shortcut is bound on it, and a hold ends as it turns false.
   */
  isTranslated: boolean
  /** The two buttons come out by themselves on this page. */
  hasButtons: boolean
  /** What all but the bars is drawn in; null until any of it is wanted, and after a reset. */
  surface: Surface | null
  /** Undefined until it is known; null for someone who isn't signed in. */
  plan: Plan | null | undefined
  dialog: PictureDialog | null
  /** The passage a click picked, beside which its original shows. */
  card: PicturePassages | null
  /** Every passage of a picture. */
  list: PicturePassages | null
  menu: { image: HTMLImageElement; point: Point; wayIn: WayIn } | null
  picking: boolean
}

interface Shown {
  kind: ImageTranslationKind
  result: ImageTranslationResult
  prepared: PreparedPicture
}

interface Run {
  kind: ImageTranslationKind
  wayIn: WayIn
  startedAt: number
  abort: AbortController
}

interface Picture {
  id: string
  image: HTMLImageElement
  /** Names what the `<img>` shows (`pageKey`): once it is another one, all of this goes. */
  key: string
  overlay: ImageOverlay
  /** How the reader came to it last. */
  wayIn: WayIn
  /** The two buttons are out. */
  offered: boolean
  shown: Shown | null
  run: Run | null
  note: PictureNote | null
  noteTimer: ReturnType<typeof setTimeout> | undefined
  lastKind: ImageTranslationKind
  near: boolean
  hovered: boolean
  /** The reader turned it back to the original. */
  keepsOriginal: boolean
  doneAt: number
  /** Its passages are still to light up, once the reader can see that. */
  flashes: boolean
}

/** The passage under the pointer. */
interface Pointed {
  picture: Picture
  text: ImageText
  /** The site's element there, which the browser takes the cursor from. */
  element: Element
  hand: Animation
}

const HAS_KIND: Record<ImageTranslationKind, readonly Plan[]> = {
  standard: ["pro", "ultra"],
  advanced: ["ultra"],
}

const FAILURE_REASONS: Partial<Record<ImageTranslationFailure["kind"], AnalyticsFailureReason>> = {
  signedOut: "auth_required",
  plan: "tier_restricted",
  restricted: "tier_restricted",
  quota: "quota_exceeded",
  credit: "quota_exceeded",
  unsupported: "unsupported",
  refused: "refused",
  busy: "rate_limited",
  timeout: "timeout",
  failed: "provider_error",
}

/** A translation to show again without asking for it. */
interface Kept {
  result: ImageTranslationResult
  /** The colours behind the picture that it is for; null where none showed through. */
  behind: readonly string[] | null
}

/** What the bar says of a picture that couldn't be read, and what analytics does. */
const UNREADABLE: Record<
  MangaReadFailure["reason"],
  { note: PictureNote; reason: AnalyticsFailureReason }
> = {
  refused: { note: "unreadable", reason: "unreadable" },
  unreachable: { note: "failed", reason: "network" },
  unusable: { note: "unsupported", reason: "unsupported" },
}

export class PictureController {
  private config: Config | null = null
  private hasButtons = false
  private pictures = new Map<HTMLImageElement, Picture>()
  private results = new Map<string, Kept>()
  private nextId = 0
  private listeners = new Set<() => void>()
  private snapshot: PictureSnapshot
  private plan: Plan | null | undefined
  private planAskedAt = 0
  /** The reader was in another tab since they were refused, where they may have bought a plan. */
  private hasReturned = false
  private dialog: PictureDialog | null = null
  /** What the upgrade dialog was opened for, to take up with the kind the plan has. */
  private refused: { image: HTMLImageElement; wayIn: WayIn } | null = null
  private card: { picture: Picture; text: ImageText } | null = null
  private list: { picture: Picture; picked: ImageText | null } | null = null
  private menu: PictureSnapshot["menu"] = null
  private picking: { wayIn: WayIn; stop: AbortController } | null = null
  private listClosed: { id: string; at: number } | null = null
  /** The passage whose original the last press closed: the click that comes of it isn't another. */
  private pressClosed: ImageText | null = null
  private surface: Surface | null = null
  private originalsHeld = false

  private watching: AbortController | null = null
  private nearObserver: IntersectionObserver | null = null
  private resizeObserver: ResizeObserver | null = null
  private mutationObserver: MutationObserver | null = null
  private alignFrame: number | null = null
  private alignAll = false
  private trailFrame: number | null = null
  private stirredAt = 0
  private pointer: Point | null = null
  /** False while it is out of the window. */
  private isPointerHere = true
  private pointed: Pointed | null = null
  /** Where the button went down. */
  private pressed: Point | null = null
  /** Where the finger or button came up: Firefox on phones moves a click to a link nearby. */
  private released: Point | null = null

  constructor(private readonly gate: PictureGate) {
    this.snapshot = this.takeSnapshot()
  }

  // ---------------------------------------------------------------- for the UI

  subscribe = (listener: () => void) => {
    this.listeners.add(listener)
    return () => {
      this.listeners.delete(listener)
    }
  }

  getSnapshot = () => this.snapshot

  private takeSnapshot(): PictureSnapshot {
    const passagesOf = (picture: Picture, picked: ImageText | null) => ({
      id: picture.id,
      slot: picture.overlay.barSlot,
      texts: picture.shown?.result.type === "translated" ? picture.shown.result.texts : [],
      dir: getLanguageDirection(this.targetLanguage),
      picked,
      mark: picture.overlay.passageMark,
    })
    return {
      pictures: [...this.pictures.values()].flatMap((picture) => {
        const bar = barOf(picture)
        if (!bar) return []
        const { id, overlay, image } = picture
        const narrow = image.getBoundingClientRect().width < NARROW_PX
        return {
          id,
          slot: overlay.barSlot,
          bar,
          barOut: this.isBarOut(picture),
          original: this.originalOf(picture),
          narrow,
        }
      }),
      isTranslated: [...this.pictures.values()].some(({ shown }) => shown !== null),
      hasButtons: this.hasButtons,
      surface: this.surface,
      plan: this.plan,
      dialog: this.dialog,
      card: this.card && passagesOf(this.card.picture, this.card.text),
      list: this.list && passagesOf(this.list.picture, this.list.picked),
      menu: this.menu,
      picking: this.picking !== null,
    }
  }

  private emit() {
    for (const picture of this.pictures.values()) {
      const bar = barOf(picture)
      picture.overlay.setBar(!bar ? "none" : this.isBarOut(picture) ? "out" : "waiting")
    }
    this.updatePointed()
    this.markPassages()
    if (this.closeTop) window.addEventListener("keydown", this.onKeyDown, { capture: true })
    else window.removeEventListener("keydown", this.onKeyDown, { capture: true })
    this.snapshot = this.takeSnapshot()
    for (const listener of this.listeners) listener()
  }

  /** Puts the frames around the passage the reader picked, and the one the pointer is on. */
  private markPassages() {
    for (const picture of this.pictures.values()) {
      const picked = [this.card, this.list].map((open) => {
        if (open?.picture !== picture) return null
        return "text" in open ? open.text : open.picked
      })
      const text = picked[0] ?? picked[1]
      const prepared = picture.shown?.prepared
      const boxOf = (marked: ImageText | null | undefined) =>
        marked && prepared?.kind === "standard" ? passageBox(prepared, marked) : null
      picture.overlay.markPassage(boxOf(text))
      const under = this.pointed?.picture === picture ? this.pointed.text : null
      picture.overlay.pointAt(boxOf(under), under !== null && under === text)
    }
  }

  /** What is opened next goes where this picture is seen. */
  private follow(image: HTMLImageElement) {
    if (image.isConnected) this.moveInto(topLayerAround(image))
  }

  private moveInto(holder: Element | null) {
    if (holder === this.surface?.holder) return
    this.surface?.remove()
    // These are at a picture that is seen where they were. A dialog is at none, and goes along, as
    // when the site closes its own with that in it.
    this.card = null
    this.list = null
    this.menu = null
    this.surface = createSurface(holder, () => this.moveInto(null))
    this.emit()
  }

  /** Closes what is open; null for nothing. */
  private get closeTop(): (() => void) | null {
    if (this.dialog) return this.closeDialog
    if (this.menu) return this.closeMenu
    if (this.card) return this.closeCard
    return this.list ? this.closeList : null
  }

  /**
   * Escape is for what is open of ours first. A bar keeps its keys from the page, where the rest
   * would hear of them, and a site's dialog would close along with it.
   */
  private onKeyDown = (event: KeyboardEvent) => {
    if (event.key !== "Escape" || event.isComposing || !this.closeTop) return
    event.preventDefault()
    event.stopImmediatePropagation()
    this.closeTop()
  }

  /**
   * The pointer came to a picture's bar: a button's hint shows where the picture is seen. The site
   * may have closed the dialog with the picture in it since, and opened it again.
   */
  barEntered(id: string) {
    const picture = this.find(id)
    if (picture && !this.closeTop && !this.picking) this.follow(picture.image)
  }

  /** A bar was drawn: it may be wider than the last one. */
  barDrawn(id: string) {
    this.find(id)?.overlay.align()
  }

  private find(id: string): Picture | undefined {
    return [...this.pictures.values()].find((picture) => picture.id === id)
  }

  private isBarOut(picture: Picture): boolean {
    if (barOf(picture)?.type !== "done") return true
    return (
      isPhoneOrTabletBrowser() ||
      picture.hovered ||
      this.list?.picture === picture ||
      Date.now() - picture.doneAt < JUST_DONE_MS
    )
  }

  // ---------------------------------------------------------------- what the gate says

  /** `config`: null once picture translation is off in the tab. */
  gateChanged(config: Config | null, hasButtons: boolean) {
    const previous = this.config
    this.config = config
    this.hasButtons = hasButtons
    if (!config || (previous && previous.language.targetCode !== config.language.targetCode)) {
      this.reset()
      return
    }
    if (hasButtons) return
    for (const picture of [...this.pictures.values()]) {
      if (picture.offered && picture.wayIn === "picture_buttons") this.withdraw(picture)
    }
    this.emit()
  }

  private get targetLanguage(): LanguageTag {
    return this.config?.language.targetCode ?? "en"
  }

  /** Takes everything off the page. */
  private reset() {
    this.stopPicking()
    this.dialog = null
    this.menu = null
    for (const picture of [...this.pictures.values()]) this.remove(picture)
    this.surface?.remove()
    this.surface = null
    this.results.clear()
    this.emit()
  }

  // ---------------------------------------------------------------- the pictures

  private attach(image: HTMLImageElement, wayIn: WayIn): Picture | null {
    this.follow(image)
    const existing = this.pictures.get(image)
    if (existing) {
      existing.wayIn = wayIn
      return existing
    }
    const key = pageKey(image)
    if (key === null) return null
    const picture: Picture = {
      id: `picture-${this.nextId++}`,
      image,
      key,
      overlay: new ImageOverlay(image, () => this.onFit()),
      wayIn,
      offered: false,
      shown: null,
      run: null,
      note: null,
      noteTimer: undefined,
      lastKind: "standard",
      near: true,
      hovered: true,
      keepsOriginal: false,
      doneAt: 0,
      flashes: false,
    }
    this.pictures.set(image, picture)
    this.watch()
    this.nearObserver?.observe(image)
    this.resizeObserver?.observe(image)
    this.mutationObserver?.observe(image, {
      attributes: true,
      attributeFilter: ["src", "srcset", "class", "style"],
    })
    if (image.parentNode) this.mutationObserver?.observe(image.parentNode, { childList: true })
    return picture
  }

  private remove(picture: Picture) {
    picture.run?.abort.abort()
    picture.run = null
    clearTimeout(picture.noteTimer)
    if (picture.shown) releasePicture(picture.shown.prepared)
    picture.shown = null
    picture.overlay.destroy()
    this.pictures.delete(picture.image)
    this.nearObserver?.unobserve(picture.image)
    this.resizeObserver?.unobserve(picture.image)
    if (this.card?.picture === picture) this.card = null
    if (this.list?.picture === picture) this.list = null
    if (this.pictures.size === 0) this.unwatch()
  }

  /** The buttons go, and what was there before them is left. */
  private withdraw(picture: Picture) {
    picture.offered = false
    if (!barOf(picture)) this.remove(picture)
  }

  private setNote(picture: Picture, note: PictureNote | null) {
    clearTimeout(picture.noteTimer)
    picture.note = note
    if (note === null || NOTE_ACTIONS[note]) return
    picture.noteTimer = setTimeout(() => {
      picture.note = null
      this.withdraw(picture)
      this.emit()
    }, NOTE_MS)
  }

  // ---------------------------------------------------------------- the two kinds, offered

  /** Brings the two buttons out on a picture, unless something of ours is on it already. */
  offer(image: HTMLImageElement, wayIn: WayIn) {
    const existing = this.pictures.get(image)
    if (existing && barOf(existing)) {
      // The buttons came by themselves while the pointer was on its way to click.
      if (wayIn !== "picture_buttons") existing.wayIn = wayIn
      return
    }
    const picture = this.attach(image, wayIn)
    if (!picture) return
    picture.offered = true
    this.emit()
    picture.overlay.align(true)
    // For the mark on what the account's plan doesn't have.
    void this.askPlan(false).then(() => this.emit())
  }

  openMenu(image: HTMLImageElement, point: Point, wayIn: WayIn) {
    this.follow(image)
    this.menu = { image, point, wayIn }
    this.emit()
    void this.askPlan(false).then(() => this.emit())
  }

  closeMenu = () => {
    this.menu = null
    this.emit()
  }

  /** The reader wants no buttons on this site. */
  hideButtons() {
    for (const picture of [...this.pictures.values()]) if (picture.offered) this.withdraw(picture)
    this.emit()
    void store.set(writeConfigAtom, ({ imageTranslation }) => ({
      imageTranslation: {
        ...imageTranslation,
        buttonsHiddenPatterns: addSitePattern(
          imageTranslation.buttonsHiddenPatterns,
          window.location.hostname,
        ),
      },
    }))
    toastManager.add({
      id: PICTURE_CONTROLLER_TOAST_IDS.buttonsHidden,
      type: "success",
      title: i18n.t("imageTranslation.toast.buttonsHidden.title"),
      description: i18n.t("imageTranslation.toast.buttonsHidden.description"),
    })
  }

  // ---------------------------------------------------------------- a translation

  startById(id: string, kind: ImageTranslationKind) {
    const picture = this.find(id)
    if (picture) this.start(picture.image, kind, picture.wayIn)
  }

  retry(id: string) {
    const picture = this.find(id)
    if (picture) this.start(picture.image, picture.lastKind, picture.wayIn)
  }

  /** Whether a picture has a translation, or one on its way. */
  isTaken(image: HTMLImageElement): boolean {
    const picture = this.pictures.get(image)
    return !!picture && (picture.run !== null || picture.shown !== null)
  }

  /** The hover translation hotkey: translates a picture, or takes back what it did. */
  toggle(image: HTMLImageElement, wayIn: WayIn) {
    const picture = this.pictures.get(image)
    if (picture?.run) this.cancel(picture.id)
    else if (picture?.shown) this.restore(picture.id)
    else this.start(image, "standard", wayIn)
  }

  start(image: HTMLImageElement, kind: ImageTranslationKind, wayIn: WayIn) {
    const picture = this.attach(image, wayIn)
    if (!picture) {
      toastManager.add({ type: "warning", title: i18n.t("imageTranslation.note.unsupported") })
      return
    }
    // They have their picture, by another way than a click on it.
    if (this.picking) this.endPicking()
    if (picture.run?.kind === kind) return
    if (picture.shown?.kind === kind && !picture.run) {
      this.setNote(picture, null)
      this.keepOriginal(picture.id, false)
      this.emit()
      return
    }
    // One of the other kind on its way isn't wanted any more.
    picture.run?.abort.abort()
    picture.run = null
    picture.offered = false
    picture.lastKind = kind
    this.setNote(picture, null)
    void this.translate(picture, kind, wayIn).catch((error: unknown) => {
      log.error("A picture failed unexpectedly", { error })
    })
    this.emit()
    picture.overlay.align(true)
  }

  private async translate(picture: Picture, kind: ImageTranslationKind, wayIn: WayIn) {
    const run: Run = { kind, wayIn, startedAt: Date.now(), abort: new AbortController() }
    picture.run = run
    const isCurrent = () => picture.run === run && this.pictures.get(picture.image) === picture
    const targetLanguage = this.targetLanguage
    const colors = colorsBehind(picture.image)

    const kept = this.results.get(resultKey(kind, targetLanguage, picture.key))
    // A site may have gone from light to dark since.
    if (kept && (kept.behind === null || isNear(kept.behind, colors))) {
      const isShown = await this.show(picture, run, kept.result, targetLanguage).catch(() => false)
      if (isShown || !isCurrent()) return
    }
    if (kind === "advanced" && isTooLong(picture.image)) {
      this.end(picture, run, "tooLong", "validation")
      return
    }
    const plan = await this.planFor(kind)
    if (!isCurrent()) return
    if (plan !== undefined && (plan === null || !HAS_KIND[kind].includes(plan))) {
      this.refuse(picture, run, kind, plan)
      return
    }
    void this.showNoticeOnce()

    const answer: PictureAnswer = await translateImage(
      picture.image,
      kind,
      targetLanguage,
      colors,
      run.abort.signal,
    ).catch((error: unknown) => {
      if (!run.abort.signal.aborted) log.error("Could not translate a picture", { error })
      return { failure: { kind: "failed" } }
    })
    if (!isCurrent()) return
    if ("failure" in answer) {
      this.onFailure(picture, run, answer.failure)
      return
    }
    const { result, isSeeThrough } = answer
    this.keepResult(resultKey(kind, targetLanguage, picture.key), {
      result,
      behind: isSeeThrough ? colors : null,
    })
    try {
      if (!(await this.show(picture, run, result, targetLanguage))) return
    } catch (error) {
      log.warn("Could not draw a picture's translation", { error })
      if (isCurrent()) this.end(picture, run, "failed", "invalid_output")
      return
    }
    this.track(run, result.type === "translated" && result.texts.length === 0 ? "not_found" : null)
  }

  /** Puts a translation over its picture; false when something else came first. */
  private async show(
    picture: Picture,
    run: Run,
    result: ImageTranslationResult,
    targetLanguage: LanguageTag,
  ): Promise<boolean> {
    if (result.type === "translated" && result.texts.length === 0) {
      picture.run = null
      this.setNote(picture, "nothing")
      this.emit()
      return true
    }
    const prepared = await preparePicture(result, targetLanguage)
    if (picture.run !== run || this.pictures.get(picture.image) !== picture) {
      releasePicture(prepared)
      return false
    }
    if (picture.shown) releasePicture(picture.shown.prepared)
    picture.run = null
    picture.shown = { kind: run.kind, result, prepared }
    picture.doneAt = Date.now()
    this.closePassages(picture)
    picture.keepsOriginal = false
    picture.overlay.showOriginal(this.originalsHeld)
    picture.overlay.setResult(prepared)
    picture.overlay.align(true)
    picture.flashes = true
    // In a tab the reader has left, the next frame comes as they are back.
    this.scheduleAlign(true)
    // Nothing is written on it: the list is all there is to see.
    if (isTooDense(prepared)) {
      this.follow(picture.image)
      this.list = { picture, picked: null }
    }
    setTimeout(() => this.emit(), JUST_DONE_MS + 50)
    this.emit()
    return true
  }

  private keepResult(key: string, kept: Kept) {
    this.results.delete(key)
    this.results.set(key, kept)
    if (this.results.size > MAX_CACHED_RESULTS) {
      this.results.delete(this.results.keys().next().value!)
    }
  }

  /** A try that came to nothing, with a line that says so, or none where a dialog does. */
  private end(
    picture: Picture,
    run: Run,
    note: PictureNote | null,
    reason: AnalyticsFailureReason,
  ) {
    if (picture.run === run) picture.run = null
    this.track(run, reason)
    this.setNote(picture, note)
    if (note === null) this.withdraw(picture)
    this.emit()
  }

  private onFailure(picture: Picture, run: Run, failure: ImageTranslationFailure) {
    const reason = FAILURE_REASONS[failure.kind]!
    switch (failure.kind) {
      case "restricted":
        this.track(run, reason)
        this.reset()
        return
      case "signedOut":
        this.plan = null
        this.refuse(picture, run, run.kind, null)
        return
      case "plan":
        this.planAskedAt = 0
        if (failure.requiredPlan === "ultra") void this.refuseForUltra(picture, run)
        else this.refuse(picture, run, run.kind, "free")
        return
      case "quota": {
        const { remainingPages: left, pages: needed, plan, pools } = failure.data
        // The dialog says what the plan has, and the totals count given pages too.
        const { limitPages, resetAt } =
          pools?.find((pool) => pool.source === "plan") ?? failure.data
        const short = left > 0 ? { left, needed } : null
        this.follow(picture.image)
        this.openDialog({ kind: "quota", plan, limitPages, resetAt, short })
        this.end(picture, run, null, reason)
        return
      }
      case "credit":
        this.follow(picture.image)
        void this.openCreditDialog(failure.resetAt)
        this.end(picture, run, null, reason)
        return
      case "unreadable": {
        const { note, reason: why } = UNREADABLE[failure.reason]
        this.end(picture, run, note, why)
        return
      }
      case "unsupported":
      case "refused":
        this.end(picture, run, failure.kind, reason)
        return
      default:
        this.end(picture, run, "failed", reason)
    }
  }

  private track(run: Run, reason: AnalyticsFailureReason | null) {
    void trackFeatureUsed({
      ...BUILT_IN_AI_FEATURE_PROVIDER,
      feature: "image_translation",
      surface: run.wayIn,
      startedAt: run.startedAt,
      translation_kind: run.kind,
      target_language: this.targetLanguage,
      ...(reason ? { outcome: "failure", failure_reason: reason } : { outcome: "success" }),
    })
  }

  cancel(id: string) {
    const picture = this.find(id)
    if (!picture?.run) return
    picture.run.abort.abort()
    picture.run = null
    // Back to the two buttons, which go once the pointer leaves.
    picture.offered = !picture.shown && this.hasButtons && picture.hovered
    if (!picture.offered) this.withdraw(picture)
    this.emit()
  }

  /** Closes a line in the bar, or puts the site's own picture back. */
  restore(id: string) {
    const picture = this.find(id)
    if (!picture) return
    if (picture.note) {
      this.setNote(picture, null)
      this.withdraw(picture)
    } else {
      this.remove(picture)
    }
    this.emit()
  }

  /** The bar's eye: the site's own picture shows until the reader wants the translation back. */
  keepOriginal(id: string, keep: boolean) {
    const picture = this.find(id)
    if (!picture || picture.keepsOriginal === keep) return
    picture.keepsOriginal = keep
    picture.overlay.showOriginal(this.originalOf(picture) !== null)
    this.emit()
  }

  /** While the shortcut is held, every picture shows as the site has it. */
  holdOriginals = (held: boolean) => {
    this.originalsHeld = held
    for (const picture of this.pictures.values()) {
      picture.overlay.showOriginal(this.originalOf(picture) !== null)
    }
    this.emit()
  }

  private originalOf({ keepsOriginal }: Picture): Original {
    if (keepsOriginal) return "kept"
    return this.originalsHeld ? "held" : null
  }

  private async showNoticeOnce() {
    // Toasts are on the page: over a site's dialog, it is for the next picture.
    if (this.surface?.holder) return
    if (await storage.getItem<boolean>(NOTICE_SHOWN_KEY)) return
    await storage.setItem(NOTICE_SHOWN_KEY, true)
    toastManager.add({
      id: PICTURE_CONTROLLER_TOAST_IDS.notice,
      type: "info",
      title: i18n.t("imageTranslation.toast.notice"),
    })
  }

  // ---------------------------------------------------------------- the plan and the dialogs

  private async askPlan(fresh: boolean): Promise<Plan | null | undefined> {
    const answer = await this.gate.askPlan(fresh)
    this.plan = answer?.plan
    this.planAskedAt = answer?.askedAt ?? 0
    return this.plan
  }

  /**
   * The account's plan, as far as it decides anything: one that has the kind is good as it is
   * known, as the server has the last word. One that hasn't may have been bought since.
   */
  private async planFor(kind: ImageTranslationKind): Promise<Plan | null | undefined> {
    if (this.plan === undefined && (await this.askPlan(false)) === undefined) return undefined
    if (this.plan && HAS_KIND[kind].includes(this.plan)) return this.plan
    const isRecent = Date.now() - this.planAskedAt < PLAN_TRUSTED_MS
    if (isRecent && !this.hasReturned) return this.plan
    this.hasReturned = false
    return this.askPlan(true)
  }

  /** What was known of the plan was wrong, or nothing: a reader with Pro has the other kind. */
  private async refuseForUltra(picture: Picture, run: Run) {
    const plan = await this.askPlan(true)
    if (picture.run !== run) return
    this.refuse(picture, run, run.kind, plan === undefined || plan === "ultra" ? "pro" : plan)
  }

  private refuse(
    picture: Picture,
    run: Run,
    translation: ImageTranslationKind,
    plan?: Plan | null,
  ) {
    const { image, wayIn } = picture
    this.refused = { image, wayIn }
    this.follow(image)
    this.openDialog({ kind: "upgrade", translation, plan: plan === undefined ? "free" : plan })
    this.end(picture, run, null, plan === null ? "auth_required" : "tier_restricted")
    document.addEventListener("visibilitychange", () => (this.hasReturned = true), { once: true })
  }

  private openDialog(dialog: PictureDialog) {
    // Nothing is drawn over a picture that is in full screen by itself.
    if (document.fullscreenElement && !this.surface?.holder) {
      void document.exitFullscreen().catch(() => {})
    }
    // Everything was taken off the page while the dialog's numbers were asked for.
    if (!this.surface) this.moveInto(null)
    this.dialog = dialog
    this.emit()
  }

  private async openCreditDialog(resetAt: string | null) {
    const plan = (await getBuiltInAiUpgradePlan())?.plan ?? "ultra"
    const creditPack = plan !== "free" && (await canBuyCreditPack("aiCredit"))
    if (this.config) this.openDialog({ kind: "credit", plan, resetAt, creditPack })
  }

  closeDialog = () => {
    this.dialog = null
    this.emit()
  }

  /** From the dialog that offers Ultra: the kind the reader's plan has. */
  takeStandard() {
    const { refused } = this
    this.closeDialog()
    if (refused?.image.isConnected) this.start(refused.image, "standard", refused.wayIn)
  }

  // ---------------------------------------------------------------- the passages

  private closePassages(picture: Picture) {
    if (this.card?.picture === picture) this.card = null
    if (this.list?.picture === picture) this.list = null
  }

  closeCard = () => {
    if (!this.card) return
    this.pressClosed = this.card.text
    this.card = null
    this.emit()
  }

  closeList = () => {
    if (!this.list) return
    this.listClosed = { id: this.list.picture.id, at: Date.now() }
    this.list = null
    this.emit()
  }

  toggleList(id: string) {
    const picture = this.find(id)
    // The press of the button counts as one outside the list, and has closed it already.
    const { listClosed } = this
    const wasOpen = listClosed?.id === id && Date.now() - listClosed.at < JUST_CLOSED_MS
    if (!picture || wasOpen) return
    if (this.list?.picture === picture) {
      this.closeList()
      return
    }
    this.follow(picture.image)
    this.card = null
    this.list = { picture, picked: null }
    this.emit()
  }

  /** A row of the list: its passage gets the frame, and is brought above the list. */
  pickRow(text: ImageText) {
    if (!this.list) return
    this.list = { ...this.list, picked: text }
    this.emit()
    const { image, overlay } = this.list.picture
    const { passageMark } = overlay
    if (passageMark.isConnected) scrollToShow(image, passageMark, window.innerHeight / 2)
  }

  private pickPassage(picture: Picture, text: ImageText) {
    this.follow(picture.image)
    if (isPhoneOrTabletBrowser()) {
      this.list = { picture, picked: text }
    } else {
      const isOpen = this.card?.picture === picture && this.card.text === text
      const wasOpen = this.pressClosed === text
      this.pressClosed = null
      this.list = null
      this.card = isOpen || wasOpen ? null : { picture, text }
    }
    this.emit()
  }

  private passageUnder(point: Point) {
    for (const picture of this.pictures.values()) {
      const { shown, overlay, image, near } = picture
      if (shown?.kind !== "standard" || this.originalOf(picture) || !near) continue
      const place = overlay.toPicture(point)
      const text = place && passageAt(shown.prepared, place)
      if (text && isClickOn(image, point)) return { picture, text }
    }
    return null
  }

  /** Finds the passage a click would open where the pointer is, and shows a hand on it. */
  private updatePointed() {
    const { pointer, pointed } = this
    const isOn = pointer && this.isPointerHere && !this.picking
    const found = isOn ? this.passageUnder(pointer) : null
    const element = found ? elementsAt(pointer!)[0] : undefined
    if (!found || !element) {
      pointed?.hand.cancel()
      this.pointed = null
      return
    }
    if (element === pointed?.element) {
      this.pointed = { ...pointed, ...found }
      return
    }
    pointed?.hand.cancel()
    // Not a style of the site's element, which its scripts would hear of, and an editor save.
    const hand = element.animate({ cursor: ["pointer", "pointer"] }, { fill: "forwards" })
    this.pointed = { ...found, element, hand }
  }

  /** The pointer moved, or the page under it. */
  private followPointer() {
    const text = this.pointed?.text
    this.updatePointed()
    if (this.pointed?.text !== text) this.markPassages()
  }

  private onClick = (event: MouseEvent) => {
    // A pick of the picture, whatever is on it.
    if (this.picking) return
    const isPlain = !event.ctrlKey && !event.metaKey && !event.shiftKey && !event.altKey
    // Without `detail` it comes from the keyboard or a script, for the site's own element.
    if (event.button !== 0 || !isPlain || event.detail === 0) return
    const clicked = { x: event.clientX, y: event.clientY }
    const isTouch = (event as PointerEvent).pointerType === "touch"
    // A slider that was dragged, or text selected up to here.
    if (!isTouch && this.pressed && distance(this.pressed, clicked) > DRAG_PX) return
    const found = this.passageUnder((isTouch && this.released) || clicked)
    if (!found) return
    event.preventDefault()
    event.stopImmediatePropagation()
    this.pickPassage(found.picture, found.text)
  }

  // ---------------------------------------------------------------- picking a picture

  togglePicking(wayIn: WayIn) {
    if (this.picking) {
      this.stopPicking()
      this.emit()
      return
    }
    const stop = new AbortController()
    this.picking = { wayIn, stop }
    const follow = () => this.moveInto(topLayerAtHint())
    follow()
    const timer = setInterval(follow, LOOK_AGAIN_MS)
    stop.signal.addEventListener("abort", () => clearInterval(timer))
    const options = { capture: true, signal: stop.signal }
    let released: Point | null = null
    window.addEventListener(
      "pointerup",
      (event) => {
        released = { x: event.clientX, y: event.clientY }
      },
      options,
    )
    for (const type of PRESS_EVENTS) {
      window.addEventListener(
        type,
        (event) => {
          if (!isOurs(event)) event.stopImmediatePropagation()
        },
        { ...options, passive: true },
      )
    }
    window.addEventListener(
      "click",
      (event) => {
        if (isOurs(event)) return
        event.preventDefault()
        event.stopImmediatePropagation()
        const isTouch = event.pointerType === "touch"
        const point = (isTouch && released) || { x: event.clientX, y: event.clientY }
        const image = pickableAt(point)
        if (!image) return
        this.stopPicking()
        if (isTouch || isPhoneOrTabletBrowser()) this.openMenu(image, point, wayIn)
        else this.offer(image, wayIn)
        this.emit()
      },
      options,
    )
    window.addEventListener(
      "keydown",
      (event) => {
        if (event.key !== "Escape") return
        event.preventDefault()
        event.stopImmediatePropagation()
        this.stopPicking()
        this.emit()
      },
      options,
    )
    this.emit()
  }

  stopPicking() {
    this.picking?.stop.abort()
    this.picking = null
  }

  endPicking = () => {
    this.stopPicking()
    this.emit()
  }

  // ---------------------------------------------------------------- keeping up with the page

  /** Heard only while something of ours is on a picture. */
  private watch() {
    if (this.watching) return
    this.watching = new AbortController()
    this.pointer = this.gate.getPointer()
    const { signal } = this.watching
    const passive = { capture: true, passive: true, signal }
    window.addEventListener("click", this.onClick, { capture: true, signal })
    window.addEventListener("pointermove", this.onPointerMove, passive)
    window.addEventListener("pointerout", this.onPointerOut, passive)
    window.addEventListener(
      "pointerdown",
      ({ clientX, clientY }) => {
        this.pressed = { x: clientX, y: clientY }
        this.pressClosed = null
      },
      passive,
    )
    window.addEventListener(
      "pointerup",
      ({ clientX, clientY }) => {
        this.released = { x: clientX, y: clientY }
      },
      passive,
    )
    document.addEventListener("scroll", this.onScroll, passive)
    document.addEventListener("load", this.onLoad, passive)
    window.addEventListener("resize", () => this.scheduleAlign(), { signal })
    document.addEventListener("fullscreenchange", () => this.scheduleAlign(), { signal })
    window.addEventListener("pagehide", this.onPageHide, { signal })
    for (const type of STIRRING_EVENTS) document.addEventListener(type, this.stir, passive)
    this.nearObserver = new IntersectionObserver(this.onNear, { rootMargin: "150% 0px" })
    this.resizeObserver = new ResizeObserver(() => this.scheduleAlign())
    this.mutationObserver = new MutationObserver(() => {
      this.removeGone()
      this.scheduleAlign()
    })
    const tick = setInterval(() => {
      if (document.hidden) return
      this.removeGone()
      this.scheduleAlign()
    }, TICK_MS)
    signal.addEventListener("abort", () => clearInterval(tick))
  }

  private unwatch() {
    this.watching?.abort()
    this.watching = null
    this.nearObserver?.disconnect()
    this.resizeObserver?.disconnect()
    this.mutationObserver?.disconnect()
    if (this.alignFrame !== null) cancelAnimationFrame(this.alignFrame)
    if (this.trailFrame !== null) cancelAnimationFrame(this.trailFrame)
    this.alignFrame = null
    this.trailFrame = null
    // Not heard of from here on.
    this.pointer = null
    this.pressed = null
    this.released = null
  }

  /** Pictures that left the page, or whose element shows another one now. */
  private removeGone() {
    const gone = [...this.pictures.values()].filter(
      ({ image, key }) => !image.isConnected || pageKey(image) !== key,
    )
    for (const picture of gone) this.remove(picture)
    if (gone.length > 0) this.emit()
  }

  private onLoad = ({ target }: Event) => {
    if (!(target instanceof HTMLImageElement) || !this.pictures.has(target)) return
    this.removeGone()
    this.scheduleAlign()
  }

  private onNear = (entries: IntersectionObserverEntry[]) => {
    for (const { target, isIntersecting } of entries) {
      const picture = this.pictures.get(target as HTMLImageElement)
      if (!picture || picture.near === isIntersecting) continue
      picture.near = isIntersecting
      picture.overlay.setNear(isIntersecting)
      if (isIntersecting) picture.overlay.align(true)
    }
  }

  private onScroll = () => {
    this.scheduleAlign(true)
    // The page moved under a pointer that rests.
    this.updateHover()
  }

  private onPageHide = () => {
    for (const picture of [...this.pictures.values()]) if (picture.run) this.cancel(picture.id)
  }

  private onPointerMove = ({ clientX, clientY, pointerType }: PointerEvent) => {
    if (pointerType === "touch") return
    this.pointer = { x: clientX, y: clientY }
    this.isPointerHere = true
    this.updateHover()
    this.followPointer()
  }

  /**
   * Tells where the pointer is now too, with no move after it where that is in a frame, or where
   * the page moved under a pointer that rests.
   */
  private onPointerOut = ({ clientX, clientY, pointerType, relatedTarget }: PointerEvent) => {
    if (pointerType === "touch") return
    this.pointer = { x: clientX, y: clientY }
    this.isPointerHere = relatedTarget !== null
    this.followPointer()
  }

  private updateHover() {
    const { pointer } = this
    if (!pointer) return
    let changed = false
    for (const picture of [...this.pictures.values()]) {
      const hovered = picture.near && picture.overlay.holds(pointer)
      if (hovered === picture.hovered) continue
      picture.hovered = hovered
      changed = true
      if (!hovered && picture.offered) this.withdraw(picture)
    }
    if (!changed) return
    this.emit()
    // The site may show a picture in another way under the pointer, at once and without a word.
    if (this.watching) this.stir()
  }

  private scheduleAlign(scrolled = false) {
    this.alignAll ||= !scrolled
    if (this.alignFrame !== null) return
    this.alignFrame = requestAnimationFrame(() => {
      this.alignFrame = null
      const all = this.alignAll
      this.alignAll = false
      for (const { overlay, near } of this.pictures.values()) {
        if (!near) continue
        if (all) overlay.align(true)
        else overlay.followScroll()
      }
      for (const picture of this.pictures.values()) this.flash(picture)
      this.followPointer()
    })
  }

  /** Shows that the passages can be clicked: on a phone, where no pointer finds that, too. */
  private flash(picture: Picture) {
    const { shown, overlay } = picture
    if (!picture.flashes || !shown || this.originalOf(picture) || !overlay.isInView) return
    picture.flashes = false
    const { prepared } = shown
    if (prepared.kind === "advanced" || isTooDense(prepared)) return
    overlay.flashPassages(prepared.texts.map((text) => passageBox(prepared, text)))
  }

  /** Something on the page moves without a scroll, such as a slider: goes along until it is still. */
  private stir = () => {
    this.stirredAt = Date.now()
    this.trailFrame ??= requestAnimationFrame(this.trail)
  }

  private trail = () => {
    this.trailFrame = null
    for (const { overlay, near } of this.pictures.values()) {
      if (near && overlay.trail()) this.stirredAt = Date.now()
    }
    if (Date.now() - this.stirredAt < STILL_MS) {
      this.trailFrame = requestAnimationFrame(this.trail)
    } else {
      this.scheduleAlign()
    }
  }

  /** Passages were set anew: the frame around one may have to grow or shrink. */
  private onFit() {
    if (this.card || this.list || this.pointed) queueMicrotask(() => this.emit())
  }
}

function barOf({ run, note, shown, offered }: Picture): PictureBar | null {
  if (run) return { type: "working", kind: run.kind }
  if (note) return { type: "note", note, action: NOTE_ACTIONS[note] ?? null }
  if (shown) return { type: "done", kind: shown.kind }
  return offered ? { type: "offer" } : null
}

/**
 * What the browser shows above the page where the hint of picking goes: under a dialog or a menu of
 * the site's, its button couldn't be reached, and every other click is a pick.
 */
function topLayerAtHint(): Element | null {
  const x = (readInPagePanelLeft() ?? window.innerWidth) / 2
  const front = elementsAt({ x, y: PICK_HINT_Y }).find(
    (element) => !element.hasAttribute(OVERLAY_HOST_ATTRIBUTE),
  )
  if (!front || front.contains(document.body)) return null
  return isInTopLayer(front) ? front : topLayerAround(front)
}

function distance(a: Point, b: Point): number {
  return Math.hypot(a.x - b.x, a.y - b.y)
}

function resultKey(kind: ImageTranslationKind, targetLanguage: LanguageTag, key: string): string {
  return `${kind}|${targetLanguage}|${key}`
}

function isTooLong(image: HTMLImageElement): boolean {
  const { width, height } = ownSize(image)
  return Math.max(width, height) > Math.min(width, height) * IMAGE_REDRAW_MAX_ASPECT
}

/** Whether an event is on something of the extension's own, such as the bar shown while picking. */
function isOurs(event: Event): boolean {
  return event
    .composedPath()
    .some((node) => node instanceof Element && node.hasAttribute(OVERLAY_HOST_ATTRIBUTE))
}
