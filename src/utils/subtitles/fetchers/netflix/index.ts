import type { LanguageTag } from "@read-frog/definitions"
import type { SubtitlesFetcher } from "../types"
import type { GetWantedLanguage } from "../wanted-tracks"
import type { SubtitlesFragment } from "@/utils/subtitles/types"
import { z } from "zod"
import {
  NETFLIX_LOAD_POST_MESSAGE_TIMEOUT_MS,
  NETFLIX_SUBTITLES_REQUEST_TYPE,
  NETFLIX_SUBTITLES_RESPONSE_TYPE,
  POST_MESSAGE_TIMEOUT_MS,
} from "@/utils/constants/subtitles"
import {
  NoSubtitlesError,
  SubtitlesTimeoutError,
  TrackFileNotLoadedError,
} from "@/utils/subtitles/errors"
import { postMessageRequest } from "../post-message-request"
import { parseTtml } from "../ttml"
import { WantedTracks } from "../wanted-tracks"

export type NetflixSubtitlesAction = "state" | "load" | "restore"

const netflixSubtitlesResponseSchema = z.object({
  type: z.string(),
  requestId: z.string(),
  movieId: z.number().nullable(),
  trackId: z.string().nullable(),
  // The tracks that can be translated. Missing from a page script an extension update left behind.
  tracks: z.array(z.object({ trackId: z.string(), language: z.string() })).default([]),
  translatable: z.boolean(),
  ttml: z.string().nullable(),
})

export type NetflixSubtitlesResponse = z.infer<typeof netflixSubtitlesResponseSchema>

async function requestNetflixSubtitles(
  action: NetflixSubtitlesAction,
  wantedTrackId: string | null = null,
): Promise<NetflixSubtitlesResponse | null> {
  const response = await postMessageRequest(
    NETFLIX_SUBTITLES_RESPONSE_TYPE,
    { type: NETFLIX_SUBTITLES_REQUEST_TYPE, action, wantedTrackId },
    action === "load" ? NETFLIX_LOAD_POST_MESSAGE_TIMEOUT_MS : POST_MESSAGE_TIMEOUT_MS,
  )
  const parsed = netflixSubtitlesResponseSchema.safeParse(response)
  return parsed.success ? parsed.data : null
}

interface NetflixLoad {
  movieId: number | null
  trackId: string | null
  /** The language its subtitles were wanted in. */
  wantedIn: LanguageTag | null
}

export class NetflixSubtitlesFetcher implements SubtitlesFetcher {
  private subtitles: SubtitlesFragment[] = []
  private sourceLanguage = ""
  // What the latest load found, even one that ended without subtitles.
  private lastLoad: NetflixLoad | null = null
  private loadsInFlight = 0
  private readonly wantedTracks: WantedTracks

  constructor(getWantedLanguage?: GetWantedLanguage) {
    this.wantedTracks = new WantedTracks(getWantedLanguage)
  }

  async fetch(): Promise<SubtitlesFragment[]> {
    let response: NetflixSubtitlesResponse | null
    let wantedIn: LanguageTag | null
    this.loadsInFlight++
    try {
      await this.wantedTracks.update()
      wantedIn = this.wantedTracks.language
      const wantedTrackId =
        wantedIn && this.pickWantedTrackId(await requestNetflixSubtitles("state"))
      response = await requestNetflixSubtitles("load", wantedTrackId)
    } finally {
      this.loadsInFlight--
    }

    const last = this.lastLoad
    const found = {
      movieId: response?.movieId ?? null,
      trackId: response?.trackId ?? null,
      wantedIn,
    }
    // Recorded before the checks below, so the track poll also compares with a load that failed.
    this.lastLoad = found
    if (
      this.subtitles.length > 0 &&
      found.movieId === last?.movieId &&
      found.trackId === last.trackId
    ) {
      return this.subtitles
    }
    this.subtitles = []
    this.sourceLanguage = ""

    // No reply, or a player that never became ready: either way the wait ran out.
    if (!response || response.movieId === null) {
      throw new SubtitlesTimeoutError()
    }
    if (!response.translatable) {
      throw new NoSubtitlesError()
    }
    // The video has a usable track, but its subtitle file never reached the page script.
    if (!response.ttml) {
      throw new TrackFileNotLoadedError()
    }

    const parsed = parseTtml(response.ttml)
    if (!parsed.fragments.length) {
      throw new NoSubtitlesError()
    }

    this.subtitles = parsed.fragments
    this.sourceLanguage = parsed.language
    return this.subtitles
  }

  getSourceLanguage(): string {
    return this.sourceLanguage
  }

  isPreSegmented(): boolean {
    return true
  }

  async hasAvailableSubtitles(): Promise<boolean> {
    return true
  }

  // Netflix's track poll asks this every second, so only a change should start a load: on the page,
  // or in the language the subtitles are wanted in.
  async shouldUseSameTrack(): Promise<boolean> {
    // Starting another load now would only throw away the one still running.
    if (this.loadsInFlight > 0) {
      return true
    }
    const lastLoad = this.lastLoad
    if (!lastLoad) {
      return false
    }
    const response = await requestNetflixSubtitles("state")
    if (!response) {
      return true
    }
    await this.wantedTracks.update()
    // A failed load counts too: the same failure is not retried every second, but a new episode,
    // another track to take, or a player that is finally ready still reloads.
    if (response.movieId !== lastLoad.movieId || this.wantedTracks.language !== lastLoad.wantedIn) {
      return false
    }
    const wantedTrackId = this.pickWantedTrackId(response)
    if (wantedTrackId) return wantedTrackId === lastLoad.trackId
    return !response.translatable || response.trackId === lastLoad.trackId
  }

  /** The player's list is the one way to know a track: its file is only had by switching to it. */
  private pickWantedTrackId(response: NetflixSubtitlesResponse | null): string | null {
    const wantedTrack = this.wantedTracks.pick(response?.tracks ?? [], {
      getLabel: (track) => track.language,
      isPicked: (track) => track.trackId === response?.trackId,
    })
    return wantedTrack?.trackId ?? null
  }

  showNativeSubtitles(): void {
    void requestNetflixSubtitles("restore")
  }

  // Puts back the viewer's own track, also where the subtitles feature's load replaced it: the page
  // keeps one such record a tab.
  async restorePlayerCaptions(): Promise<void> {
    await requestNetflixSubtitles("restore")
  }

  cleanup(): void {
    this.subtitles = []
    this.sourceLanguage = ""
    this.lastLoad = null
  }
}
