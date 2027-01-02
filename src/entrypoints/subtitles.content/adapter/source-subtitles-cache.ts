import type { AdapterContext } from "./adapter-context"
import type { Config } from "@/types/config/config"
import type { CaptionLine } from "@/utils/subtitles/processor/caption-lines"
import type { SubtitlesFragment } from "@/utils/subtitles/types"
import { dequal } from "dequal"
import { storage } from "#imports"
import { parseConfig } from "@/utils/config/repair"
import { getLocalConfig } from "@/utils/config/storage"
import { CONFIG_STORAGE_KEY, DEFAULT_CONFIG } from "@/utils/constants/config"
import { getSourceDocumentTitle } from "@/utils/content/document-title"
import { NoSubtitlesError } from "@/utils/subtitles/errors"
import { CaptionCutter, cutByRules } from "@/utils/subtitles/processor/caption-cutter"
import { downloadSubtitlesAsSrt } from "@/utils/subtitles/srt"
import { createOperationGeneration } from "./operation-generation"

type SourceSubtitlesCacheDeps = Pick<AdapterContext, "config" | "getFetcher">

export class SourceSubtitlesCache {
  private readonly config: SourceSubtitlesCacheDeps["config"]
  private readonly getFetcher: SourceSubtitlesCacheDeps["getFetcher"]
  sourceSubtitles: SubtitlesFragment[] = []
  /** Null for a track that is shown as it comes (`isPreSegmented`). */
  cutter: CaptionCutter | null = null
  /** Called with `lines` cut anew, as `CaptionCutter.onLinesChange`; null while nothing shows them. */
  onLinesChange: CaptionCutter["onLinesChange"] = null
  sourceVideoId: string | null = null
  private unwatchConfig: (() => void) | null = null
  private readonly sourceCacheGeneration = createOperationGeneration()

  constructor({ config, getFetcher }: SourceSubtitlesCacheDeps) {
    this.config = config
    this.getFetcher = getFetcher
  }

  /** The lines the video and the transcript show. */
  get lines(): CaptionLine[] {
    return this.cutter?.lines ?? this.sourceSubtitles
  }

  get linesByRules(): CaptionLine[] {
    return this.cutter
      ? cutByRules(this.sourceSubtitles, this.getFetcher().getSourceLanguage())
      : this.sourceSubtitles
  }

  downloadSourceSubtitles = async () => {
    await this.getOrLoadSourceSubtitles()

    await downloadSubtitlesAsSrt({
      subtitles: this.lines,
      pageTitle: getSourceDocumentTitle(),
      videoId: this.config.getDownloadVideoId?.() ?? this.config.getVideoId?.(),
    })
  }

  async getOrLoadSourceSubtitles(signal?: AbortSignal): Promise<SubtitlesFragment[]> {
    const currentVideoId = this.config.getVideoId?.() ?? null
    const fetcher = this.getFetcher()
    const cacheGeneration = this.sourceCacheGeneration.current()
    const assertCurrent = () => {
      signal?.throwIfAborted()
      if (
        !this.sourceCacheGeneration.isCurrent(cacheGeneration) ||
        fetcher !== this.getFetcher() ||
        currentVideoId !== (this.config.getVideoId?.() ?? null)
      ) {
        throw new DOMException("Subtitle load superseded", "AbortError")
      }
    }
    assertCurrent()
    // Asking the fetcher can cost a round trip to the page, so skip it when nothing is cached.
    const hasCachedSource = this.sourceVideoId === currentVideoId && this.sourceSubtitles.length > 0
    const useSameTrack = hasCachedSource && (await fetcher.shouldUseSameTrack())
    assertCurrent()

    if (useSameTrack && this.sourceVideoId === currentVideoId && this.sourceSubtitles.length > 0) {
      return this.sourceSubtitles
    }

    let hasSubtitles: boolean
    try {
      hasSubtitles = await fetcher.hasAvailableSubtitles()
    } finally {
      // A lookup that failed after its video was left reports as superseded, not as its failure.
      assertCurrent()
    }
    if (!hasSubtitles) {
      throw new NoSubtitlesError()
    }

    let subtitles: SubtitlesFragment[]
    try {
      subtitles = await fetcher.fetch()
    } finally {
      assertCurrent()
    }
    if (subtitles.length === 0) {
      throw new NoSubtitlesError()
    }

    const { videoSubtitles } = (await getLocalConfig()) ?? DEFAULT_CONFIG
    assertCurrent()

    // The video and the transcript can load the same captions at once. The second load must not
    // start them over: what the AI is being asked about them would come back to nothing.
    if (this.sourceVideoId === currentVideoId && dequal(subtitles, this.sourceSubtitles)) {
      return this.sourceSubtitles
    }

    this.clearCutter()
    this.sourceVideoId = currentVideoId
    this.sourceSubtitles = subtitles
    if (!fetcher.isPreSegmented?.()) {
      const cutter = new CaptionCutter({
        fragments: subtitles,
        language: fetcher.getSourceLanguage(),
        cut: videoSubtitles.aiSegmentation,
      })
      cutter.onLinesChange = (change) => {
        // The AI can answer for a track that is gone.
        if (cutter === this.cutter) this.onLinesChange?.(change)
      }
      this.cutter = cutter
      this.followConfig(cutter)
    }

    return subtitles
  }

  /** The reader's choice applies to the track at once, with subtitles on or only the transcript. */
  private followConfig(cutter: CaptionCutter) {
    this.unwatchConfig = storage.watch<Config>(`local:${CONFIG_STORAGE_KEY}`, (config) => {
      if (config) cutter.setCut(parseConfig(config).config.videoSubtitles.aiSegmentation)
    })
  }

  private clearCutter() {
    this.unwatchConfig?.()
    this.unwatchConfig = null
    this.cutter = null
  }

  clearSourceCache() {
    this.sourceCacheGeneration.next()
    this.sourceSubtitles = []
    this.clearCutter()
    this.sourceVideoId = null
  }
}
