import type { LanguageTag } from "@read-frog/definitions"
import type { SubtitlesFetcher } from "../types"
import type { GetWantedLanguage } from "../wanted-tracks"
import type { SubtitlesFragment } from "@/utils/subtitles/types"
import { NoSubtitlesError } from "@/utils/subtitles/errors"
import { toSubtitlesFragments } from "../fragments"
import { WantedTracks } from "../wanted-tracks"

export interface SubtitlesTrack {
  language: string
  /** As the site gives them, in milliseconds; the fetcher cleans the text. */
  fragments: SubtitlesFragment[]
}

export interface SubtitlesTrackSource {
  /** Names the track the page is on now, so a change of video or track shows as a new key. */
  currentKey: () => string | null
  /**
   * Throws a `SubtitlesError` when the track cannot be loaded. A source that knows which tracks a
   * person made takes the one `wantedTracks` picks among them before any other.
   */
  load: (key: string, wantedTracks?: WantedTracks) => Promise<SubtitlesTrack>
  /** Each cue is already a subtitle line, as in a TTML file, so cues are not merged into sentences. */
  preSegmented?: boolean
}

/** For sites that serve a whole subtitle file: one load per track, shared by check and fetch. */
export class TrackSubtitlesFetcher implements SubtitlesFetcher {
  // Kept after a failed load, so a track poll does not ask the site again on every tick.
  private trackKey: string | null = null
  private trackWantedIn: LanguageTag | null = null
  private trackLoad: Promise<SubtitlesTrack> | null = null
  private sourceLanguage = ""
  private readonly wantedTracks: WantedTracks

  constructor(
    private readonly source: SubtitlesTrackSource,
    getWantedLanguage?: GetWantedLanguage,
  ) {
    this.wantedTracks = new WantedTracks(getWantedLanguage)
  }

  async fetch(): Promise<SubtitlesFragment[]> {
    const key = await this.currentKey()
    if (key === null) {
      throw new NoSubtitlesError()
    }

    const load = this.load(key)
    const track = await load.catch((error: unknown) => {
      // A failure is reported once; asking again asks the site again.
      if (this.trackLoad === load) this.trackLoad = null
      throw error
    })
    this.sourceLanguage = track.language
    return track.fragments
  }

  getSourceLanguage(): string {
    return this.sourceLanguage
  }

  isPreSegmented(): boolean {
    return this.source.preSegmented === true
  }

  // Only the file says whether a video has subtitles, so checking loads it, and `fetch` reuses that
  // load. A file of blank lines counts as none; any other failure is left for `fetch` to report.
  async hasAvailableSubtitles(): Promise<boolean> {
    const key = await this.currentKey()
    if (key === null) return false
    return this.load(key).then(
      (track) => track.fragments.length > 0,
      (error: unknown) => !(error instanceof NoSubtitlesError),
    )
  }

  private async currentKey(): Promise<string | null> {
    await this.wantedTracks.update()
    return this.source.currentKey()
  }

  private isLoaded(key: string): boolean {
    return this.trackKey === key && this.trackWantedIn === this.wantedTracks.language
  }

  private load(key: string): Promise<SubtitlesTrack> {
    if (!this.trackLoad || !this.isLoaded(key)) {
      this.trackKey = key
      this.trackWantedIn = this.wantedTracks.language
      this.trackLoad = this.loadFromSource(key)
    }
    return this.trackLoad
  }

  private async loadFromSource(key: string): Promise<SubtitlesTrack> {
    const { language, fragments } = await this.source.load(key, this.wantedTracks)
    const getCaptions = () => fragments.map((fragment) => fragment.text)
    if (!(await this.wantedTracks.isFit(language, getCaptions))) return this.loadFromSource(key)
    return { language, fragments: toSubtitlesFragments(fragments) }
  }

  async shouldUseSameTrack(): Promise<boolean> {
    const key = await this.currentKey()
    return key !== null && this.isLoaded(key)
  }

  cleanup(): void {
    this.trackKey = null
    this.trackWantedIn = null
    this.trackLoad = null
    this.sourceLanguage = ""
  }
}
