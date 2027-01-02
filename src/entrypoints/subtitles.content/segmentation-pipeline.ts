import type { PromptableProviderRef } from "@/utils/providers/provider-ref"
import type { SubtitlesFragment } from "@/utils/subtitles/types"
import { PROCESS_LOOK_AHEAD_MS } from "@/utils/constants/subtitles"
import { effectiveLookAheadMs } from "@/utils/subtitles/lookahead"
import { aiSegmentBlock } from "@/utils/subtitles/processor/ai-segmentation"
import { optimizeSubtitles } from "@/utils/subtitles/processor/optimizer"
import { endChunkAtSentence } from "@/utils/subtitles/processor/segmentation-chunk"
import { adPlayingAtom, subtitlesStore } from "./atoms"

export type ChunkSegmentedHandler = (
  chunk: SubtitlesFragment[],
  nextFragments: SubtitlesFragment[],
) => void

export class SegmentationPipeline {
  // Segmented results, read by translation pipeline
  processedFragments: SubtitlesFragment[] = []

  private rawFragments: SubtitlesFragment[]
  private segmentedRawStarts = new Set<number>()
  private aiSegmentFailedRawStarts = new Set<number>()
  private running = false
  private stopped = false

  private getVideoElement: () => HTMLVideoElement | null
  private getSourceLanguage: () => string
  private preSegmented: boolean
  private recut: boolean
  private onChunkSegmented: ChunkSegmentedHandler | null
  private unfollowPlayback: (() => void) | null = null
  /**
   * Resolved once per session by the adapter and narrowed to a promptable
   * ref, so segmentation neither pays a hostedAi.status round trip per block
   * nor sends a translate-only provider on a doomed generation per chunk.
   * Null means AI segmentation cannot run (no provider, the provider has no
   * model to prompt, or the hosted tier was unavailable when the session
   * started); chunks then fall back to `applyRules` alone until a new session
   * resolves a fresh ref.
   */
  private providerRef: PromptableProviderRef | null

  constructor(options: {
    baselineFragments?: SubtitlesFragment[]
    rawFragments: SubtitlesFragment[]
    getVideoElement: () => HTMLVideoElement | null
    getSourceLanguage: () => string
    providerRef: PromptableProviderRef | null
    preSegmented?: boolean
    /** Pre-segmented cues the AI recuts all the same (`SubtitlesFetcher.isRecutByAi`). */
    recut?: boolean
    onChunkSegmented?: ChunkSegmentedHandler
  }) {
    this.rawFragments = options.rawFragments
    this.processedFragments = [...(options.baselineFragments ?? [])]
    this.getVideoElement = options.getVideoElement
    this.getSourceLanguage = options.getSourceLanguage
    this.providerRef = options.providerRef
    this.preSegmented = options.preSegmented ?? false
    this.recut = options.recut ?? false
    this.onChunkSegmented = options.onChunkSegmented ?? null
  }

  get isRunning(): boolean {
    return this.running
  }

  hasUnprocessedChunks(): boolean {
    return this.rawFragments.some((f) => !this.segmentedRawStarts.has(f.start))
  }

  start() {
    this.stopped = false
    void this.runLoop()
  }

  stop() {
    this.stopped = true
    this.unfollowPlayback?.()
    this.unfollowPlayback = null
  }

  /**
   * Starts, and keeps ahead of playback by itself: for captions that are not translated, which have
   * no `TranslationCoordinator` to restart the pipeline as the video plays on.
   */
  followPlayback() {
    const video = this.getVideoElement()
    if (!video || this.unfollowPlayback) return
    const advance = () => {
      // An ad plays through the same element, on a clock of its own.
      if (this.running || subtitlesStore.get(adPlayingAtom) || !this.hasUnprocessedChunks()) return
      this.restart()
    }
    video.addEventListener("timeupdate", advance)
    video.addEventListener("seeked", advance)
    this.unfollowPlayback = () => {
      video.removeEventListener("timeupdate", advance)
      video.removeEventListener("seeked", advance)
    }
    this.start()
  }

  restart() {
    void this.runLoop()
  }

  clearFailedStarts() {
    for (const start of this.aiSegmentFailedRawStarts) {
      this.segmentedRawStarts.delete(start)
    }
    this.aiSegmentFailedRawStarts.clear()
  }

  private async runLoop() {
    if (this.running) return
    this.running = true

    const video = this.getVideoElement()
    if (!video) {
      this.running = false
      return
    }

    try {
      while (!this.stopped && this.hasUnprocessedChunks()) {
        const didWork = await this.processNextChunk(video.currentTime * 1000)
        if (!didWork) break
      }
    } finally {
      this.running = false
    }
  }

  private async processNextChunk(currentTimeMs: number): Promise<boolean> {
    if (this.stopped) return false

    const chunk = this.findNextChunk(currentTimeMs)
    if (chunk.length === 0) return false

    chunk.forEach((f) => this.segmentedRawStarts.add(f.start))

    if (!this.providerRef || (this.preSegmented && !this.recut)) {
      // Do not leave starts marked segmented with no replacement (would skip forever).
      this.replaceProcessedChunk(chunk, this.applyRules(chunk))
      return true
    }

    try {
      const segmented = await aiSegmentBlock(chunk, this.providerRef, { recut: this.recut })
      // Session may have been torn down while the AI call was in flight.
      if (this.stopped) {
        chunk.forEach((f) => this.segmentedRawStarts.delete(f.start))
        return true
      }
      this.replaceProcessedChunk(chunk, this.applyRules(segmented))
    } catch {
      if (this.stopped) {
        chunk.forEach((f) => this.segmentedRawStarts.delete(f.start))
        return true
      }
      chunk.forEach((f) => this.aiSegmentFailedRawStarts.add(f.start))
      this.replaceProcessedChunk(chunk, this.applyRules(chunk))
    }

    return true
  }

  private applyRules(fragments: SubtitlesFragment[]): SubtitlesFragment[] {
    return this.preSegmented ? fragments : optimizeSubtitles(fragments, this.getSourceLanguage())
  }

  private replaceProcessedChunk(chunk: SubtitlesFragment[], nextFragments: SubtitlesFragment[]) {
    // Do not mutate processed fragments or notify the adapter after stop().
    if (this.stopped) return

    const chunkStart = chunk[0]!.start
    const chunkEnd = chunk.at(-1)!.end

    // Drop any cue that overlaps the window (not just cues whose start falls inside it).
    // Half-open: keep if end <= chunkStart || start >= chunkEnd.
    this.processedFragments = this.processedFragments.filter(
      (fragment) => fragment.end <= chunkStart || fragment.start >= chunkEnd,
    )
    this.processedFragments.push(...nextFragments)
    this.processedFragments.sort((a, b) => a.start - b.start)

    this.onChunkSegmented?.(chunk, nextFragments)
  }

  private findNextChunk(currentTimeMs: number): SubtitlesFragment[] {
    const searchStart = Math.max(0, currentTimeMs - 10_000)
    const isUnprocessed = (f: SubtitlesFragment) => !this.segmentedRawStarts.has(f.start)
    const firstIndex = this.rawFragments.findIndex(
      (f) => f.start >= searchStart && isUnprocessed(f),
    )
    const firstUnprocessed = this.rawFragments[firstIndex]
    if (!firstUnprocessed) return []

    // Only segment chunks within the look-ahead window ahead of the current
    // position. Without this bound the loop keeps segmenting until the end of
    // the video regardless of how far playback has actually reached, which
    // eagerly sends the entire remaining video to the AI segmentation model.
    // Chunks further ahead are picked up later, once playback advances and the
    // translation coordinator or `followPlayback` restarts the pipeline.
    const lookAheadMs = effectiveLookAheadMs(
      PROCESS_LOOK_AHEAD_MS,
      this.getVideoElement()?.playbackRate,
    )
    if (firstUnprocessed.start > currentTimeMs + lookAheadMs) return []

    const windowEnd = firstUnprocessed.start + lookAheadMs
    // One unbroken run: `replaceProcessedChunk` drops every cue between a chunk's two ends, so one
    // that reached past fragments already segmented would take their cues with it for good.
    let end = firstIndex + 1
    while (
      end < this.rawFragments.length &&
      this.rawFragments[end]!.start < windowEnd &&
      isUnprocessed(this.rawFragments[end]!)
    ) {
      end++
    }
    const chunk = this.rawFragments.slice(firstIndex, end)
    const next = this.rawFragments[end]
    const runsOn = next !== undefined && isUnprocessed(next)
    return runsOn ? endChunkAtSentence(chunk, next) : chunk
  }
}
