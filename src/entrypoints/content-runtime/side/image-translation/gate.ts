import type { LanguageTag } from "@read-frog/definitions"
import type { PictureController, WayIn } from "./controller"
import type { Config } from "@/types/config/config"
import type { Point } from "@/types/dom"
import type { ImageTranslationKind } from "@/utils/image-translation/contract"
import type { ImageTranslationPlan } from "@/utils/image-translation/protocol"
import { isSameLanguage } from "@read-frog/definitions"
import { toastManager } from "@/components/ui/base-ui/toast"
import { isFeatureOn } from "@/utils/features"
import { i18n } from "@/utils/i18n"
import { createLogger } from "@/utils/logging/logger"
import { watchMangaAccess } from "@/utils/manga/access"
import { sendMessage } from "@/utils/message"
import { isPhoneOrTabletBrowser } from "@/utils/side-panel"
import { urlMatchesPattern } from "@/utils/url-pattern"
import { URL_CHANGE_EVENT } from "../../host/listen"
import { imageAddress } from "../manga/capture"
import { BUTTONS_MIN_SIZE, pictureAt, pictureClearOfText, POINTED_MIN_SIZE } from "./find-picture"
import { findPageLanguage } from "./page-language"

// The part of picture translation that is on every page: whether it is on here, and the first
// sign that the reader wants it. All the rest is loaded then (./controller.ts, ./ui).

const log = createLogger("image-translation")

/** The pointer has to rest on a picture this long before the buttons come out. */
const REST_MS = 400
/** The hotkey waits this long at most to hear of the account's plan. */
const HOTKEY_PLAN_WAIT_MS = 2000
/** A plan without picture translation is asked again after this: a better one may be bought by then. */
const NO_PICTURES_TTL_MS = 60_000

export const PICTURE_TOAST_IDS = {
  notAPicture: "picture-not-a-picture",
  inFrame: "picture-in-frame",
} as const

export interface PictureGateState {
  config: Config
  /** The page is translated in this tab. */
  pageTranslated: boolean
  /** Manga translation is on in this page: its own are pictures, and it has their corners. */
  mangaOn: boolean
}

const ANY_SIZE = { width: 1, height: 1 }

const hasPictures = (plan: ImageTranslationPlan | null) =>
  plan?.plan === "pro" || plan?.plan === "ultra"

/** Whether the plan is known to have no picture translation, by what was heard lately. */
const lacksPictures = (plan: ImageTranslationPlan | null) =>
  plan !== null && !hasPictures(plan) && Date.now() - plan.askedAt < NO_PICTURES_TTL_MS

/** Whether picture translation can be used here by an account that is let in. */
const isOnIn = (state: PictureGateState | null): state is PictureGateState =>
  state !== null && !state.mangaOn && isFeatureOn(state.config, "imageTranslation")

/** Whether a page is in a language the reader reads, by their settings; null: it isn't known. */
const isReadable = (pageLanguage: LanguageTag | null, { language, pageTranslation }: Config) =>
  pageLanguage !== null &&
  [language.targetCode, ...pageTranslation.page.skipLanguages].some((read) =>
    isSameLanguage(read, pageLanguage),
  )

export class PictureGate {
  private state: PictureGateState | null = null
  private allowed = false
  /** The address of the last page whose pictures had the access asked for. */
  private askedFor: string | null = null
  /** The page's language when the pointer last rested on a picture; undefined before it did. */
  private pageLanguage: LanguageTag | null | undefined
  private stopWatching: (() => void) | null = null
  private hearing: AbortController | null = null
  private pointing: AbortController | null = null
  private controller: PictureController | null = null
  private loading: Promise<PictureController | null> | null = null
  private listeners = new Set<() => void>()
  /** The last right-click on the page, on whatever it was. */
  private rightClicked: { point: Point; target: EventTarget | null } | null = null
  private pointer: (Point & { at: number }) | null = null
  private restTimer: ReturnType<typeof setTimeout> | undefined
  private plan: ImageTranslationPlan | null = null
  /** Whether manga translation is on in the page, as the right-click menu was told. */
  private toldMangaOn: boolean | null = null

  subscribe = (listener: () => void) => {
    this.listeners.add(listener)
    return () => {
      this.listeners.delete(listener)
    }
  }

  /** The controller, once something wanted it. */
  getController = () => this.controller

  /** Where the pointer is; null while that isn't heard of. */
  getPointer(): Point | null {
    return this.pointing && this.pointer && { x: this.pointer.x, y: this.pointer.y }
  }

  update(state: PictureGateState) {
    const wasTranslated = this.state?.pageTranslated ?? false
    this.state = state
    this.stopWatching ??= this.startWatching()
    if (state.pageTranslated && !wasTranslated && isFeatureOn(state.config, "imageTranslation")) {
      this.askAccess()
    }
    this.apply()
  }

  /** The answer comes to `watchMangaAccess`. */
  private askAccess() {
    // Kept for an hour by the background: most of the times nothing is asked of the server.
    void sendMessage("getMangaAccess", { anyPage: true }).catch(() => {})
  }

  private startWatching(): () => void {
    window.addEventListener("pageshow", this.onPageShow)
    const unwatch = watchMangaAccess((allowed) => {
      const isLetIn = allowed && !this.allowed
      this.allowed = allowed
      this.apply()
      // The pointer may be at rest on a picture since before the answer.
      if (isLetIn && this.restTimer === undefined) this.onRest()
    })
    return () => {
      window.removeEventListener("pageshow", this.onPageShow)
      unwatch()
    }
  }

  dispose() {
    this.stopWatching?.()
    this.stopWatching = null
    this.state = null
    this.apply()
  }

  /** Whether picture translation can be used in the tab at all. */
  getIsOn = () => this.isOn

  private get isOn(): boolean {
    return this.allowed && isOnIn(this.state)
  }

  /** Whether the buttons may come out in this tab, on one page or another of the site. */
  private get mayHaveButtons(): boolean {
    const { state } = this
    return (
      isOnIn(state) && state.config.imageTranslation.buttonsVisible && !isPhoneOrTabletBrowser()
    )
  }

  private get isSiteHidden(): boolean {
    const patterns = this.state?.config.imageTranslation.buttonsHiddenPatterns ?? []
    return patterns.some((pattern) => urlMatchesPattern(window.location.href, pattern))
  }

  /** Whether the page needs translating, as far as it was looked at. */
  private get isPageForButtons(): boolean {
    const { state, pageLanguage } = this
    if (!state || !this.mayHaveButtons || this.isSiteHidden) return false
    if (state.pageTranslated) return true
    return pageLanguage !== undefined && !isReadable(pageLanguage, state.config)
  }

  /** Whether the buttons come out by themselves over a picture. */
  get hasButtons(): boolean {
    return this.allowed && this.isPageForButtons
  }

  private apply() {
    if (this.isOn && !this.hearing) {
      this.hearing = new AbortController()
      window.addEventListener("contextmenu", this.onContextMenu, {
        capture: true,
        passive: true,
        signal: this.hearing.signal,
      })
      // A site the buttons are hidden on may be a part of a website only.
      window.addEventListener(URL_CHANGE_EVENT, () => this.apply(), {
        signal: this.hearing.signal,
      })
    } else if (!this.isOn) {
      this.hearing?.abort()
      this.hearing = null
      this.rightClicked = null
    }
    // Heard for an account that isn't let in too: the server is asked once the pointer rests.
    if (this.mayHaveButtons && !this.pointing) {
      this.pointing = new AbortController()
      window.addEventListener("pointermove", this.onPointerMove, {
        capture: true,
        passive: true,
        signal: this.pointing.signal,
      })
    } else if (!this.mayHaveButtons) {
      this.pointing?.abort()
      this.pointing = null
      this.pointer = null
      clearTimeout(this.restTimer)
      this.restTimer = undefined
    }
    this.controller?.gateChanged(this.isOn ? this.state!.config : null)
    this.tellMenu()
    for (const listener of this.listeners) listener()
  }

  /**
   * The browser's right-click menu is the same for every tab: the background leaves its items for
   * pictures out while the page in front has manga translation on. Each page says so itself, also
   * that it hasn't, as the last one in the tab may have had it.
   */
  private tellMenu = () => {
    const mangaOn = this.state?.mangaOn ?? false
    if (!this.allowed || mangaOn === this.toldMangaOn || isPhoneOrTabletBrowser()) return
    // Loaded ahead, it isn't the one in front yet, and may never be.
    if ((document as Document & { prerendering?: boolean }).prerendering) {
      document.addEventListener("prerenderingchange", this.tellMenu, { once: true })
      return
    }
    this.toldMangaOn = mangaOn
    void sendMessage("mangaPageChanged", { on: mangaOn }).catch(() => {})
  }

  /** The browser brought the page back as it was left: others were in the tab since. */
  private onPageShow = (event: PageTransitionEvent) => {
    if (!event.persisted) return
    this.toldMangaOn = null
    this.tellMenu()
  }

  /** The code for all that happens from here on; null once it is off again, or can't be loaded. */
  private async load(): Promise<PictureController | null> {
    this.loading ??= import("./controller").then(
      ({ PictureController }) => {
        this.controller = new PictureController(this)
        this.apply()
        return this.controller
      },
      (error: unknown) => {
        log.warn("Could not load picture translation", { error })
        this.loading = null
        return null
      },
    )
    const controller = await this.loading
    return this.isOn ? controller : null
  }

  // ---------------------------------------------------------------- the pointer at rest

  private onPointerMove = ({ clientX, clientY, pointerType }: PointerEvent) => {
    if (pointerType === "touch") return
    this.pointer = { x: clientX, y: clientY, at: performance.now() }
    this.restTimer ??= setTimeout(this.onRest, REST_MS)
  }

  private onRest = () => {
    this.restTimer = undefined
    const { pointer } = this
    if (!pointer || !this.mayHaveButtons) return
    // One timer for a whole move, which may be hundreds of events.
    const left = pointer.at + REST_MS - performance.now()
    if (left > 4) {
      this.restTimer = setTimeout(this.onRest, left)
      return
    }
    // Nothing more to find out on this page for an account that isn't let in.
    const isAsked = this.askedFor === window.location.href
    if ((!this.allowed && isAsked) || this.isSiteHidden) return
    const image = pictureAt(pointer, BUTTONS_MIN_SIZE)
    if (image) void this.onRestOver(image)
  }

  private async onRestOver(image: HTMLImageElement) {
    const { pointer } = this
    const { href } = window.location
    // Each time anew: many sites show another page without loading one, its words after its address.
    if (!this.state?.pageTranslated) this.pageLanguage = await findPageLanguage()
    if (!this.isPageForButtons) return
    if (this.askedFor !== href) {
      this.askedFor = href
      this.askAccess()
    }
    if (!this.allowed) return
    const controller = await this.load()
    // Somewhere else by now, as the first time the code is loaded.
    if (this.pointer !== pointer || window.location.href !== href || !this.hasButtons) return
    controller?.offer(image, "picture_buttons")
  }

  // ---------------------------------------------------------------- the other ways in

  private onContextMenu = (event: MouseEvent) => {
    this.rightClicked = {
      point: { x: event.clientX, y: event.clientY },
      target: event.composedPath()[0] ?? null,
    }
  }

  /**
   * The picture whose right-click menu an item was picked in. The last right-click the page saw may
   * be an older one: Firefox shows its menu on Shift+right-click without an event. Firefox has no
   * address for a picture whose blob is revoked.
   */
  private findRightClicked(address: string): HTMLImageElement | null {
    const clicked = this.rightClicked
    const target = clicked?.target instanceof HTMLImageElement ? clicked.target : null
    const under = clicked && pictureAt(clicked.point, ANY_SIZE)
    const isIt = (image: HTMLImageElement | null) => image && imageAddress(image) === address
    return [target, under, ...document.images].find(isIt) ?? target
  }

  async translateFromContextMenu(kind: ImageTranslationKind, address: string, inFrame: boolean) {
    if (!this.isOn) return
    if (inFrame) {
      toastManager.add({
        id: PICTURE_TOAST_IDS.inFrame,
        type: "warning",
        title: i18n.t("imageTranslation.toast.inFrame"),
      })
      return
    }
    const image = this.findRightClicked(address)
    if (!image) {
      toastManager.add({
        id: PICTURE_TOAST_IDS.notAPicture,
        type: "warning",
        title: i18n.t("imageTranslation.note.unsupported"),
      })
      return
    }
    const controller = await this.load()
    controller?.start(image, kind, "context_menu")
  }

  async startPicking(wayIn: WayIn) {
    const controller = await this.load()
    controller?.togglePicking(wayIn)
  }

  openMenuAt = (point: Point): boolean => {
    const image = this.isOn ? pictureAt(point, POINTED_MIN_SIZE) : null
    if (!image) return false
    void this.load().then((controller) => controller?.openMenu(image, point, "picture_buttons"))
    return true
  }

  // ---------------------------------------------------------------- the hover translation hotkey

  hotkeyPictureAt = (point: Point, block: Element | null): HTMLImageElement | null => {
    const isLacking = lacksPictures(this.plan)
    if (!this.isOn || (isLacking && !this.controller)) return null
    const picture = pictureClearOfText(point, POINTED_MIN_SIZE, block)
    // The key goes on doing what it did for an account whose plan has no picture translation.
    return picture && (!isLacking || this.controller?.isTaken(picture)) ? picture : null
  }

  toggleByHotkey = async (image: HTMLImageElement): Promise<boolean> => {
    if (!this.isOn) return false
    // To take a translation off, no plan is needed.
    if (this.controller?.isTaken(image)) {
      this.controller.toggle(image, "shortcut")
      return true
    }
    const tooLate = new Promise<null>((resolve) => setTimeout(resolve, HOTKEY_PLAN_WAIT_MS, null))
    if (!hasPictures(await Promise.race([this.askPlanForHotkey(), tooLate]))) return false
    void this.load().then((controller) => controller?.toggle(image, "shortcut"))
    return true
  }

  private async askPlanForHotkey(): Promise<ImageTranslationPlan | null> {
    const kept = await this.askPlan(false)
    return !kept || hasPictures(kept) || lacksPictures(kept) ? kept : this.askPlan(true)
  }

  // ---------------------------------------------------------------- the account's plan

  /** What is known of the plan; the background keeps it a while, for every tab. */
  async askPlan(fresh: boolean): Promise<ImageTranslationPlan | null> {
    try {
      this.plan = await sendMessage("getImageTranslationPlan", { fresh })
    } catch {
      this.plan = null
    }
    return this.plan
  }
}

let gate: PictureGate | null = null

export function getPictureGate(): PictureGate {
  gate ??= new PictureGate()
  return gate
}
