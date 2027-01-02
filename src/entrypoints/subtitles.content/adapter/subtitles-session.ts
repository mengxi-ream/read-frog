import type { LanguageTag } from "@read-frog/definitions"
import type { ChunkSegmentedHandler } from "../segmentation-pipeline"
import type { AdapterContext } from "./adapter-context"
import type { SourceSubtitlesCache } from "./source-subtitles-cache"
import type { BuiltInAiPromptTrigger } from "@/types/analytics"
import type { Config } from "@/types/config/config"
import type { PromptableProviderRef } from "@/utils/providers/provider-ref"
import type { SubtitlesVideoContext } from "@/utils/subtitles/processor/translator"
import type { SubtitlesFragment } from "@/utils/subtitles/types"
import { dequal } from "dequal"
import { getSourceDocumentTitle } from "@/utils/content/document-title"
import { getDocumentDescription } from "@/utils/content/metadata"
import { canProviderRefGenerateText } from "@/utils/providers/provider-ref"
import { promptForSubtitlesRefusal } from "@/utils/subtitles/built-in-ai-refusal"
import {
  buildSubtitlesSummaryContextHash,
  resolveSubtitlesProvider,
  fetchSubtitlesSummary,
  getSubtitlesPassLimits,
  shouldUseMachinePlaceholder,
} from "@/utils/subtitles/processor/translator"
import { getWordSeparator } from "@/utils/subtitles/utils"
import { canReadCaptions } from "@/utils/text-languages/captions"
import { resolveLanguageCodeFromLocale } from "@/utils/text-languages/language-list"
import { currentTimeMsAtom, sourceLanguageAtom, sourceTrackAtom, subtitlesStore } from "../atoms"
import { SegmentationPipeline } from "../segmentation-pipeline"
import { TranslationCoordinator } from "../translation-coordinator"

type SubtitlesSessionDeps = Pick<
  AdapterContext,
  "config" | "lifecycle" | "getScheduler" | "getFetcher"
> & {
  sourceCache: Pick<SourceSubtitlesCache, "sourceSubtitles" | "sourceProcessedSubtitles">
}

/** Whether some readers can read the loaded captions as they are. */
interface ReadabilityCheck {
  subtitles: SubtitlesFragment[]
  readers: LanguageTag[]
  canRead: Promise<boolean>
}

export function isAiSegmentationOn(config: Config | null): boolean {
  return !!config?.videoSubtitles?.aiSegmentation
}

/** Captions shown as they are count as translated into themselves, in every display mode. */
function withoutTranslation(fragments: SubtitlesFragment[]): SubtitlesFragment[] {
  return fragments.map((fragment) => ({ ...fragment, translation: fragment.text }))
}

export class SubtitlesSession {
  private readonly config: SubtitlesSessionDeps["config"]
  private readonly lifecycle: SubtitlesSessionDeps["lifecycle"]
  private readonly getScheduler: SubtitlesSessionDeps["getScheduler"]
  private readonly getFetcher: SubtitlesSessionDeps["getFetcher"]
  private readonly sourceCache: SubtitlesSessionDeps["sourceCache"]
  sessionSubtitles: SubtitlesFragment[] = []
  sessionProcessedFragments: SubtitlesFragment[] = []
  sessionVideoId: string | null = null
  segmentationPipeline: SegmentationPipeline | null = null
  translationCoordinator: TranslationCoordinator | null = null
  /** What the switch said when this session cut its cues; see `videoSubtitles.aiSegmentation`. */
  aiSegmentation = false
  /** The captions are shown without a translation: the person can read them. */
  isPassthrough = false
  private readabilityCheck: ReadabilityCheck | null = null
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

  /** Sends nothing more until the session is resumed. */
  pause() {
    this.translationCoordinator?.stop()
    this.segmentationPipeline?.stop()
  }

  clearRuntimeSession() {
    this.pause()
    this.translationCoordinator = null
    this.segmentationPipeline = null
    this.sessionSubtitles = []
    this.sessionProcessedFragments = []
    this.sessionVideoId = null
    this.isPassthrough = false
    this.subtitlesSummaryContextHash = null
    subtitlesStore.set(sourceTrackAtom, [])
  }

  /**
   * Whether the person reads the loaded captions already, in their target language or together with
   * the languages on the subtitles' own list. These captions are not translated.
   */
  canReadLoadedCaptions(config: Config | null): Promise<boolean> {
    if (!config) return Promise.resolve(false)
    const subtitles = this.sourceCache.sourceSubtitles
    const readers = [config.language.targetCode, ...config.videoSubtitles.skipLanguages]
    const last = this.readabilityCheck
    if (last?.subtitles === subtitles && dequal(last.readers, readers)) return last.canRead

    const fetcher = this.getFetcher()
    const captions = fetcher.getCaptionTexts?.() ?? subtitles.map((fragment) => fragment.text)
    const canRead = canReadCaptions(captions, fetcher.getSourceLanguage(), readers)
    this.readabilityCheck = { subtitles, readers, canRead }
    return canRead
  }

  processPassthroughSubtitles(config: Config | null) {
    this.isPassthrough = true
    this.aiSegmentation = isAiSegmentationOn(config)
    this.sessionProcessedFragments = withoutTranslation(this.sourceCache.sourceProcessedSubtitles)
    this.publishSourceTrack(this.sourceCache.sourceProcessedSubtitles)
    this.getScheduler()?.supplementSubtitles(this.sessionProcessedFragments)
    this.getScheduler()?.setState("idle")
    if (config && this.aiSegmentation) void this.recutPassthroughSubtitles(config)
  }

  /** AI cuts captions into sentences whether or not they are translated. */
  private async recutPassthroughSubtitles(config: Config) {
    const fetcher = this.getFetcher()
    if (fetcher.isPreSegmented?.() && !fetcher.isRecutByAi?.()) return

    const shown = this.sessionProcessedFragments
    const resolution = await resolveSubtitlesProvider(config, "segmentation")
    // Quiet when no model can cut them: the captions are on screen all the same.
    if (resolution.status !== "ok") return
    // Another session has begun meanwhile.
    if (this.sessionProcessedFragments !== shown) return

    const pipeline = this.createSegmentationPipeline(resolution.ref, (chunk, nextFragments) => {
      this.showRecutChunk(chunk, nextFragments)
      this.getScheduler()?.supplementSubtitles(withoutTranslation(nextFragments))
      this.sessionProcessedFragments = withoutTranslation(pipeline.processedFragments)
    })
    this.segmentationPipeline = pipeline
    if (this.getScheduler()?.isActive()) pipeline.followPlayback()
  }

  publishSourceTrack(fragments: SubtitlesFragment[]) {
    // timeupdate may not have fired yet (paused / enable mid-video); keep display time fresh.
    const video = this.getScheduler()?.getVideoElement()
    if (video) {
      subtitlesStore.set(currentTimeMsAtom, video.currentTime * 1000)
    }
    subtitlesStore.set(sourceTrackAtom, [...fragments])
    subtitlesStore.set(
      sourceLanguageAtom,
      resolveLanguageCodeFromLocale(this.getFetcher().getSourceLanguage()),
    )
  }

  private replaceSourceTrackWindow(
    windowStartMs: number,
    windowEndMs: number,
    nextFragments: SubtitlesFragment[],
  ) {
    const previous = subtitlesStore.get(sourceTrackAtom)
    // Drop any cue that overlaps the window (not just cues whose start falls inside it).
    // Half-open: keep if end <= windowStart || start >= windowEnd.
    const kept = previous.filter(
      (fragment) => fragment.end <= windowStartMs || fragment.start >= windowEndMs,
    )
    const next = [...kept, ...nextFragments].sort((a, b) => a.start - b.start)
    this.publishSourceTrack(next)
  }

  private createSegmentationPipeline(
    providerRef: PromptableProviderRef | null,
    onChunkSegmented: ChunkSegmentedHandler,
  ): SegmentationPipeline {
    return new SegmentationPipeline({
      baselineFragments: this.sourceCache.sourceProcessedSubtitles,
      rawFragments: this.sessionSubtitles,
      getVideoElement: () => this.getScheduler()?.getVideoElement() ?? null,
      getSourceLanguage: () => this.getFetcher().getSourceLanguage(),
      providerRef,
      preSegmented: this.getFetcher().isPreSegmented?.(),
      recut: this.getFetcher().isRecutByAi?.(),
      onChunkSegmented,
    })
  }

  private showRecutChunk(chunk: SubtitlesFragment[], nextFragments: SubtitlesFragment[]) {
    const chunkStart = chunk[0]!.start
    const chunkEnd = chunk.at(-1)!.end
    this.replaceSourceTrackWindow(chunkStart, chunkEnd, nextFragments)
    // Drop identity-changed/spanning translations; keep translations for unchanged cues
    // so preSegmented (and partial AI recuts) do not wipe work then skip re-translate.
    this.getScheduler()?.reconcileTranslatedCuesAfterRecut(chunkStart, chunkEnd, nextFragments)
  }

  async processTranslatedSubtitles(config: Config | null) {
    const scheduler = this.getScheduler()
    if (!scheduler) return

    const useAiSegmentation = isAiSegmentationOn(config)

    const sessionFragments = [...this.sourceCache.sourceProcessedSubtitles]

    // Source track for display fallback; scheduler only receives translated cues
    // later. Published before the provider resolve below, which none of this
    // depends on: for a hosted provider that resolve can reach the network, and
    // this is the only path that puts captions on screen for the translated
    // flow — so sequencing it second made the original captions wait on a round
    // trip they never needed, and a hung request (backgroundFetch carries no
    // timeout) left the player in "loading" showing nothing at all.
    this.publishSourceTrack(sessionFragments)

    // Resolved once per session; the cache key needs the same identity the
    // background will use, and a hosted ref costs one status fetch here rather
    // than one per fragment. Narrowed once for the whole session: segmentation
    // and the summary are generations, so a translate-only provider keeps the
    // rule-based recut and skips the summary without a doomed prompt attempt
    // per look-ahead window.
    // Quiet: why lines can't be translated is the coordinator's to say, once a cue asks.
    const operationId = this.lifecycle.switchGeneration.current()
    const resolution = config ? await resolveSubtitlesProvider(config, "lineTranslation") : null
    const providerRef = resolution?.status === "ok" ? resolution.ref : null
    // Superseded: the session stays unclaimed, or a newer start would resume it untranslated.
    if (this.lifecycle.isSuperseded(operationId)) return
    this.sessionProcessedFragments = sessionFragments
    this.isPassthrough = false
    this.aiSegmentation = useAiSegmentation
    const promptableProviderRef =
      providerRef && canProviderRefGenerateText(providerRef) ? providerRef : null

    const videoContext: SubtitlesVideoContext = {
      videoTitle: getSourceDocumentTitle(),
      videoDescription: getDocumentDescription(document),
      aiSegmentation: useAiSegmentation,
      subtitlesTextContent: this.sessionSubtitles
        .map((f) => f.text)
        .join(getWordSeparator(this.getFetcher().getSourceLanguage())),
    }

    if (useAiSegmentation) {
      // The session ref covers segmentation too: both subtitle routes gate on
      // the same hosted feature, and per-block re-resolution would cost a
      // hostedAi.status round trip per look-ahead window.
      this.segmentationPipeline = this.createSegmentationPipeline(
        promptableProviderRef,
        (chunk, nextFragments) => {
          this.showRecutChunk(chunk, nextFragments)
          this.translationCoordinator?.noteFragmentListChanged()
        },
      )
    }

    this.translationCoordinator = new TranslationCoordinator({
      getFragments: () =>
        this.segmentationPipeline
          ? this.segmentationPipeline.processedFragments
          : this.sessionProcessedFragments,
      getVideoElement: () => scheduler.getVideoElement(),
      getCurrentState: () => scheduler.getState(),
      segmentationPipeline: this.segmentationPipeline,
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
