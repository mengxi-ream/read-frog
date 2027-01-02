import type { PlayerDataResponse } from "./utils"
import {
  CAPTION_TRACK_PICKED_TYPE,
  ENSURE_SUBTITLES_REQUEST_TYPE,
  ENSURE_SUBTITLES_RESPONSE_TYPE,
  PLAYER_DATA_REQUEST_TYPE,
  PLAYER_DATA_RESPONSE_TYPE,
  PLAYER_RESPONSE_PENDING_ERROR,
  TIMEDTEXT_WAIT_TIMEOUT_MS,
  TURN_OFF_SUBTITLES_REQUEST_TYPE,
  TURN_OFF_SUBTITLES_RESPONSE_TYPE,
  WAIT_TIMEDTEXT_REQUEST_TYPE,
  WAIT_TIMEDTEXT_RESPONSE_TYPE,
} from "@/utils/constants/subtitles"
import {
  getCachedTimedtextUrl,
  setupTimedtextObserver,
  waitForTimedtextUrl,
} from "./timedtext-observer"
import {
  errorResponse,
  normalizeTracks,
  parseAudioTracks,
  resolveDefaultCaptionTrackIndex,
} from "./utils"

interface PlayerDataRequest {
  type: typeof PLAYER_DATA_REQUEST_TYPE
  requestId: string
  expectedVideoId: string
}

interface YouTubePlayer extends HTMLElement {
  getPlayerResponse?: () => any
  getVideoData?: () => any
  getAudioTrack?: () => any
  getPlayerState?: () => number
  getWebPlayerContextConfig?: () => any
  getOption?: (module: string, option: string) => any
  toggleSubtitles?: () => void
  loadModule?: (module: string) => void
}

declare global {
  interface Window {
    ytcfg?: {
      get?: (key: string) => string | undefined
    }
  }
}

interface SelectedTrackSnapshot {
  languageCode: string | null
  vssId: string | null
}

const SHORTS_PLAYER_SELECTOR = "#reel-overlay-container .html5-video-player"

function getPlayerVideoId(player: YouTubePlayer): string | null {
  try {
    return player.getPlayerResponse?.()?.videoDetails?.videoId ?? null
  } catch {
    return null
  }
}

// The video the player is on, which can be ahead of the response it has received for it.
function getLoadedVideoId(player: YouTubePlayer): string | null {
  try {
    return player.getVideoData?.()?.video_id ?? null
  } catch {
    return null
  }
}

/**
 * Hovering a home or search thumbnail leaves `#inline-preview-player` on the page for good,
 * paused on another video, so while the watch player is still unstarted the first playing or
 * paused player is the preview. A caller that knows its video gets the player holding it.
 */
function findYoutubePlayer(expectedVideoId?: string): YouTubePlayer | null {
  if (expectedVideoId) {
    const candidates = [
      document.querySelector<YouTubePlayer>(SHORTS_PLAYER_SELECTOR),
      document.querySelector<YouTubePlayer>("#movie_player"),
      ...document.querySelectorAll<YouTubePlayer>(".html5-video-player"),
    ]
    // A content blocker can make a cold load re-request the player response, leaving the watch
    // player on our video for seconds before its response says so; that player still counts.
    const matched =
      candidates.find(
        (player) => player !== null && getPlayerVideoId(player) === expectedVideoId,
      ) ??
      candidates.find((player) => player !== null && getLoadedVideoId(player) === expectedVideoId)
    if (matched) return matched
  }

  const shortsActive = document.querySelector<YouTubePlayer>(SHORTS_PLAYER_SELECTOR)
  if (shortsActive) return shortsActive

  return (
    document.querySelector(".html5-video-player.playing-mode, .html5-video-player.paused-mode") ??
    document.querySelector(".html5-video-player")
  )
}

export function injectPlayerApi(): void {
  if ((window as any).__READ_FROG_INTERCEPTOR_INJECTED__) {
    return
  }
  ;(window as any).__READ_FROG_INTERCEPTOR_INJECTED__ = true

  setupTimedtextObserver()
  window.addEventListener("message", handleMessage)
}

function handleMessage(event: MessageEvent): void {
  if (event.origin !== window.location.origin) return

  if (event.data?.type === PLAYER_DATA_REQUEST_TYPE) {
    const request = event.data as PlayerDataRequest
    const response = getPlayerData(request)
    window.postMessage(response, window.location.origin)
  }

  if (event.data?.type === WAIT_TIMEDTEXT_REQUEST_TYPE) {
    const { requestId, videoId } = event.data
    void waitForTimedtextUrl(videoId, TIMEDTEXT_WAIT_TIMEOUT_MS).then((url) => {
      window.postMessage(
        {
          type: WAIT_TIMEDTEXT_RESPONSE_TYPE,
          requestId,
          url,
        },
        window.location.origin,
      )
    })
  }

  if (event.data?.type === ENSURE_SUBTITLES_REQUEST_TYPE) {
    const { requestId, videoId } = event.data
    const stickyCaptions = readStickyCaptions()
    const turnedOn = ensureSubtitlesEnabled(videoId)
    window.postMessage(
      {
        type: ENSURE_SUBTITLES_RESPONSE_TYPE,
        requestId,
        turnedOn,
        // What the player remembered of the reader's choice before, for a caller that turns them off again.
        ...(turnedOn && { stickyCaptions }),
      },
      window.location.origin,
    )
  }

  if (event.data?.type === TURN_OFF_SUBTITLES_REQUEST_TYPE) {
    const { requestId, videoId, stickyCaptions } = event.data
    turnOffSubtitles(videoId, stickyCaptions)
    window.postMessage(
      { type: TURN_OFF_SUBTITLES_RESPONSE_TYPE, requestId },
      window.location.origin,
    )
  }
}

/**
 * Where the player keeps whether the reader last turned captions on or off,
 * for the next video. Unset, YouTube decides by the video, as for one in
 * another language than the reader's.
 */
const STICKY_CAPTIONS_KEY = "yt-player-sticky-caption"

function readStickyCaptions(): string | null {
  try {
    return localStorage.getItem(STICKY_CAPTIONS_KEY)
  } catch {
    return null
  }
}

function writeStickyCaptions(value: string | null): void {
  try {
    if (value === null) localStorage.removeItem(STICKY_CAPTIONS_KEY)
    else localStorage.setItem(STICKY_CAPTIONS_KEY, value)
  } catch {}
}

function getPlayerData(request: PlayerDataRequest): PlayerDataResponse {
  const { requestId, expectedVideoId } = request

  try {
    const player = findYoutubePlayer(expectedVideoId)

    if (!player) return errorResponse(requestId, "PLAYER_NOT_FOUND")
    reportPickedTracks(player)

    const playerResponse = player.getPlayerResponse?.()
    const videoId = playerResponse?.videoDetails?.videoId
    const tracklistRenderer = playerResponse?.captions?.playerCaptionsTracklistRenderer
    const tracks = tracklistRenderer?.captionTracks ?? []
    const captionTracks = normalizeTracks(tracks)
    const selectedTrack = getSelectedTrackSnapshot(player, captionTracks)

    if (!videoId || videoId !== expectedVideoId) {
      // On our video already, with its data still on the way, is worth a longer wait.
      const pending = getLoadedVideoId(player) === expectedVideoId
      return errorResponse(requestId, pending ? PLAYER_RESPONSE_PENDING_ERROR : "VIDEO_ID_MISMATCH")
    }

    return {
      type: PLAYER_DATA_RESPONSE_TYPE,
      requestId,
      success: true,
      data: {
        videoId,
        captionTracks,
        audioCaptionTracks: parseAudioTracks(player.getAudioTrack?.()?.captionTracks),
        device: window.ytcfg?.get?.("DEVICE") ?? null,
        cver: player.getWebPlayerContextConfig?.()?.innertubeContextClientVersion ?? null,
        playerState: player.getPlayerState?.() ?? -1,
        selectedTrackLanguageCode: selectedTrack.languageCode,
        selectedTrackVssId: selectedTrack.vssId,
        defaultCaptionTrackIndex: resolveDefaultCaptionTrackIndex(
          tracklistRenderer,
          captionTracks.length,
        ),
        cachedTimedtextUrl: getCachedTimedtextUrl(videoId),
        isLiveContent: !!playerResponse?.videoDetails?.isLiveContent,
        isPrivate: !!playerResponse?.videoDetails?.isPrivate,
      },
    }
  } catch (e) {
    return errorResponse(requestId, String(e))
  }
}

const reportingPlayers = new WeakSet<YouTubePlayer>()

/** Tells the content script each time the player picks a caption track, from its first request on. */
function reportPickedTracks(player: YouTubePlayer): void {
  if (reportingPlayers.has(player)) return
  reportingPlayers.add(player)
  player.addEventListener("captionschanged", () => {
    // It also comes as the captions go off, with no track.
    if (!player.getOption?.("captions", "track")?.languageCode) return
    window.postMessage({ type: CAPTION_TRACK_PICKED_TYPE }, window.location.origin)
  })
}

/** Presses or releases the player's CC button, the way the player itself would. */
function toggleSubtitles(player: YouTubePlayer | null, button: Element): void {
  if (player?.toggleSubtitles) {
    player.toggleSubtitles()
  } else if (button instanceof HTMLElement) {
    button.click()
  }
}

function findSubtitlesButton(player: YouTubePlayer | null): Element | null {
  // Every player carries its own CC button, and the preview's may be pressed when ours is not.
  return (
    player?.querySelector(".ytp-subtitles-button") ??
    document.querySelector(".ytp-subtitles-button")
  )
}

/** Turns on the player's captions; true when they were off and this turned them on. */
function ensureSubtitlesEnabled(videoId?: string): boolean {
  const player = findYoutubePlayer(videoId)
  const button = findSubtitlesButton(player)
  if (!button) {
    // The phone player. With the reader's captions off it leaves out the module that brings the
    // token; loading that shows nothing and keeps their choice.
    player?.loadModule?.("captions")
    return false
  }

  if (button.getAttribute("aria-pressed") === "true") return false

  toggleSubtitles(player, button)
  return true
}

/**
 * Turns off the player's captions, for a caller that turned them on only to be
 * given them, and puts back what the player remembered before: the reader
 * chose nothing.
 */
function turnOffSubtitles(videoId: string | undefined, stickyCaptions: unknown): void {
  const player = findYoutubePlayer(videoId)
  const button = findSubtitlesButton(player)
  if (button?.getAttribute("aria-pressed") !== "true") return

  toggleSubtitles(player, button)
  if (typeof stickyCaptions === "string" || stickyCaptions === null) {
    writeStickyCaptions(stickyCaptions)
  }
}

function getSelectedTrackSnapshot(
  player: YouTubePlayer,
  captionTracks: Array<{ languageCode: string; kind?: string; vssId: string }>,
): SelectedTrackSnapshot {
  const selectedTrack = player.getOption?.("captions", "track")
  const languageCode = selectedTrack?.languageCode ?? null
  const matchedTrack = matchSelectedTrack(captionTracks, selectedTrack)
  const vssId = getSelectedTrackVssId(selectedTrack) ?? matchedTrack?.vssId ?? null

  return {
    languageCode,
    vssId,
  }
}

function getSelectedTrackVssId(selectedTrack: any): string | null {
  const directVssId = selectedTrack?.vssId ?? selectedTrack?.vss_id
  if (typeof directVssId === "string" && directVssId.length > 0) return directVssId

  const baseUrl = selectedTrack?.baseUrl
  if (typeof baseUrl !== "string" || baseUrl.length === 0) return null

  try {
    return (
      new URL(baseUrl, window.location.origin).searchParams.get("vssId") ??
      new URL(baseUrl, window.location.origin).searchParams.get("vss_id")
    )
  } catch {
    return null
  }
}

function matchSelectedTrack(
  captionTracks: Array<{ languageCode: string; kind?: string; vssId: string }>,
  selectedTrack: any,
) {
  const selectedVssId = getSelectedTrackVssId(selectedTrack)
  if (selectedVssId) {
    return captionTracks.find((track) => track.vssId === selectedVssId)
  }

  const selectedLanguageCode = selectedTrack?.languageCode
  const selectedKind = selectedTrack?.kind ?? selectedTrack?.trackKind ?? null

  if (typeof selectedLanguageCode !== "string" || selectedLanguageCode.length === 0)
    return undefined

  if (typeof selectedKind === "string" && selectedKind.length > 0) {
    const exactKindMatch = captionTracks.find(
      (track) =>
        track.languageCode === selectedLanguageCode && (track.kind ?? null) === selectedKind,
    )
    if (exactKindMatch) return exactKindMatch
  }

  const sameLanguageTracks = captionTracks.filter(
    (track) => track.languageCode === selectedLanguageCode,
  )
  if (sameLanguageTracks.length === 1) return sameLanguageTracks[0]

  return undefined
}
