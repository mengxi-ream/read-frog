import type {
  NetflixSubtitlesAction,
  NetflixSubtitlesResponse,
} from "@/utils/subtitles/fetchers/netflix"
import {
  NETFLIX_LOAD_TIMEOUT_MS,
  NETFLIX_SUBTITLES_REQUEST_TYPE,
  NETFLIX_SUBTITLES_RESPONSE_TYPE,
  NETFLIX_PAGE_POLL_INTERVAL_MS,
  NETFLIX_PAGE_WAIT_TIMEOUT_MS,
} from "@/utils/constants/subtitles"
import { pollUntil } from "@/utils/poll"
import { findCapturedTtml } from "./ttml-capture"

interface TimedTextTrack {
  trackId: string
  bcp47: string | null
  isNoneTrack: boolean
  isForcedNarrative: boolean
  isImageBased?: boolean
}

interface NetflixPlayer {
  getMovieId: () => number
  getAudioTrack: () => { bcp47?: string } | null
  getTimedTextTrack: () => TimedTextTrack | null
  getTimedTextTrackList: () => TimedTextTrack[]
  setTimedTextTrack: (track: TimedTextTrack) => void
}

let replacedTrack: { movieId: number; track: TimedTextTrack; pickedTrackId: string } | null = null

// Each wait gets whatever time is left before the request's deadline.
function untilDeadline(deadline: number) {
  return { timeoutMs: deadline - Date.now(), intervalMs: NETFLIX_PAGE_POLL_INTERVAL_MS }
}

function emptyResponse(requestId: string): NetflixSubtitlesResponse {
  return {
    type: NETFLIX_SUBTITLES_RESPONSE_TYPE,
    requestId,
    movieId: null,
    trackId: null,
    tracks: [],
    translatable: false,
    ttml: null,
  }
}

function getReadyPlayer(): NetflixPlayer | null {
  try {
    const videoPlayer = (window as any).netflix.appContext.state.playerApp.getAPI().videoPlayer
    const sessionIds: string[] = videoPlayer.getAllPlayerSessionIds()
    const sessionId = sessionIds.find((id) => id.startsWith("watch")) ?? sessionIds[0]
    const player: NetflixPlayer | undefined = sessionId
      ? videoPlayer.getVideoPlayerBySessionId(sessionId)
      : undefined
    return player?.getTimedTextTrackList().length ? player : null
  } catch {
    return null
  }
}

function isTranslatable(track: TimedTextTrack | null): track is TimedTextTrack {
  return !!track && !track.isNoneTrack && !track.isForcedNarrative && !track.isImageBased
}

function primaryLanguage(language: string | null | undefined): string {
  return language?.split("-")[0]?.toLowerCase() ?? ""
}

/** The viewer's own track, which the one Read Frog put in its place stands for. */
function getViewersTrack(player: NetflixPlayer): TimedTextTrack | null {
  const current = player.getTimedTextTrack()
  const isReplacement =
    replacedTrack?.movieId === player.getMovieId() &&
    replacedTrack.pickedTrackId === current?.trackId
  return isReplacement ? replacedTrack!.track : current
}

function pickByAudio(player: NetflixPlayer, tracks: TimedTextTrack[]): TimedTextTrack | undefined {
  const audioLanguage = primaryLanguage(player.getAudioTrack()?.bcp47)
  return (
    tracks.find((track) => primaryLanguage(track.bcp47) === audioLanguage) ??
    tracks.find((track) => primaryLanguage(track.bcp47) === "en") ??
    tracks[0]
  )
}

/** Puts the player on the wanted track, or else on one to translate. */
function ensureTranslatableTrack(
  player: NetflixPlayer,
  wantedTrackId: string | null,
): TimedTextTrack | null {
  const tracks = player.getTimedTextTrackList().filter(isTranslatable)
  const viewers = getViewersTrack(player)
  const next =
    tracks.find((track) => track.trackId === wantedTrackId) ??
    (isTranslatable(viewers) ? viewers : pickByAudio(player, tracks))
  if (!next) return null

  const isReplacing = viewers && viewers.trackId !== next.trackId
  replacedTrack = isReplacing
    ? { movieId: player.getMovieId(), track: viewers, pickedTrackId: next.trackId }
    : null
  if (player.getTimedTextTrack()?.trackId !== next.trackId) player.setTimedTextTrack(next)
  return next
}

async function handleRequest(
  requestId: string,
  action: NetflixSubtitlesAction,
  wantedTrackId: string | null,
): Promise<NetflixSubtitlesResponse> {
  const response = emptyResponse(requestId)
  // A load shares one deadline between the player and its subtitle file, so the content
  // script knows the longest it can take.
  const deadline =
    Date.now() + (action === "load" ? NETFLIX_LOAD_TIMEOUT_MS : NETFLIX_PAGE_WAIT_TIMEOUT_MS)
  const player = await pollUntil(getReadyPlayer, untilDeadline(deadline))
  if (!player) return response

  const movieId = player.getMovieId()
  if (action === "restore") {
    const previous = replacedTrack
    replacedTrack = null
    if (
      previous?.movieId === movieId &&
      player.getTimedTextTrack()?.trackId === previous.pickedTrackId
    ) {
      player.setTimedTextTrack(previous.track)
    }
  }

  const track =
    action === "load" ? ensureTranslatableTrack(player, wantedTrackId) : player.getTimedTextTrack()
  response.movieId = movieId
  response.tracks = player
    .getTimedTextTrackList()
    .filter(isTranslatable)
    .map(({ trackId, bcp47 }) => ({ trackId, language: bcp47 ?? "" }))
  response.trackId = track?.trackId ?? null
  response.translatable = isTranslatable(track)
  if (action === "load" && track && response.translatable) {
    response.ttml = await pollUntil(
      () => findCapturedTtml(movieId, track.trackId),
      untilDeadline(deadline),
    )
  }
  return response
}

export function listenForSubtitlesRequests(): void {
  window.addEventListener("message", (event: MessageEvent) => {
    if (
      event.origin !== window.location.origin ||
      event.data?.type !== NETFLIX_SUBTITLES_REQUEST_TYPE
    ) {
      return
    }
    const { requestId, action, wantedTrackId = null } = event.data
    // Answer even when reading the player throws, so the content script is not left waiting.
    void handleRequest(requestId, action, wantedTrackId)
      .catch(() => emptyResponse(requestId))
      .then((response) => window.postMessage(response, window.location.origin))
  })
}
