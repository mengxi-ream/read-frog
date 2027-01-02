import type { AdapterContext } from "./adapter-context"
import type { SubtitlesProvidersAdapter } from "./subtitles-providers-adapter"
import { toastManager } from "@/components/ui/base-ui/toast"
import { getLocalConfig } from "@/utils/config/storage"
import { TRANSLATE_BUTTON_CONTAINER_ID } from "@/utils/constants/subtitles"
import { waitForElement } from "@/utils/dom/wait-for-element"
import { i18n } from "@/utils/i18n"
import { removeReactShadowHost } from "@/utils/react-shadow-host/create-shadow-host"
import { subtitlesPositionAtom, subtitlesStore } from "../atoms"
import { renderSubtitlesTranslateButton } from "../renderer/render-translate-button"
import { SubtitlesScheduler } from "../subtitles-scheduler"

type PlayerAttachmentDeps = Pick<AdapterContext, "config" | "lifecycle"> & {
  adapter: SubtitlesProvidersAdapter
  onPlayerReady: () => Promise<void>
  isOtherVideo: () => boolean
  onVideoReplaced: () => void
}

/** Between them, one comes from any element that has the video, playing or paused. */
const VIDEO_IN_USE_EVENTS = ["loadeddata", "timeupdate"] as const

export class PlayerAttachment {
  private readonly config: PlayerAttachmentDeps["config"]
  private readonly lifecycle: PlayerAttachmentDeps["lifecycle"]
  private readonly adapter: PlayerAttachmentDeps["adapter"]
  private readonly onPlayerReady: PlayerAttachmentDeps["onPlayerReady"]
  private readonly isOtherVideo: PlayerAttachmentDeps["isOtherVideo"]
  private readonly onVideoReplaced: PlayerAttachmentDeps["onVideoReplaced"]
  subtitlesScheduler: SubtitlesScheduler | null = null
  private videoWatch: AbortController | null = null

  constructor({
    config,
    lifecycle,
    adapter,
    onPlayerReady,
    isOtherVideo,
    onVideoReplaced,
  }: PlayerAttachmentDeps) {
    this.config = config
    this.lifecycle = lifecycle
    this.adapter = adapter
    this.onPlayerReady = onPlayerReady
    this.isOtherVideo = isOtherVideo
    this.onVideoReplaced = onVideoReplaced
  }

  async restorePosition() {
    const config = await getLocalConfig()
    const position = config?.videoSubtitles?.position
    if (position) {
      subtitlesStore.set(subtitlesPositionAtom, { ...position })
    }
  }

  destroyScheduler() {
    this.videoWatch?.abort()
    this.videoWatch = null
    this.subtitlesScheduler?.reset()
    this.subtitlesScheduler?.stop()
    this.subtitlesScheduler = null
  }

  private async initializeScheduler() {
    const generation = this.lifecycle.playerGeneration.current()
    const video = (await waitForElement(
      this.config.selectors.video,
      (el) => !!el.closest(this.config.selectors.playerContainer),
    )) as HTMLVideoElement | null

    // Waited on a player the page has since left or replaced: no scheduler, and nothing missing.
    if (this.lifecycle.isPlayerSuperseded(generation)) return
    if (!video) {
      toastManager.add({ type: "error", title: i18n.t("subtitles.errors.videoNotFound") })
      return
    }

    this.subtitlesScheduler = new SubtitlesScheduler({ videoElement: video })
    this.subtitlesScheduler.start()
    this.subtitlesScheduler.hide()
    this.videoWatch = new AbortController()
    for (const type of VIDEO_IN_USE_EVENTS) {
      document.addEventListener(type, this.followReplacedVideo, {
        capture: true,
        signal: this.videoWatch.signal,
      })
    }
  }

  /**
   * A player can throw its video element away for a new one without a navigation: YouTube's phone
   * site does as playback starts, where the browser blocked autoplay. The old one never ticks
   * again, so subtitles that kept to it would stay blank.
   */
  private readonly followReplacedVideo = ({ target }: Event) => {
    const scheduler = this.subtitlesScheduler
    if (!scheduler || scheduler.getVideoElement().isConnected) return
    if (!(target instanceof HTMLVideoElement) || !target.matches(this.config.selectors.video)) {
      return
    }
    // The next video's: the change of video sets up anew for it.
    if (this.isOtherVideo()) return
    scheduler.followVideo(target)
    this.onVideoReplaced()
  }

  async attachPlayer() {
    const generation = this.lifecycle.playerGeneration.current()
    void this.renderTranslateButton()
    await this.initializeScheduler()
    // Left or reset while it waited: the init that follows the player starts subtitles.
    if (this.lifecycle.isPlayerSuperseded(generation)) return
    await this.onPlayerReady()
  }

  removeTranslateButton() {
    const toggleButton = document.getElementById(TRANSLATE_BUTTON_CONTAINER_ID)
    if (toggleButton) removeReactShadowHost(toggleButton)
  }

  private async renderTranslateButton() {
    const controlsBar = this.config.selectors.controlsBar
    if (!controlsBar) {
      return
    }

    const generation = this.lifecycle.playerGeneration.current()
    const container = await waitForElement(controlsBar)
    if (this.lifecycle.isPlayerSuperseded(generation)) return
    if (!container) {
      if (!this.config.embedded) {
        toastManager.add({
          type: "error",
          title: i18n.t("subtitles.errors.controlsBarNotFound"),
        })
      }
      return
    }

    const existingButton = container.querySelector<HTMLElement>(`#${TRANSLATE_BUTTON_CONTAINER_ID}`)
    if (existingButton) {
      removeReactShadowHost(existingButton)
    }

    const toggleButton = renderSubtitlesTranslateButton({
      adapter: this.adapter,
      height: this.config.translateButtonHeight,
    })

    if (this.config.embedded) {
      container.appendChild(toggleButton)
    } else {
      container.insertBefore(toggleButton, container.firstChild)
    }
  }
}
