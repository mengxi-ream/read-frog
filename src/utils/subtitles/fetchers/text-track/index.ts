import type { SubtitlesFetcher } from "../types"
import type { GetWantedLanguage } from "../wanted-tracks"
import type { SubtitlesFragment } from "@/utils/subtitles/types"
import {
  TEXT_TRACK_CUE_POLL_INTERVAL_MS,
  TEXT_TRACK_CUE_WAIT_TIMEOUT_MS,
  TEXT_TRACK_NATIVE_REHIDE_DELAY_MS,
} from "@/utils/constants/subtitles"
import { pollUntil } from "@/utils/poll"
import { NoSubtitlesError, VideoNotFoundError } from "@/utils/subtitles/errors"
import { WantedTracks } from "../wanted-tracks"
import { alignToVideo, cuesToFragments } from "./cues"

interface TextTrackFetcherOptions {
  resolveVideo: () => HTMLVideoElement | null
  getVideoId: () => string | null
  isSourceTrack?: (track: TextTrack) => boolean
  // A track the player shows that the reader chose there; it is read whatever `isSourceTrack` says.
  isPlayerPick?: (track: TextTrack) => boolean
  // A track that may count from a broadcast hour; only these are moved back onto the video.
  isBroadcastTimed?: (track: TextTrack) => boolean
  // A source track a person made, which is taken first when it is in the wanted language.
  isHumanMade?: (track: TextTrack) => boolean
  getWantedLanguage?: GetWantedLanguage
}

const SUBTITLE_KINDS = new Set<TextTrackKind>(["subtitles", "captions"])

export class TextTrackFetcher implements SubtitlesFetcher {
  private subtitles: SubtitlesFragment[] = []
  private sourceLanguage = ""
  private cachedTrackHash: string | null = null
  // Kept after a failed load, so a track poll does not load the same track again on every tick.
  private attemptedTrackHash: string | null = null
  private playerModes = new Map<TextTrack, TextTrackMode>()
  private rehideTimer: ReturnType<typeof setTimeout> | null = null
  private watchedTracks: TextTrackList | null = null
  private readonly wantedTracks: WantedTracks
  // Only we set "hidden", so any other mode is what the player now wants restored.
  private readonly rehideOnTrackChange = () => {
    for (const track of Array.from(this.watchedTracks ?? [])) {
      if (track.mode !== "hidden") {
        this.playerModes.set(track, track.mode)
      }
    }
    this.hideShowingTracks()
  }

  constructor(private options: TextTrackFetcherOptions) {
    this.wantedTracks = new WantedTracks(options.getWantedLanguage)
  }

  async fetch(): Promise<SubtitlesFragment[]> {
    await this.wantedTracks.update()
    return this.loadPickedTrack()
  }

  private async loadPickedTrack(): Promise<SubtitlesFragment[]> {
    const video = this.options.resolveVideo()
    if (!video) {
      throw new VideoNotFoundError()
    }

    const track = this.selectTrack(video)
    this.attemptedTrackHash = track ? this.buildTrackHash(track) : null
    if (!track) {
      throw new NoSubtitlesError()
    }

    const trackHash = this.buildTrackHash(track)
    if (this.subtitles.length > 0 && this.cachedTrackHash === trackHash) {
      return this.subtitles
    }

    this.ensureLoading(track)
    const raw = cuesToFragments(await this.waitForCues(track))
    const fragments = this.options.isBroadcastTimed?.(track)
      ? alignToVideo(raw, await this.waitForDuration(video))
      : raw
    if (fragments.length === 0) {
      throw new NoSubtitlesError()
    }
    const getCaptions = () => fragments.map((fragment) => fragment.text)
    if (!(await this.wantedTracks.isFit(track.language, getCaptions, trackHash))) {
      return this.loadPickedTrack()
    }

    this.subtitles = fragments
    this.sourceLanguage = track.language
    this.cachedTrackHash = trackHash

    return fragments
  }

  getSourceLanguage(): string {
    return this.sourceLanguage
  }

  // A track can be there and never get a cue, so checking loads the cues and `fetch` reuses them.
  // A missing video is not a captionless one, so that error goes to the caller.
  async hasAvailableSubtitles(): Promise<boolean> {
    // The reader can pick another track while the cues load; the answer is for the one picked.
    for (;;) {
      await this.wantedTracks.update()
      const picked = this.pickedTrackHash()
      const found = await this.loadPickedTrack().then(
        () => true,
        (error: unknown) => {
          if (error instanceof NoSubtitlesError) return false
          throw error
        },
      )
      if (this.pickedTrackHash() === picked) return found
    }
  }

  async shouldUseSameTrack(): Promise<boolean> {
    await this.wantedTracks.update()
    // A video missing for a moment is no track change; a navigation or a leave handles one gone.
    if (!this.options.resolveVideo()) return true
    const picked = this.pickedTrackHash()
    // Cues still held from another track are not this one's, so that track is loaded again.
    return (
      picked === this.attemptedTrackHash &&
      (this.cachedTrackHash === null || this.cachedTrackHash === picked)
    )
  }

  hideNativeSubtitles(): void {
    this.hideShowingTracks()
    this.clearRehideTimer()
    this.rehideTimer = setTimeout(() => {
      this.rehideTimer = null
      this.hideShowingTracks()
    }, TEXT_TRACK_NATIVE_REHIDE_DELAY_MS)
    this.watchTrackChanges()
  }

  showNativeSubtitles(): void {
    // Before restoring, or putting a track back to "showing" re-triggers the watcher.
    this.unwatchTrackChanges()
    this.clearRehideTimer()
    for (const [track, mode] of this.playerModes) {
      // A track the player moved off our "hidden" already has the mode it wants.
      if (track.mode === "hidden") {
        track.mode = mode
      }
    }
    this.playerModes.clear()
  }

  cleanup(): void {
    this.showNativeSubtitles()
    this.subtitles = []
    this.sourceLanguage = ""
    this.cachedTrackHash = null
    this.attemptedTrackHash = null
  }

  private buildTrackHash(track: TextTrack): string {
    return [this.options.getVideoId() ?? "", track.language, track.label, track.kind].join(":")
  }

  private pickedTrackHash(): string | null {
    const video = this.options.resolveVideo()
    const track = video ? this.selectTrack(video) : null
    return track ? this.buildTrackHash(track) : null
  }

  private selectTrack(video: HTMLVideoElement): TextTrack | null {
    const { isSourceTrack, isPlayerPick, isHumanMade } = this.options
    const subtitleTracks = Array.from(video.textTracks).filter((track) =>
      SUBTITLE_KINDS.has(track.kind),
    )
    // A track the player shows is still its pick once we hide it under our overlay.
    const isShown = (track: TextTrack) => (this.playerModes.get(track) ?? track.mode) === "showing"
    const candidates = subtitleTracks.filter((track) => !isSourceTrack || isSourceTrack(track))
    const wantedTrack =
      isHumanMade &&
      this.wantedTracks.pick(candidates.filter(isHumanMade), {
        getLabel: (track) => track.language,
        getId: (track) => this.buildTrackHash(track),
        isPicked: isShown,
      })
    const playerPick = isPlayerPick
      ? subtitleTracks.find((track) => isShown(track) && isPlayerPick(track))
      : undefined
    return (
      wantedTrack ??
      playerPick ??
      candidates.find(isShown) ??
      candidates.find((track) => track.kind === "subtitles") ??
      candidates[0] ??
      null
    )
  }

  private setMode(track: TextTrack, mode: TextTrackMode): void {
    // Only a mode other than our "hidden" changes here, so it is the player's latest choice.
    this.playerModes.set(track, track.mode)
    track.mode = mode
  }

  private ensureLoading(track: TextTrack): void {
    if (track.mode === "disabled") {
      this.setMode(track, "hidden")
    }
  }

  private hideShowingTracks(): void {
    const video = this.options.resolveVideo()
    if (!video) {
      return
    }

    for (const track of Array.from(video.textTracks)) {
      if (track.mode === "showing") {
        this.setMode(track, "hidden")
      }
    }
  }

  // The player can reveal captions long after we hid them, so stay subscribed.
  private watchTrackChanges(): void {
    const tracks = this.options.resolveVideo()?.textTracks ?? null
    if (!tracks || tracks === this.watchedTracks) {
      return
    }

    this.unwatchTrackChanges()
    this.watchedTracks = tracks
    tracks.addEventListener("addtrack", this.rehideOnTrackChange)
    tracks.addEventListener("change", this.rehideOnTrackChange)
  }

  private unwatchTrackChanges(): void {
    this.watchedTracks?.removeEventListener("addtrack", this.rehideOnTrackChange)
    this.watchedTracks?.removeEventListener("change", this.rehideOnTrackChange)
    this.watchedTracks = null
  }

  private clearRehideTimer(): void {
    if (this.rehideTimer !== null) {
      clearTimeout(this.rehideTimer)
      this.rehideTimer = null
    }
  }

  private async waitForCues(track: TextTrack): Promise<TextTrackCueList> {
    const cues = await pollUntil(() => (track.cues?.length ? track.cues : null), {
      timeoutMs: TEXT_TRACK_CUE_WAIT_TIMEOUT_MS,
      intervalMs: TEXT_TRACK_CUE_POLL_INTERVAL_MS,
    })
    if (!cues) {
      throw new NoSubtitlesError()
    }
    return cues
  }

  // Cues can land before the video's length is known (NaN before metadata, Infinity until a
  // streamed source sets it), and the fragments are cached once aligned. A live video never gets
  // a length, so it waits out the timeout and keeps its times.
  private async waitForDuration(video: HTMLVideoElement): Promise<number> {
    const duration = await pollUntil(
      () => (Number.isFinite(video.duration) ? video.duration : null),
      {
        timeoutMs: TEXT_TRACK_CUE_WAIT_TIMEOUT_MS,
        intervalMs: TEXT_TRACK_CUE_POLL_INTERVAL_MS,
      },
    )
    return duration ?? Number.NaN
  }
}
