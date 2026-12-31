import type { PictureController, WayIn } from "./controller"
import type { Config } from "@/types/config/config"
import type { Point } from "@/types/dom"
import type { ImageTranslationKind } from "@/utils/image-translation/contract"
import type { ImageTranslationPlan } from "@/utils/image-translation/protocol"
import { toastManager } from "@/components/ui/base-ui/toast"
import { isFeatureOn } from "@/utils/features"
import { i18n } from "@/utils/i18n"
import { createLogger } from "@/utils/logging/logger"
import { watchMangaAccess } from "@/utils/manga/access"
import { sendMessage } from "@/utils/message"
import { isPhoneOrTabletBrowser } from "@/utils/side-panel"
import { urlMatchesPattern } from "@/utils/url-pattern"
import { imageAddress } from "../manga/capture"
import { BUTTONS_MIN_SIZE, pictureAt, POINTED_MIN_SIZE } from "./find-picture"

// The part of picture translation that is on every page: whether it is on here, and the first
// sign that the reader wants it. All the rest is loaded then (./controller.ts, ./ui).

const log = createLogger("image-translation")

/** The pointer has to rest on a picture this long before the buttons come out. */
const REST_MS = 400

export const PICTURE_TOAST_IDS = {
  notAPicture: "picture-not-a-picture",
  inFrame: "picture-in-frame",
} as const

export interface PictureGateState {
  config: Config
  /** The page is translated in this tab. */
  pageTranslated: boolean
  /** Manga translation is on in this tab: its pages are pictures, and it has their corners. */
  mangaOn: boolean
}

const ANY_SIZE = { width: 1, height: 1 }

export class PictureGate {
  private state: PictureGateState | null = null
  private allowed = false
  private stopWatching: (() => void) | null = null
  private hearing: AbortController | null = null
  private pointing: AbortController | null = null
  private controller: PictureController | null = null
  private loading: Promise<PictureController | null> | null = null
  private listeners = new Set<() => void>()
  /** The last picture menu the browser opened on the page. */
  private rightClicked: { point: Point; target: EventTarget | null } | null = null
  private pointer: (Point & { at: number }) | null = null
  private restTimer: ReturnType<typeof setTimeout> | undefined
  private plan: ImageTranslationPlan | null = null

  subscribe = (listener: () => void) => {
    this.listeners.add(listener)
    return () => {
      this.listeners.delete(listener)
    }
  }

  /** The controller, once something wanted it. */
  getController = () => this.controller

  update(state: PictureGateState) {
    const wasTranslated = this.state?.pageTranslated ?? false
    this.state = state
    this.stopWatching ??= watchMangaAccess((allowed) => {
      this.allowed = allowed
      this.apply()
    })
    if (state.pageTranslated && !wasTranslated && isFeatureOn(state.config, "imageTranslation")) {
      // Kept for a day by the background: most of the times nothing is asked of the server.
      void sendMessage("getMangaAccess", { anyPage: true }).catch(() => {})
    }
    this.apply()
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
    const { state } = this
    return (
      state !== null &&
      this.allowed &&
      !state.mangaOn &&
      isFeatureOn(state.config, "imageTranslation")
    )
  }

  /** Whether the buttons come out by themselves over a picture. */
  private get hasButtons(): boolean {
    const { state } = this
    if (!state || !this.isOn || !state.pageTranslated || isPhoneOrTabletBrowser()) return false
    const { buttonsVisible, buttonsHiddenPatterns } = state.config.imageTranslation
    return (
      buttonsVisible &&
      !buttonsHiddenPatterns.some((pattern) => urlMatchesPattern(window.location.href, pattern))
    )
  }

  private apply() {
    if (this.isOn && !this.hearing) {
      this.hearing = new AbortController()
      window.addEventListener("contextmenu", this.onContextMenu, {
        capture: true,
        passive: true,
        signal: this.hearing.signal,
      })
    } else if (!this.isOn) {
      this.hearing?.abort()
      this.hearing = null
      this.rightClicked = null
    }
    if (this.hasButtons && !this.pointing) {
      this.pointing = new AbortController()
      window.addEventListener("pointermove", this.onPointerMove, {
        capture: true,
        passive: true,
        signal: this.pointing.signal,
      })
    } else if (!this.hasButtons) {
      this.pointing?.abort()
      this.pointing = null
      clearTimeout(this.restTimer)
      this.restTimer = undefined
    }
    this.controller?.gateChanged(this.isOn ? this.state!.config : null, this.hasButtons)
    for (const listener of this.listeners) listener()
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
    if (!pointer || !this.hasButtons) return
    // One timer for a whole move, which may be hundreds of events.
    const left = pointer.at + REST_MS - performance.now()
    if (left > 4) {
      this.restTimer = setTimeout(this.onRest, left)
      return
    }
    const image = pictureAt(pointer, BUTTONS_MIN_SIZE)
    if (!image) return
    void this.load().then((controller) => {
      // Somewhere else by now, as the first time the code is loaded.
      if (this.pointer !== pointer || !this.hasButtons) return
      controller?.offer(image, "picture_buttons")
    })
  }

  // ---------------------------------------------------------------- the other ways in

  private onContextMenu = (event: MouseEvent) => {
    this.rightClicked = {
      point: { x: event.clientX, y: event.clientY },
      target: event.composedPath()[0] ?? null,
    }
  }

  /** The picture whose right-click menu an item was picked in. */
  private findRightClicked(address: string): HTMLImageElement | null {
    const clicked = this.rightClicked
    if (clicked?.target instanceof HTMLImageElement) return clicked.target
    const under = clicked && pictureAt(clicked.point, ANY_SIZE)
    if (under && imageAddress(under) === address) return under
    return [...document.images].find((image) => imageAddress(image) === address) ?? null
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

  /** The key goes on doing what it did for an account whose plan has no picture translation. */
  private get hasHotkey(): boolean {
    return this.isOn && (this.plan?.plan === "pro" || this.plan?.plan === "ultra")
  }

  hotkeyPictureAt = (point: Point): HTMLImageElement | null =>
    this.hasHotkey ? pictureAt(point, POINTED_MIN_SIZE) : null

  prepareHotkey = async (point: Point): Promise<void> => {
    if (this.isOn && pictureAt(point, POINTED_MIN_SIZE)) await this.askPlan(false)
  }

  toggleByHotkey = (image: HTMLImageElement): boolean => {
    if (!this.hasHotkey) return false
    void this.load().then((controller) => controller?.toggle(image, "shortcut"))
    return true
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
