import type { AdapterContext } from "./adapter-context"
import type { SourceSubtitlesCache } from "./source-subtitles-cache"
import type { SubtitlesSession } from "./subtitles-session"
import type { SubtitlesSwitch } from "./subtitles-switch"
import type { FeatureProviderAnalytics, FeatureUsageContext } from "@/types/analytics"
import type { Config } from "@/types/config/config"
import type { FeatureUsedEventInput } from "@/utils/analytics"
import type { SubtitlesSource } from "@/utils/constants/subtitles"
import type { I18nKey } from "@/utils/i18n"
import { ANALYTICS_SURFACE } from "@/types/analytics"
import { createFeatureUsageContext, trackFeatureUsed } from "@/utils/analytics"
import { classifyFailureReason } from "@/utils/analytics-failure-reason"
import { classifyResolvedProvider, UNKNOWN_FEATURE_PROVIDER } from "@/utils/analytics-provider"
import { getLocalConfig } from "@/utils/config/storage"
import { SUBTITLES_SOURCE } from "@/utils/constants/subtitles"
import { i18n } from "@/utils/i18n"
import { resolveProviderRefForCapability } from "@/utils/providers/provider-registry"
import { NoSubtitlesError, ToastSubtitlesError, VideoNotFoundError } from "@/utils/subtitles/errors"
import { showAiSubtitlesWallToast, showSubtitlesErrorToast } from "@/utils/subtitles/toast"
import { adPlayingAtom, subtitlesStore } from "../atoms"
import { isMenuInControls } from "../ui/subtitles-settings-panel/menu-placement"
import { isAiSegmentationOn } from "./subtitles-session"

type VideoSubtitlesEvent = Extract<FeatureUsedEventInput, { feature: "video_subtitles" }>

export interface SubtitlesStartOptions {
  analyticsContext?: FeatureUsageContext<"video_subtitles">
  /** Stay silent when the video has no subtitles; see `QUIET_AUTO_START_PLATFORMS`. */
  quiet?: boolean
  /** The failure an ad retry stands in for, sent if the retry is cancelled. */
  failureBeforeRetry?: VideoSubtitlesEvent
}

const LOADING_MESSAGE_KEY = {
  [SUBTITLES_SOURCE.NATIVE]: undefined,
  [SUBTITLES_SOURCE.AI]: "subtitles.loadingAiSubtitles",
} as const satisfies Record<SubtitlesSource, I18nKey | undefined>

/** Translated when shown: this module loads before the content script runs `initI18n`. */
export function getLoadingMessage(source: SubtitlesSource): string | undefined {
  const key = LOADING_MESSAGE_KEY[source]
  return key && i18n.t(key)
}

interface RetryAfterAd {
  operationId: number
  /** The failure the retry stands in for, sent if the retry never runs. */
  failure?: VideoSubtitlesEvent
}

type SubtitlesStarterDeps = Pick<
  AdapterContext,
  "config" | "lifecycle" | "getScheduler" | "getFetcher"
> & {
  sourceCache: Pick<SourceSubtitlesCache, "getOrLoadSourceSubtitles" | "sourceSubtitles">
  session: Pick<
    SubtitlesSession,
    | "sessionSubtitles"
    | "sessionProcessedFragments"
    | "sessionVideoId"
    | "segmentationPipeline"
    | "translationCoordinator"
    | "translationTrigger"
    | "aiSegmentation"
    | "clearRuntimeSession"
    | "shouldSkipTranslationForCurrentTrack"
    | "processPassthroughSubtitles"
    | "processTranslatedSubtitles"
  >
  subtitlesSwitch: Pick<
    SubtitlesSwitch,
    "source" | "supportsAiSubtitles" | "handleToggleSubtitles" | "switchSubtitlesFetcher"
  >
}

export class SubtitlesStarter {
  private readonly config: SubtitlesStarterDeps["config"]
  private readonly lifecycle: SubtitlesStarterDeps["lifecycle"]
  private readonly getScheduler: SubtitlesStarterDeps["getScheduler"]
  private readonly getFetcher: SubtitlesStarterDeps["getFetcher"]
  private readonly sourceCache: SubtitlesStarterDeps["sourceCache"]
  private readonly session: SubtitlesStarterDeps["session"]
  private readonly subtitlesSwitch: SubtitlesStarterDeps["subtitlesSwitch"]
  // While an ad plays the player hands out the ad's audio track and caption tokens, so a native
  // load that overlapped one can fail for the video itself. It gets one more try after the ad.
  private adOverlappedLoad = false
  private retryAfterAd: RetryAfterAd | null = null

  constructor({
    config,
    lifecycle,
    getScheduler,
    getFetcher,
    sourceCache,
    session,
    subtitlesSwitch,
  }: SubtitlesStarterDeps) {
    this.config = config
    this.lifecycle = lifecycle
    this.getScheduler = getScheduler
    this.getFetcher = getFetcher
    this.sourceCache = sourceCache
    this.session = session
    this.subtitlesSwitch = subtitlesSwitch
  }

  noteAdStarted() {
    this.adOverlappedLoad = true
  }

  runRetryAfterAd() {
    const retry = this.retryAfterAd
    // Anything newer, or subtitles turned off since, means the failed load no longer stands.
    if (
      retry === null ||
      !this.lifecycle.switchGeneration.isCurrent(retry.operationId) ||
      this.lifecycle.destroyed ||
      !this.getScheduler()?.isActive()
    ) {
      this.dropRetryAfterAd()
      return
    }

    this.retryAfterAd = null
    void this.subtitlesSwitch.switchSubtitlesFetcher(SUBTITLES_SOURCE.NATIVE, {
      analyticsContext:
        retry.failure && createFeatureUsageContext(retry.failure.feature, retry.failure.surface),
      failureBeforeRetry: retry.failure,
    })
  }

  // The reader already saw this failure on the player, so it counts even though no retry follows.
  dropRetryAfterAd() {
    const failure = this.retryAfterAd?.failure
    this.retryAfterAd = null
    if (failure) void trackFeatureUsed(failure)
  }

  // A start settling under the slot's operation, such as a caption-track reload during the ad,
  // answers for the failure in it, so the slot cannot later report a stale one.
  private takeFailureBeforeRetry(
    operationId: number,
    carried: VideoSubtitlesEvent | undefined,
  ): VideoSubtitlesEvent | undefined {
    if (carried) return carried
    if (this.retryAfterAd?.operationId !== operationId) return undefined
    const { failure } = this.retryAfterAd
    this.retryAfterAd = null
    return failure
  }

  /** Sends the failure, or holds it for the retry after the ad; true when held. */
  private reportFailure(
    error: unknown,
    {
      operationId,
      context,
      targetLanguage,
      providerAnalytics,
      retriesAfterAd,
    }: {
      operationId: number
      context: Pick<VideoSubtitlesEvent, "feature" | "surface" | "startedAt"> | undefined
      targetLanguage: Config["language"]["targetCode"] | undefined
      providerAnalytics: FeatureProviderAnalytics
      retriesAfterAd: boolean
    },
  ): boolean {
    const failure: VideoSubtitlesEvent | undefined =
      context && targetLanguage
        ? {
            feature: context.feature,
            surface: context.surface,
            startedAt: context.startedAt,
            finishedAt: Date.now(),
            ...providerAnalytics,
            target_language: targetLanguage,
            outcome: "failure",
            failure_reason: classifyFailureReason(error),
          }
        : undefined
    if (retriesAfterAd) {
      this.retryAfterAd = { operationId, failure }
      return true
    }
    if (failure) void trackFeatureUsed(failure)
    return false
  }

  async startTranslation({
    analyticsContext,
    quiet = false,
    failureBeforeRetry,
  }: SubtitlesStartOptions = {}) {
    let providerAnalytics = UNKNOWN_FEATURE_PROVIDER
    let targetLanguage: Config["language"]["targetCode"] | undefined
    const operationId = this.lifecycle.switchGeneration.current()
    const takeFailureBeforeRetry = () =>
      this.takeFailureBeforeRetry(operationId, failureBeforeRetry)
    const reportSuccess = () => {
      const failure = takeFailureBeforeRetry()
      const context = analyticsContext ?? failure
      if (!context || !targetLanguage) return
      void trackFeatureUsed({
        feature: context.feature,
        surface: context.surface,
        startedAt: context.startedAt,
        ...providerAnalytics,
        target_language: targetLanguage,
        outcome: "success",
      })
    }
    // Cancelled: the failure the reader saw before this start still stands.
    const endCancelled = () => {
      const failure = takeFailureBeforeRetry()
      if (failure) void trackFeatureUsed(failure)
      return false
    }
    if (analyticsContext) {
      this.session.translationTrigger =
        analyticsContext.surface === ANALYTICS_SURFACE.VIDEO_SUBTITLES_AUTO ? "auto" : "user"
    }
    this.adOverlappedLoad = subtitlesStore.get(adPlayingAtom)
    // Only the caption load is what an ad can break; a failure after it is the translation's own.
    let loadingSource = false

    try {
      const analyticsConfig = await getLocalConfig()
      if (this.lifecycle.destroyed) return endCancelled()
      targetLanguage = analyticsConfig?.language.targetCode
      // Resolve through the capability registry, not providersConfig: Built-in
      // AI is synthesized by the registry and is never a row there, so the
      // lookup returned undefined and every hosted subtitle run was reported as
      // provider "unknown" — the one metric that would size hosted adoption.
      providerAnalytics = classifyResolvedProvider(
        analyticsConfig
          ? resolveProviderRefForCapability(
              "videoSubtitles",
              analyticsConfig.providersConfig,
              analyticsConfig.videoSubtitles.providerId,
            )
          : null,
      )
      const currentVideoId = this.config.getVideoId?.() ?? ""
      // Its cues and their translations are the other setting's once the switch has changed.
      const isCutAsConfigured =
        !this.session.translationCoordinator ||
        this.session.aiSegmentation === isAiSegmentationOn(analyticsConfig)
      const hasCurrentSession =
        this.session.sessionProcessedFragments.length > 0 &&
        this.session.sessionVideoId === currentVideoId &&
        isCutAsConfigured
      this.session.sessionVideoId = currentVideoId

      // Only a running session can be resumed, so a fresh start skips the track check.
      const useSameTrack = hasCurrentSession && (await this.getFetcher().shouldUseSameTrack())

      if (useSameTrack && hasCurrentSession) {
        // Translated sessions create a coordinator; passthrough sessions only cache rendered fragments.
        if (this.session.translationCoordinator) {
          // A setting changed while subtitles were off, such as the provider, reached no watcher.
          if (analyticsConfig) {
            this.session.translationCoordinator.applyConfig(analyticsConfig)
          }
          // Clear failed states to allow retry on resume
          this.session.translationCoordinator.clearFailed()
          this.session.segmentationPipeline?.clearFailedStarts()
          this.session.translationCoordinator.start()
        } else {
          this.getScheduler()?.supplementSubtitles(this.session.sessionProcessedFragments)
          this.getScheduler()?.setState("idle")
        }
        reportSuccess()
        return true
      }

      this.session.clearRuntimeSession()
      this.session.sessionVideoId = currentVideoId
      this.getScheduler()?.reset()

      // A quiet start stays invisible until there is something to show.
      if (!quiet) {
        this.getScheduler()?.setState("loading", {
          message: getLoadingMessage(this.subtitlesSwitch.source),
        })
      }

      loadingSource = true
      await this.sourceCache.getOrLoadSourceSubtitles()
      loadingSource = false
      // A newer start, a navigation reset or a leave has superseded this one since it began.
      if (this.lifecycle.isSuperseded(operationId)) return endCancelled()
      this.session.sessionSubtitles = this.sourceCache.sourceSubtitles

      if (this.session.shouldSkipTranslationForCurrentTrack(analyticsConfig)) {
        this.session.processPassthroughSubtitles()
      } else {
        await this.session.processTranslatedSubtitles(analyticsConfig)
        if (this.lifecycle.isSuperseded(operationId)) return endCancelled()
      }
      reportSuccess()
      return true
    } catch (error) {
      // Not a failure: the video has none, or an automatic start lost it. Skipping analytics
      // too, since on a quiet site this is most videos and nothing actually ran.
      if (quiet && (error instanceof NoSubtitlesError || error instanceof VideoNotFoundError)) {
        if (this.lifecycle.switchGeneration.isCurrent(operationId)) {
          this.subtitlesSwitch.handleToggleSubtitles(false)
        }
        return false
      }

      // A deliberate teardown — a superseded switch or a navigation — not a
      // failure the user should read about. Its message is the literal string
      // "Aborted", which would otherwise be painted onto the player untranslated.
      if (error instanceof DOMException && error.name === "AbortError") {
        return endCancelled()
      }
      // A newer start, a navigation reset or a leave owns what the reader sees and the retry slot.
      if (this.lifecycle.isSuperseded(operationId)) return endCancelled()

      // Turning subtitles off hides the scheduler without superseding the start.
      if (this.getScheduler()?.isActive() === false) {
        endCancelled()
      } else {
        const failureBefore = takeFailureBeforeRetry()
        const heldForRetry = this.reportFailure(error, {
          operationId,
          // A track change during the same ad reloads without a context of its own.
          context: analyticsContext ?? failureBefore,
          targetLanguage,
          providerAnalytics,
          retriesAfterAd:
            loadingSource &&
            this.subtitlesSwitch.source === SUBTITLES_SOURCE.NATIVE &&
            this.adOverlappedLoad,
        })
        // The ad already ended while this load was running, so retry now instead of reporting.
        if (heldForRetry && !subtitlesStore.get(adPlayingAtom)) {
          this.runRetryAfterAd()
          return false
        }
      }

      const errorMessage = error instanceof Error ? error.message : String(error)
      const action = error instanceof ToastSubtitlesError ? error.action : undefined
      // The source is still AI here: the revert to native after this hides the player, so a failed
      // AI start is told in a toast, never in the player's message.
      const isAiSource = this.subtitlesSwitch.source === SUBTITLES_SOURCE.AI

      if (error instanceof ToastSubtitlesError || isAiSource) {
        // The loading state has no auto-hide of its own (unlike "error"), so a toast has to clear
        // it, or the "Loading AI subtitles" pill stays on the player forever.
        this.getScheduler()?.setState("idle")
        const showToast = isAiSource ? showAiSubtitlesWallToast : showSubtitlesErrorToast
        showToast(errorMessage, action)
      } else if (
        error instanceof NoSubtitlesError &&
        this.subtitlesSwitch.supportsAiSubtitles &&
        !this.config.silentErrors &&
        // The offer is drawn over the video, where such a player lets nothing be pressed.
        !isMenuInControls(this.config.embedded)
      ) {
        this.getScheduler()?.setState("error", { message: errorMessage, offersAiSubtitles: true })
      } else {
        this.getScheduler()?.setState("error", {
          message: this.config.silentErrors ? "" : errorMessage,
        })
      }
      return false
    }
  }
}
