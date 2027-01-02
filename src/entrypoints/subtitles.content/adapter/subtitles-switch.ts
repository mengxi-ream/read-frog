import type { AdapterContext } from "./adapter-context"
import type { NativeCaptions } from "./native-captions"
import type { SourceSubtitlesCache } from "./source-subtitles-cache"
import type { SubtitlesSession } from "./subtitles-session"
import type { SubtitlesStarter, SubtitlesStartOptions } from "./subtitles-starter"
import type { SubtitlesSource } from "@/utils/constants/subtitles"
import type { SubtitlesFetcher } from "@/utils/subtitles/fetchers/types"
import type { GetWantedLanguage } from "@/utils/subtitles/fetchers/wanted-tracks"
import { getLocalConfig } from "@/utils/config/storage"
import { SUBTITLES_SOURCE } from "@/utils/constants/subtitles"
import { sourceTrackAtom, subtitlesSourceAtom, subtitlesStore, translatedTrackAtom } from "../atoms"
import { getLoadingMessage } from "./subtitles-starter"

export type SubtitlesFetcherFactories = {
  native: (getWantedLanguage?: GetWantedLanguage) => SubtitlesFetcher
  ai?: () => SubtitlesFetcher
}

type SubtitlesSwitchDeps = Pick<AdapterContext, "lifecycle" | "getScheduler"> & {
  fetchers: SubtitlesFetcherFactories
  nativeCaptions: Pick<NativeCaptions, "showNativeSubtitles" | "hideNativeSubtitles">
  sourceCache: Pick<
    SourceSubtitlesCache,
    "getOrLoadSourceSubtitles" | "clearSourceCache" | "sourceSubtitles" | "sourceProcessedSubtitles"
  >
  session: Pick<
    SubtitlesSession,
    | "pause"
    | "clearRuntimeSession"
    | "publishSourceTrack"
    | "canReadLoadedCaptions"
    | "isPassthrough"
  >
  hasPendingNavigationReset: () => boolean
  startTranslation: SubtitlesStarter["startTranslation"]
}

export class SubtitlesSwitch {
  private readonly lifecycle: SubtitlesSwitchDeps["lifecycle"]
  private readonly getScheduler: SubtitlesSwitchDeps["getScheduler"]
  private readonly fetchers: SubtitlesSwitchDeps["fetchers"]
  private readonly nativeCaptions: SubtitlesSwitchDeps["nativeCaptions"]
  private readonly sourceCache: SubtitlesSwitchDeps["sourceCache"]
  private readonly session: SubtitlesSwitchDeps["session"]
  private readonly hasPendingNavigationReset: SubtitlesSwitchDeps["hasPendingNavigationReset"]
  private readonly startTranslation: SubtitlesSwitchDeps["startTranslation"]
  source: SubtitlesSource = SUBTITLES_SOURCE.NATIVE
  fetcher: SubtitlesFetcher
  // Dropped by a newer start, a navigation reset or a leave; it may wait on a start that hangs.
  private trackChangeRefreshPromise: Promise<void> | null = null
  private pendingTranscriptLoads = 0
  // The start a switch is running: a track check waits for its track, and X keeps its player.
  private pendingStart: Promise<boolean> | null = null

  get supportsAiSubtitles(): boolean {
    return !!this.fetchers.ai
  }

  constructor({
    lifecycle,
    getScheduler,
    fetchers,
    nativeCaptions,
    sourceCache,
    session,
    hasPendingNavigationReset,
    startTranslation,
  }: SubtitlesSwitchDeps) {
    this.lifecycle = lifecycle
    this.getScheduler = getScheduler
    this.fetchers = fetchers
    this.nativeCaptions = nativeCaptions
    this.sourceCache = sourceCache
    this.session = session
    this.hasPendingNavigationReset = hasPendingNavigationReset
    this.startTranslation = startTranslation
    this.fetcher = fetchers.native()
  }

  // From the switch until its start settles, translation included; a refusal or turning off ends it.
  isAwaitingAiSubtitles(): boolean {
    return this.isUsingAiSubtitles() && !!this.pendingStart
  }

  isUsingAiSubtitles(): boolean {
    return this.source === SUBTITLES_SOURCE.AI && !!this.getScheduler()?.isActive()
  }

  async handleSourceTrackChanged(): Promise<void> {
    // A navigation that has not reset yet loads the new video's track itself.
    if (this.lifecycle.destroyed || this.hasPendingNavigationReset()) return
    if (!this.trackChangeRefreshPromise) {
      const refresh = this.refreshSourceTrackIfNeeded().finally(() => {
        if (this.trackChangeRefreshPromise === refresh) this.trackChangeRefreshPromise = null
      })
      this.trackChangeRefreshPromise = refresh
    }

    await this.trackChangeRefreshPromise
  }

  /**
   * The settings that say which captions need a translation, and which track to take, apply to the
   * video on screen.
   */
  async handleLanguageSettingsChanged(): Promise<void> {
    // One that began before the change went by the old settings.
    await this.trackChangeRefreshPromise
    const operationId = this.lifecycle.switchGeneration.current()
    await this.handleSourceTrackChanged()

    const isShown = this.getScheduler()?.isActive() && this.sourceCache.sourceSubtitles.length > 0
    if (!isShown || this.isOvertaken(operationId)) return
    const canRead = await this.session.canReadLoadedCaptions(await getLocalConfig())
    if (this.isOvertaken(operationId) || canRead === this.session.isPassthrough) return
    await this.switchSubtitlesFetcher(this.source)
  }

  /** A newer start, a navigation reset or a leave loads the current track itself. */
  private isOvertaken(operationId: number): boolean {
    return this.lifecycle.isSuperseded(operationId) || this.hasPendingNavigationReset()
  }

  /**
   * The transcript reads `sourceTrackAtom`, which only fills once a subtitles
   * session starts. Publishing it here does not put captions on the video:
   * rendering is gated on `subtitlesVisibleAtom`, which only the scheduler sets.
   */
  ensureSourceTrackPublished = async () => {
    if (subtitlesStore.get(sourceTrackAtom).length > 0) {
      return
    }
    const operationId = this.lifecycle.switchGeneration.current()
    this.pendingTranscriptLoads++
    try {
      await this.sourceCache.getOrLoadSourceSubtitles()
    } finally {
      this.pendingTranscriptLoads--
    }

    if (!this.lifecycle.switchGeneration.isCurrent(operationId)) {
      return
    }
    this.session.publishSourceTrack(this.sourceCache.sourceProcessedSubtitles)
  }

  handleToggleSubtitles(enabled: boolean, options: SubtitlesStartOptions = {}) {
    if (enabled) {
      void this.switchSubtitlesFetcher(SUBTITLES_SOURCE.NATIVE, options)
    } else {
      this.getScheduler()?.hide()
      this.nativeCaptions.showNativeSubtitles()
      this.session.pause()
      // Nothing waits on a start the reader turned off: it may never settle.
      this.pendingStart = null
      this.trackChangeRefreshPromise = null
    }
  }

  async switchSubtitlesFetcher(
    next: SubtitlesSource,
    options: SubtitlesStartOptions = {},
  ): Promise<void> {
    const make = this.fetchers[next]
    if (!make || this.lifecycle.destroyed) {
      return
    }

    const operationId = this.lifecycle.switchGeneration.next()
    this.trackChangeRefreshPromise = null

    if (next !== this.source) {
      this.fetcher.cleanup()
      this.source = next
      subtitlesStore.set(subtitlesSourceAtom, next)
      this.fetcher = make()
      this.sourceCache.clearSourceCache()
      this.session.clearRuntimeSession()
    }

    // Showing first would flash the toggle ON on every captionless video.
    if (options.quiet) {
      // Nobody asked for an automatic start, so one that cannot reach the video stays quiet too.
      const hasSubtitles = await this.fetcher.hasAvailableSubtitles().catch(() => false)
      // The check can wait seconds for cues; a toggle or a navigation since then starts its own.
      if (this.isOvertaken(operationId)) return
      if (!hasSubtitles) {
        this.handleToggleSubtitles(false)
        return
      }
    }

    this.getScheduler()?.start()
    this.getScheduler()?.show()
    this.nativeCaptions.hideNativeSubtitles()

    const message = getLoadingMessage(next)
    if (message) {
      this.getScheduler()?.setState("loading", { message })
    }

    const start = this.startTranslation(options)
    this.pendingStart = start
    const succeeded = await start
    if (this.pendingStart === start) this.pendingStart = null
    if (!this.lifecycle.switchGeneration.isCurrent(operationId)) {
      return
    }
    if (!succeeded && next !== SUBTITLES_SOURCE.NATIVE) {
      this.revertToNativeSource()
    }
  }

  private revertToNativeSource() {
    // A track check that waited on the failed start would lay a session over the native captions,
    // and an active scheduler would have the next one start that session.
    this.lifecycle.switchGeneration.next()
    this.getScheduler()?.hide()
    this.fetcher.cleanup()
    this.source = SUBTITLES_SOURCE.NATIVE
    this.fetcher = this.fetchers.native()
    subtitlesStore.set(subtitlesSourceAtom, SUBTITLES_SOURCE.NATIVE)
    this.sourceCache.clearSourceCache()
    this.session.clearRuntimeSession()
    this.nativeCaptions.showNativeSubtitles()
  }

  private async refreshSourceTrackIfNeeded(): Promise<void> {
    const checkOperationId = this.lifecycle.switchGeneration.current()
    const isOvertaken = () => this.isOvertaken(checkOperationId)
    // A running start loads the current track, so a switch is checked against what it loaded.
    while (this.pendingStart && !isOvertaken()) await this.pendingStart
    if (isOvertaken()) return

    const scheduler = this.getScheduler()
    const isSchedulerActive = !!scheduler?.isActive()

    const isTranscriptInUse =
      subtitlesStore.get(sourceTrackAtom).length > 0 || this.pendingTranscriptLoads > 0
    if (!isSchedulerActive && !isTranscriptInUse) {
      return
    }

    const useSameTrack = await this.fetcher.shouldUseSameTrack()
    if (useSameTrack || isOvertaken()) return

    if (!scheduler || !isSchedulerActive) {
      const operationId = this.lifecycle.switchGeneration.next()
      this.session.clearRuntimeSession()
      this.sourceCache.clearSourceCache()
      this.fetcher.cleanup()
      scheduler?.reset()
      subtitlesStore.set(translatedTrackAtom, [])
      await this.sourceCache.getOrLoadSourceSubtitles()
      if (!this.lifecycle.switchGeneration.isCurrent(operationId)) {
        return
      }
      this.session.publishSourceTrack(this.sourceCache.sourceProcessedSubtitles)
      return
    }

    this.session.clearRuntimeSession()
    this.sourceCache.clearSourceCache()
    this.fetcher.cleanup()
    // Cleanup hands back the captions a fetcher hides itself, as a text-track one does.
    this.fetcher.hideNativeSubtitles?.()
    scheduler.reset()
    scheduler.setState("loading")

    const succeeded = await this.startTranslation()
    // As after a switch: an AI track that fails to reload ends the AI session, or the next track
    // check would request it again, as Bilibili's every second.
    if (!succeeded && this.source !== SUBTITLES_SOURCE.NATIVE && !isOvertaken()) {
      this.revertToNativeSource()
    }
  }

  dropPendingStart() {
    this.pendingStart = null
  }

  dropTrackChangeRefresh() {
    this.trackChangeRefreshPromise = null
  }

  releaseFetcher() {
    this.fetcher.cleanup()
    this.source = SUBTITLES_SOURCE.NATIVE
    subtitlesStore.set(subtitlesSourceAtom, SUBTITLES_SOURCE.NATIVE)
  }

  resetToNativeFetcher() {
    this.fetcher.cleanup()
    // A pending old fetch may still mutate its own cache after cleanup.
    this.source = SUBTITLES_SOURCE.NATIVE
    this.fetcher = this.fetchers.native()
    subtitlesStore.set(subtitlesSourceAtom, SUBTITLES_SOURCE.NATIVE)
  }
}
