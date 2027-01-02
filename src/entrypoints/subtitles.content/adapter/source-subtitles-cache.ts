import type { AdapterContext } from "./adapter-context"
import type { SubtitlesFetcher } from "@/utils/subtitles/fetchers/types"
import type { SubtitlesFragment } from "@/utils/subtitles/types"
import { dequal } from "dequal"
import { getLocalConfig } from "@/utils/config/storage"
import { DEFAULT_CONFIG } from "@/utils/constants/config"
import { getSourceDocumentTitle } from "@/utils/content/document-title"
import { NoSubtitlesError } from "@/utils/subtitles/errors"
import { downloadSubtitlesAsSrt } from "@/utils/subtitles/srt"
import { createOperationGeneration } from "./operation-generation"
import { SourceTrack } from "./source-track"

type SourceSubtitlesCacheDeps = Pick<AdapterContext, "config" | "getFetcher">

/** The track loaded last: for the video, the transcript, a download or a summary. */
export class SourceSubtitlesCache {
  private readonly config: SourceSubtitlesCacheDeps["config"]
  private readonly getFetcher: SourceSubtitlesCacheDeps["getFetcher"]
  track: SourceTrack | null = null
  private readonly sourceCacheGeneration = createOperationGeneration()

  constructor({ config, getFetcher }: SourceSubtitlesCacheDeps) {
    this.config = config
    this.getFetcher = getFetcher
  }

  downloadSourceSubtitles = async () => {
    const { linesToSave } = await this.getOrLoadTrack()

    await downloadSubtitlesAsSrt({
      subtitles: linesToSave,
      pageTitle: getSourceDocumentTitle(),
      videoId: this.config.getDownloadVideoId?.() ?? this.config.getVideoId?.(),
    })
  }

  async getOrLoadTrack(signal?: AbortSignal): Promise<SourceTrack> {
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
    const held = this.track?.videoId === currentVideoId ? this.track : null
    const isSameTrack = held !== null && (await fetcher.shouldUseSameTrack(held.subtitles))
    assertCurrent()

    const subtitles =
      isSameTrack && held === this.track
        ? held.subtitles
        : await this.fetchSubtitles(fetcher, assertCurrent)
    const { aiSegmentation: cut } = ((await getLocalConfig()) ?? DEFAULT_CONFIG).videoSubtitles
    assertCurrent()

    // The video and the transcript can load the same captions at once. The second load must not
    // start them over: what the AI is being asked about them would come back to nothing.
    if (this.track?.videoId === currentVideoId && dequal(subtitles, this.track.subtitles)) {
      this.track.subtitles = subtitles
      this.track.cutter?.setCut(cut)
    } else {
      this.track = new SourceTrack({
        videoId: currentVideoId,
        language: fetcher.getSourceLanguage(),
        subtitles,
        isPreSegmented: fetcher.isPreSegmented?.() ?? false,
        cut,
      })
    }
    return this.track
  }

  private async fetchSubtitles(
    fetcher: SubtitlesFetcher,
    assertCurrent: () => void,
  ): Promise<SubtitlesFragment[]> {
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
    return subtitles
  }

  clearSourceCache() {
    this.sourceCacheGeneration.next()
    this.track = null
  }
}
