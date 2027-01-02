import type { SubtitlesFragment } from "../../types"
import type { SubtitlesFetcher } from "../types"
import type { GetWantedLanguage } from "../wanted-tracks"
import type { CaptionTrack, PlayerData, YoutubeTimedText } from "./types"
import { getLocalConfig } from "@/utils/config/storage"
import {
  ENSURE_SUBTITLES_REQUEST_TYPE,
  ENSURE_SUBTITLES_RESPONSE_TYPE,
  FETCH_RETRY_DELAY_MS,
  MAX_FETCH_RETRIES,
  MAX_PLAYER_RESPONSE_WAIT_ATTEMPTS,
  MAX_PLAYER_WAIT_ATTEMPTS,
  MAX_POT_WAIT_ATTEMPTS,
  MAX_SELECTED_TRACK_WAIT_ATTEMPTS,
  MAX_STATE_WAIT_ATTEMPTS,
  PLAYER_DATA_REQUEST_TYPE,
  PLAYER_DATA_RESPONSE_TYPE,
  PLAYER_RESPONSE_PENDING_ERROR,
  PLAYER_WAIT_INTERVAL_MS,
  POT_WAIT_INTERVAL_MS,
  SELECTED_TRACK_WAIT_INTERVAL_MS,
  STATE_WAIT_INTERVAL_MS,
  TURN_OFF_SUBTITLES_REQUEST_TYPE,
  TURN_OFF_SUBTITLES_RESPONSE_TYPE,
  WAIT_TIMEDTEXT_REQUEST_TYPE,
  WAIT_TIMEDTEXT_RESPONSE_TYPE,
} from "@/utils/constants/subtitles"
import { isFetchNetworkError } from "@/utils/fetch-network-error"
import { i18n } from "@/utils/i18n"
import { sleep } from "@/utils/sleep"
import {
  NoSubtitlesError,
  OverlaySubtitlesError,
  SubtitlesTimeoutError,
  TrackFileNotLoadedError,
  VideoNotFoundError,
} from "@/utils/subtitles/errors"
import { postMessageRequest } from "@/utils/subtitles/fetchers/post-message-request"
import { getYoutubeVideoId } from "@/utils/subtitles/video-id"
import { WantedTracks } from "../wanted-tracks"
import { detectFormat } from "./format-detector"
import { filterNoiseFromEvents } from "./noise-filter"
import {
  parseAnimatedSubtitles,
  parseKaraokeSubtitles,
  parseScrollingAsrSubtitles,
  parseStandardSubtitles,
  parseStylizedKaraokeSubtitles,
} from "./parser"
import { extractPotToken } from "./pot-token"
import { youtubeSubtitlesResponseSchema } from "./types"
import { buildSubtitleUrl } from "./url-builder"

// A response still pending after its long wait has run out of time just like no answer at all.
function playerDataError(error: string | undefined): OverlaySubtitlesError {
  if (error === "TIMEOUT" || error === PLAYER_RESPONSE_PENDING_ERROR) {
    return new SubtitlesTimeoutError()
  }
  return new OverlaySubtitlesError(
    i18n.t("subtitles.errors.fetchSubTimeout"),
    error === "PLAYER_NOT_FOUND" ? "SUBTITLES_VIDEO_NOT_FOUND" : "SUBTITLES_TRACK_LOAD_FAILED",
  )
}

function hasSelectedTrack(playerData: PlayerData): boolean {
  return Boolean(playerData.selectedTrackVssId || playerData.selectedTrackLanguageCode)
}

function getDefaultTrack(playerData: PlayerData): CaptionTrack | null {
  const index = playerData.defaultCaptionTrackIndex
  if (index === null) return null
  return playerData.captionTracks[index] ?? null
}

function getEventTexts(events: YoutubeTimedText[]): string[] {
  return events
    .map((event) => (event.segs ?? []).map((segment) => segment.utf8).join(""))
    .filter((text) => text.trim())
}

export async function requestPlayerData(videoId: string): Promise<{
  success: boolean
  error?: string
  data?: PlayerData
}> {
  const resp = await postMessageRequest(PLAYER_DATA_RESPONSE_TYPE, {
    type: PLAYER_DATA_REQUEST_TYPE,
    expectedVideoId: videoId,
  })
  if (!resp) return { success: false, error: "TIMEOUT" }
  return { success: resp.success, error: resp.error, data: resp.data }
}

export class YoutubeSubtitlesFetcher implements SubtitlesFetcher {
  private subtitles: SubtitlesFragment[] = []
  private sourceLanguage: string = ""
  private cachedTrackHash: string | null = null
  // What the AI segmentation switch said when `subtitles` were parsed: `processRawEvents` gives it
  // single words where the rules get lines.
  private parsedForAiSegmentation = false
  private preSegmented: boolean = false
  // `subtitles` have lost the captions' line breaks, or are single words; see `getCaptionTexts`.
  private captionTexts: string[] | null = null
  // Bumped by cleanup() so a player lookup still waiting gives up.
  private lookupGeneration = 0
  // The video whose captions this fetcher turned on to be given them, until it turns them off, with
  // what the player remembered of the reader's choice before.
  private captionsTurnedOn: { videoId: string; stickyCaptions: unknown } | null = null
  private readonly wantedTracks: WantedTracks

  constructor(getWantedLanguage?: GetWantedLanguage) {
    this.wantedTracks = new WantedTracks(getWantedLanguage)
  }

  async fetch(): Promise<SubtitlesFragment[]> {
    const videoId = getYoutubeVideoId()
    if (!videoId) {
      throw new VideoNotFoundError()
    }

    await this.wantedTracks.update()
    if ((await this.isTrackUnchanged()) && (await this.isParsedAsConfigured())) {
      return this.subtitles
    }

    const { track, events } = await this.loadSelectedTrack(videoId)

    this.sourceLanguage = track.languageCode
    this.subtitles = await this.processRawEvents(events)
    this.cachedTrackHash = this.buildTrackHash(videoId, track)

    return this.subtitles
  }

  private async loadSelectedTrack(
    videoId: string,
  ): Promise<{ track: CaptionTrack; events: YoutubeTimedText[] }> {
    const fastPathResult = await this.tryFastFetch(videoId)
    let resolvedTrack = fastPathResult.track
    let events = fastPathResult.events

    if (!events) {
      const fallbackResult = await this.fetchWithFallback(videoId, fastPathResult.track)
      resolvedTrack = fallbackResult.track
      events = fallbackResult.events
    }

    if (!resolvedTrack) {
      throw new NoSubtitlesError()
    }

    const { languageCode, vssId } = resolvedTrack
    const getCaptions = () => getEventTexts(filterNoiseFromEvents(events))
    if (!(await this.wantedTracks.isFit(languageCode, getCaptions, vssId))) {
      return this.loadSelectedTrack(videoId)
    }
    return { track: resolvedTrack, events }
  }

  getSourceLanguage(): string {
    return this.sourceLanguage
  }

  getCaptionTexts(): string[] {
    return this.captionTexts ?? this.subtitles.map((fragment) => fragment.text)
  }

  isPreSegmented(): boolean {
    return this.preSegmented
  }

  cleanup(): void {
    this.subtitles = []
    this.sourceLanguage = ""
    this.cachedTrackHash = null
    this.preSegmented = false
    this.captionTexts = null
    this.lookupGeneration++
    this.captionsTurnedOn = null
  }

  /**
   * Turns the player's captions back off when loading turned them on: a player
   * with its captions off often has no track picked, or no token to fetch one
   * with, until they are on.
   */
  async restorePlayerCaptions(): Promise<void> {
    const turnedOn = this.captionsTurnedOn
    if (!turnedOn) return
    this.captionsTurnedOn = null
    await postMessageRequest(TURN_OFF_SUBTITLES_RESPONSE_TYPE, {
      type: TURN_OFF_SUBTITLES_REQUEST_TYPE,
      ...turnedOn,
    })
  }

  async hasAvailableSubtitles(): Promise<boolean> {
    const videoId = getYoutubeVideoId()
    if (!videoId) {
      return false
    }

    const response = await this.waitForPlayerData(videoId)
    // A player that never answered for this video says nothing about its captions.
    if (!response.success || !response.data) {
      throw playerDataError(response.error)
    }
    return response.data.captionTracks.length > 0
  }

  /**
   * Right after a navigation the player can still hold the previous video, or not be on the
   * page yet, so those answers get retried until it catches up. A player already on this video
   * whose response is still on the way gets a much longer wait. A request the page never
   * answered already waited out its own timeout and is not repeated, and the wait ends once the
   * page moves to another video or the fetcher is cleaned up.
   */
  private async waitForPlayerData(videoId: string) {
    const lookupGeneration = this.lookupGeneration
    let response = await this.requestPlayerData(videoId)
    for (let attempt = 1; ; attempt++) {
      const maxAttempts =
        response.error === PLAYER_RESPONSE_PENDING_ERROR
          ? MAX_PLAYER_RESPONSE_WAIT_ATTEMPTS
          : MAX_PLAYER_WAIT_ATTEMPTS
      if (
        response.success ||
        response.error === "TIMEOUT" ||
        attempt >= maxAttempts ||
        getYoutubeVideoId() !== videoId ||
        lookupGeneration !== this.lookupGeneration
      ) {
        return response
      }

      await sleep(PLAYER_WAIT_INTERVAL_MS)
      response = await this.requestPlayerData(videoId)
    }
  }

  async shouldUseSameTrack(held?: SubtitlesFragment[]): Promise<boolean> {
    if (this.subtitles.length === 0 || !this.cachedTrackHash) {
      return false
    }

    try {
      await this.wantedTracks.update()
      if (!(await this.isTrackUnchanged())) return false
      return !held || (held === this.subtitles && (await this.isParsedAsConfigured()))
    } catch {
      return false
    }
  }

  private async isTrackUnchanged(): Promise<boolean> {
    const currentHash = await this.computeTrackHash()
    return currentHash !== null && this.subtitles.length > 0 && this.cachedTrackHash === currentHash
  }

  private async isParsedAsConfigured(): Promise<boolean> {
    return this.parsedForAiSegmentation === (await this.isAiSegmentationOn())
  }

  private async isAiSegmentationOn(): Promise<boolean> {
    const config = await getLocalConfig()
    return config?.videoSubtitles?.aiSegmentation ?? false
  }

  private async computeTrackHash(): Promise<string | null> {
    const videoId = getYoutubeVideoId()
    if (!videoId) {
      return null
    }

    const response = await this.requestPlayerData(videoId)
    if (!response.success || !response.data) {
      return null
    }

    const track = this.selectTrack(response.data)
    return this.buildTrackHash(videoId, track)
  }

  private buildTrackHash(videoId: string, track: CaptionTrack | null): string | null {
    if (!track) {
      return null
    }

    return `${videoId}:${track.languageCode}:${track.kind ?? ""}:${track.vssId}`
  }

  private async tryFastFetch(videoId: string): Promise<{
    currentHash: string | null
    track: CaptionTrack | null
    events: YoutubeTimedText[] | null
  }> {
    const response = await this.requestPlayerData(videoId)
    if (!response.success || !response.data) {
      return {
        currentHash: null,
        track: null,
        events: null,
      }
    }

    const playerData = await this.ensureTrackSelection(videoId, response.data)
    const track = this.selectTrack(playerData)
    const currentHash = this.buildTrackHash(videoId, track)

    if (!track) {
      return {
        currentHash,
        track: null,
        events: null,
      }
    }

    try {
      const events = await this.fetchTrackEvents(track, playerData)
      return {
        currentHash,
        track,
        events,
      }
    } catch {
      return {
        currentHash,
        track,
        events: null,
      }
    }
  }

  private async fetchWithFallback(
    videoId: string,
    preferredTrack: CaptionTrack | null,
  ): Promise<{
    track: CaptionTrack
    events: YoutubeTimedText[]
  }> {
    // Wait for player state >= 1 before retrying with the slower POT/timedtext flow.
    await this.waitForPlayerState(videoId)

    const playerData = await this.getPlayerDataWithPot(videoId)
    const track = this.selectTrack(playerData) ?? preferredTrack

    if (!track) {
      throw new NoSubtitlesError()
    }

    const events = await this.fetchTrackEvents(track, playerData)
    return { track, events }
  }

  private async ensureTrackSelection(videoId: string, playerData: PlayerData): Promise<PlayerData> {
    if (
      playerData.captionTracks.length === 0 ||
      hasSelectedTrack(playerData) ||
      getDefaultTrack(playerData) ||
      this.pickWantedTrack(playerData)
    ) {
      return playerData
    }

    await this.ensureSubtitlesEnabled(videoId)

    let latest = playerData
    for (let i = 0; i < MAX_SELECTED_TRACK_WAIT_ATTEMPTS; i++) {
      const response = await this.requestPlayerData(videoId)
      if (response.success && response.data) {
        latest = response.data
        if (hasSelectedTrack(latest)) {
          return latest
        }
      }

      await sleep(SELECTED_TRACK_WAIT_INTERVAL_MS)
    }

    return latest
  }

  private async waitForPlayerState(videoId: string): Promise<void> {
    for (let i = 0; i < MAX_STATE_WAIT_ATTEMPTS; i++) {
      const response = await this.requestPlayerData(videoId)

      if (response.success && response.data && response.data.playerState >= 1) {
        return
      }

      await sleep(STATE_WAIT_INTERVAL_MS)
    }
  }

  private async getPlayerDataWithPot(videoId: string): Promise<PlayerData> {
    const response = await this.requestPlayerData(videoId)

    if (!response.success || !response.data) {
      throw playerDataError(response.error)
    }

    let playerData = response.data

    if (this.hasUsablePot(playerData)) {
      return playerData
    }

    if (playerData.captionTracks.length === 0) {
      return playerData
    }

    await this.ensureSubtitlesEnabled(videoId)

    for (let i = 0; i < MAX_POT_WAIT_ATTEMPTS; i++) {
      await sleep(POT_WAIT_INTERVAL_MS)
      const pollResponse = await this.requestPlayerData(videoId)
      if (pollResponse.success && pollResponse.data) {
        playerData = pollResponse.data
        if (this.hasUsablePot(playerData)) {
          return playerData
        }
      }
    }

    const timedtextUrl = await this.waitForTimedtextUrl(videoId)
    if (timedtextUrl) {
      playerData.cachedTimedtextUrl = timedtextUrl
    }

    return playerData
  }

  private async fetchTrackEvents(
    track: CaptionTrack,
    playerData: PlayerData,
  ): Promise<YoutubeTimedText[]> {
    const potToken = extractPotToken(track, playerData)
    const url = buildSubtitleUrl(track, playerData, potToken)
    return this.fetchWithRetry(url)
  }

  // During an ad the audio tracks carry the ad's tokens, which only count once they are ours.
  private hasUsablePot(playerData: PlayerData): boolean {
    const track = this.selectTrack(playerData)
    return track !== null && extractPotToken(track, playerData).pot !== null
  }

  private async waitForTimedtextUrl(videoId: string): Promise<string | null> {
    const resp = await postMessageRequest(WAIT_TIMEDTEXT_RESPONSE_TYPE, {
      type: WAIT_TIMEDTEXT_REQUEST_TYPE,
      videoId,
    })
    return resp?.url ?? null
  }

  private requestPlayerData(videoId: string) {
    return requestPlayerData(videoId)
  }

  private async ensureSubtitlesEnabled(videoId: string): Promise<void> {
    const response = await postMessageRequest(ENSURE_SUBTITLES_RESPONSE_TYPE, {
      type: ENSURE_SUBTITLES_REQUEST_TYPE,
      videoId,
    })
    // A page script from before an update does not say; then they stay on, as they always did.
    if (response?.turnedOn === true) {
      this.captionsTurnedOn ??= { videoId, stickyCaptions: response.stickyCaptions }
    }
  }

  private selectTrack(playerData: PlayerData): CaptionTrack | null {
    return this.pickWantedTrack(playerData) ?? this.selectSourceTrack(playerData)
  }

  private pickWantedTrack({ captionTracks, selectedTrackVssId }: PlayerData): CaptionTrack | null {
    const humanMade = captionTracks.filter((track) => track.kind !== "asr")
    return this.wantedTracks.pick(humanMade, {
      getLabel: (track) => track.languageCode,
      getId: (track) => track.vssId,
      isPicked: (track) => track.vssId === selectedTrackVssId,
    })
  }

  /**
   * Select the best subtitle track from available tracks.
   *
   * Priority order:
   * 1. User's currently selected track in YouTube player (if available)
   * 2. Human-created subtitles without name (original language, highest quality)
   * 3. Human-created subtitles with name (may be translated versions)
   * 4. Auto-generated ASR subtitles (lower quality but better than nothing)
   * 5. First available track as fallback
   */
  private selectSourceTrack(playerData: PlayerData): CaptionTrack | null {
    const { captionTracks: tracks, selectedTrackLanguageCode, selectedTrackVssId } = playerData

    if (tracks.length === 0) return null

    // Priority 1: User's selected track in YouTube player
    if (selectedTrackVssId) {
      const selectedTrack = tracks.find((t) => t.vssId === selectedTrackVssId)
      if (selectedTrack) return selectedTrack
    }

    if (selectedTrackLanguageCode) {
      const selectedTrack = tracks.find((t) => t.languageCode === selectedTrackLanguageCode)
      if (selectedTrack) return selectedTrack
    }

    const defaultTrack = getDefaultTrack(playerData)
    if (defaultTrack) return defaultTrack

    // Priority 2: Human subtitles without name - these are typically the original
    // language subtitles uploaded by the video creator
    const humanExact = tracks.find((t) => t.kind !== "asr" && !t.name)
    if (humanExact) return humanExact

    // Priority 3: Human subtitles with name - may be translated or have additional metadata
    const humanWithName = tracks.find((t) => t.kind !== "asr")
    if (humanWithName) return humanWithName

    // Priority 4: Auto-generated speech recognition subtitles
    const asr = tracks.find((t) => t.kind === "asr")
    if (asr) return asr

    return tracks[0] ?? null
  }

  private async fetchWithRetry(url: string): Promise<YoutubeTimedText[]> {
    let lastError: Error | null = null

    for (let i = 0; i < MAX_FETCH_RETRIES; i++) {
      try {
        const response = await fetch(url)

        if (!response.ok) {
          const status = response.status
          switch (status) {
            // Permanent errors - don't retry
            case 403:
              throw new TrackFileNotLoadedError(i18n.t("subtitles.errors.http403"))
            case 404:
              throw new TrackFileNotLoadedError(i18n.t("subtitles.errors.http404"))
            case 429:
              throw new TrackFileNotLoadedError(i18n.t("subtitles.errors.http429"))
            // Retryable errors - throw and let retry logic handle
            case 500:
              throw new Error(i18n.t("subtitles.errors.http500"))
            default:
              throw new Error(i18n.t("subtitles.errors.httpUnknown", [status]))
          }
        }

        // Without a valid POT YouTube answers 200 with an empty body, which is not JSON at all.
        // The parser's own message ("Unexpected end of JSON input") would land on the player.
        const data = await response.json().catch(() => null)
        const parsed = youtubeSubtitlesResponseSchema.safeParse(data)
        if (!parsed.success) {
          throw new Error(i18n.t("subtitles.errors.invalidResponse"))
        }

        return parsed.data.events
      } catch (e) {
        // Don't retry permanent errors (OverlaySubtitlesError)
        if (e instanceof OverlaySubtitlesError) {
          throw e
        }
        lastError = e instanceof Error ? e : new Error(String(e))
        if (i < MAX_FETCH_RETRIES - 1) {
          await sleep(FETCH_RETRY_DELAY_MS)
        }
      }
    }

    throw new OverlaySubtitlesError(
      lastError?.message ?? i18n.t("subtitles.errors.fetchSubTimeout"),
      isFetchNetworkError(lastError) ? "SUBTITLES_NETWORK" : "SUBTITLES_TRACK_LOAD_FAILED",
    )
  }

  private async processRawEvents(events: YoutubeTimedText[]): Promise<SubtitlesFragment[]> {
    const enableAISegmentation = await this.isAiSegmentationOn()

    this.parsedForAiSegmentation = enableAISegmentation
    this.preSegmented = false
    const filteredEvents = filterNoiseFromEvents(events)
    const format = detectFormat(filteredEvents)
    // The other formats draw one line over many events.
    this.captionTexts =
      format === "standard" || format === "scrolling-asr" ? getEventTexts(filteredEvents) : null

    if (format === "karaoke") {
      return parseKaraokeSubtitles(filteredEvents)
    }

    if (format === "karaoke-stylized") {
      return parseStylizedKaraokeSubtitles(filteredEvents)
    }

    if (format === "animated") {
      this.preSegmented = true
      return parseAnimatedSubtitles(filteredEvents)
    }

    if (enableAISegmentation) {
      return parseStandardSubtitles(filteredEvents)
    }

    const fragments =
      format === "scrolling-asr"
        ? parseScrollingAsrSubtitles(filteredEvents, this.sourceLanguage)
        : parseStandardSubtitles(filteredEvents)

    return fragments
  }
}
