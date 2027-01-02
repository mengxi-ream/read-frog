import type { AdapterContext } from "./adapter-context"
import type { SourceSubtitlesCache } from "./source-subtitles-cache"
import type { Config } from "@/types/config/config"
import { requestVideoSummary } from "@/utils/subtitles/video-summary"
import {
  currentVideoIdAtom,
  isVideoPendingAtom,
  subtitlesStore,
  videoSummaryPartialAtom,
} from "../atoms"

type VideoSummaryStreamDeps = Pick<AdapterContext, "config"> & {
  sourceCache: Pick<SourceSubtitlesCache, "getOrLoadTrack">
}

export class VideoSummaryStream {
  private readonly config: VideoSummaryStreamDeps["config"]
  private readonly sourceCache: VideoSummaryStreamDeps["sourceCache"]
  private summaryAbortController: AbortController | null = null

  constructor({ config, sourceCache }: VideoSummaryStreamDeps) {
    this.config = config
    this.sourceCache = sourceCache
  }

  generateVideoSummary = async (config: Config, videoId = this.config.getVideoId?.() ?? null) => {
    // A stale query must not cancel the new video's stream or borrow its subtitles.
    if (
      videoId === null ||
      videoId !== subtitlesStore.get(currentVideoIdAtom) ||
      videoId !== (this.config.getVideoId?.() ?? null)
    ) {
      throw new DOMException("Video summary superseded", "AbortError")
    }
    this.summaryAbortController?.abort()
    const abortController = new AbortController()
    this.summaryAbortController = abortController
    const { signal } = abortController
    subtitlesStore.set(videoSummaryPartialAtom, "")
    try {
      const track = await this.sourceCache.getOrLoadTrack(signal)
      signal.throwIfAborted()
      const summary = await requestVideoSummary(track.linesByRules, config, {
        signal,
        onChunk: (partialMarkdown) => {
          if (!signal.aborted) {
            subtitlesStore.set(videoSummaryPartialAtom, partialMarkdown)
          }
        },
      })
      signal.throwIfAborted()
      return summary
    } finally {
      if (this.summaryAbortController === abortController) {
        this.summaryAbortController = null
      }
    }
  }

  prepareSummaryForNavigation() {
    subtitlesStore.set(currentVideoIdAtom, null)
    subtitlesStore.set(isVideoPendingAtom, true)
    this.cancelVideoSummary()
  }

  private cancelVideoSummary() {
    this.summaryAbortController?.abort()
    this.summaryAbortController = null
    subtitlesStore.set(videoSummaryPartialAtom, "")
  }
}
