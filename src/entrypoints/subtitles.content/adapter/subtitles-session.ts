import type { AdapterContext } from "./adapter-context"
import type { SourceSubtitlesCache } from "./source-subtitles-cache"
import type { SourceTrack } from "./source-track"
import type { BuiltInAiPromptTrigger } from "@/types/analytics"
import type { Config } from "@/types/config/config"
import type { SubtitlesVideoContext } from "@/utils/subtitles/processor/translator"
import { isSameLanguage } from "@read-frog/definitions"
import { storage } from "#imports"
import { parseConfig } from "@/utils/config/repair"
import { CONFIG_STORAGE_KEY } from "@/utils/constants/config"
import { getSourceDocumentTitle } from "@/utils/content/document-title"
import { getDocumentDescription } from "@/utils/content/metadata"
import { resolveLanguageCodeFromLocale } from "@/utils/content/page-language"
import { canProviderRefGenerateText } from "@/utils/providers/provider-ref"
import { promptForSubtitlesRefusal } from "@/utils/subtitles/built-in-ai-refusal"
import { canAskAiForSentences } from "@/utils/subtitles/processor/ai-segmentation"
import {
  buildSubtitlesSummaryContextHash,
  resolveSubtitlesProvider,
  fetchSubtitlesSummary,
  getSubtitlesPassLimits,
  shouldUseMachinePlaceholder,
} from "@/utils/subtitles/processor/translator"
import { getWordSeparator } from "@/utils/subtitles/utils"
import { sourceLanguageAtom, sourceTrackAtom, subtitlesStore } from "../atoms"
import { TranslationCoordinator } from "../translation-coordinator"

type SubtitlesSessionDeps = Pick<
  AdapterContext,
  "config" | "lifecycle" | "getScheduler" | "getFetcher"
> & {
  sourceCache: Pick<SourceSubtitlesCache, "track">
}

export class SubtitlesSession {
  private readonly config: SubtitlesSessionDeps["config"]
  private readonly lifecycle: SubtitlesSessionDeps["lifecycle"]
  private readonly getScheduler: SubtitlesSessionDeps["getScheduler"]
  private readonly getFetcher: SubtitlesSessionDeps["getFetcher"]
  private readonly sourceCache: SubtitlesSessionDeps["sourceCache"]
  /** What is shown, also once the cache has loaded another track for a download or a summary. */
  private track: SourceTrack | null = null
  private unwatchConfig: (() => void) | null = null
  /** Whether its captions are up, so that turning subtitles on again resumes it. */
  isReady = false
  sessionVideoId: string | null = null
  translationCoordinator: TranslationCoordinator | null = null
  /** In the reader's own language: each line stands as its own translation. */
  private isPassthrough = false
  // Whether the running translation was asked for or started on its own; analytics only.
  translationTrigger: BuiltInAiPromptTrigger = "user"
  private subtitlesSummaryContextHash: string | null = null

  constructor({ config, lifecycle, getScheduler, getFetcher, sourceCache }: SubtitlesSessionDeps) {
    this.config = config
    this.lifecycle = lifecycle
    this.getScheduler = getScheduler
    this.getFetcher = getFetcher
    this.sourceCache = sourceCache
  }

  clearRuntimeSession() {
    this.translationCoordinator?.stop()
    this.translationCoordinator = null
    this.letGoOfTrack()
    this.isReady = false
    this.isPassthrough = false
    this.sessionVideoId = null
    this.subtitlesSummaryContextHash = null
    this.getScheduler()?.reset()
    subtitlesStore.set(sourceTrackAtom, [])
  }

  shouldSkipTranslationForCurrentTrack(config: Config | null): boolean {
    const targetLanguage = config?.language.targetCode
    const sourceLanguage = resolveLanguageCodeFromLocale(this.getFetcher().getSourceLanguage())

    if (!targetLanguage || !sourceLanguage) {
      return false
    }

    // A `pt-PT` track is not translated for a `pt-BR` reader, as on pages.
    return isSameLanguage(sourceLanguage, targetLanguage)
  }

  processPassthroughSubtitles() {
    this.isPassthrough = true
    this.publishSourceTrack()
    this.isReady = true
    this.getScheduler()?.setState("idle")
  }

  /** Shows the loaded captions, on the video and in the transcript, and keeps them as they are cut. */
  publishSourceTrack() {
    this.letGoOfTrack()
    this.track = this.sourceCache.track
    const cutter = this.track?.cutter
    if (cutter) {
      cutter.onLinesChange = ({ isAsked }) => this.showLines({ now: isAsked })
      // The reader's choice applies at once, with subtitles on or only the transcript.
      this.unwatchConfig = storage.watch<Config>(`local:${CONFIG_STORAGE_KEY}`, (config) => {
        if (config) cutter.setCut(parseConfig(config).config.videoSubtitles.aiSegmentation)
      })
    }
    subtitlesStore.set(
      sourceLanguageAtom,
      resolveLanguageCodeFromLocale(this.getFetcher().getSourceLanguage()),
    )
    this.showLines()
  }

  /** The AI can still answer for it, and that is no longer shown. */
  letGoOfTrack() {
    this.unwatchConfig?.()
    this.unwatchConfig = null
    if (this.track?.cutter) this.track.cutter.onLinesChange = null
    this.track = null
  }

  private showLines({ now = false } = {}) {
    const lines = this.track?.lines ?? []
    const scheduler = this.getScheduler()
    if (!scheduler) {
      subtitlesStore.set(sourceTrackAtom, lines)
      return
    }
    scheduler.setTrack(lines, { now })
    if (this.isPassthrough) {
      scheduler.supplementSubtitles(lines.map((line) => ({ ...line, translation: line.text })))
    }
    this.translationCoordinator?.requestTick()
  }

  async processTranslatedSubtitles(config: Config | null) {
    const scheduler = this.getScheduler()
    if (!scheduler) return

    // Published before the provider resolve below, which none of this
    // depends on: for a hosted provider that resolve can reach the network, and
    // this is the only path that puts captions on screen for the translated
    // flow — so sequencing it second made the original captions wait on a round
    // trip they never needed, and a hung request (backgroundFetch carries no
    // timeout) left the player in "loading" showing nothing at all.
    this.publishSourceTrack()

    // For the summary, whose cache key needs the same identity the background will use. It is a
    // generation, so a translate-only provider skips it.
    // Quiet: why lines can't be translated is the coordinator's to say, once a cue asks.
    const operationId = this.lifecycle.switchGeneration.current()
    const resolution = config ? await resolveSubtitlesProvider(config, "lineTranslation") : null
    const providerRef = resolution?.status === "ok" ? resolution.ref : null
    // Superseded: the session stays unclaimed, or a newer start would resume it untranslated.
    if (this.lifecycle.isSuperseded(operationId)) return
    this.isReady = true
    const promptableProviderRef =
      providerRef && canProviderRefGenerateText(providerRef) ? providerRef : null

    const videoContext: SubtitlesVideoContext = {
      videoTitle: getSourceDocumentTitle(),
      videoDescription: getDocumentDescription(document),
      subtitlesTextContent: (this.track?.subtitles ?? [])
        .map((f) => f.text)
        .join(getWordSeparator(this.getFetcher().getSourceLanguage())),
    }

    this.translationCoordinator = new TranslationCoordinator({
      getFragments: () => scheduler.getLinesToTranslate(),
      getVideoElement: () => scheduler.getVideoElement(),
      getCurrentState: () => scheduler.getState(),
      getCutter: () => this.track?.cutter ?? null,
      canAskAiForSentences: canAskAiForSentences(config),
      onTranslated: (fragments) => scheduler.supplementSubtitles(fragments),
      onStateChange: (state, data) => scheduler.setState(state, data),
      batchLimits: config ? getSubtitlesPassLimits(config) : undefined,
      machinePlaceholder: !!config && shouldUseMachinePlaceholder(config),
      onMachineTranslationsDropped: () => scheduler.removeMachineTranslations(),
      onBuiltInAiRefused: (error) => {
        promptForSubtitlesRefusal(error, {
          videoKey: this.config.getVideoId?.() ?? window.location.href,
          trigger: this.translationTrigger,
          retry: () => this.translationCoordinator?.retryFailed(),
        })
      },
    })
    this.translationCoordinator.start(videoContext)
    // The hash and the summary must share one ref — the promptable one — or
    // the cache identity and the ref that rides the message could diverge.
    const summaryContextHash = buildSubtitlesSummaryContextHash(
      videoContext,
      promptableProviderRef ?? undefined,
    )
    this.subtitlesSummaryContextHash = summaryContextHash ?? null

    void fetchSubtitlesSummary(videoContext, config ?? undefined, promptableProviderRef).then(
      (summary) => {
        if (!summaryContextHash) {
          return
        }

        if (this.subtitlesSummaryContextHash !== summaryContextHash) {
          return
        }

        videoContext.summary = summary
      },
    )
  }
}
