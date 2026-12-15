import type { SubtitlesPlatform } from "@/types/config/subtitles"
import type { SubtitlesFetcher } from "@/utils/subtitles/fetchers/types"
import {
  XCOM_AUTO_GENERATED_TRACK_MARK,
  XCOM_RENDER_TRACK_LABEL,
} from "@/utils/constants/subtitles"
import { bilibiliTrackSource } from "@/utils/subtitles/fetchers/bilibili"
import { CourseraSubtitlesFetcher } from "@/utils/subtitles/fetchers/coursera"
import { edxTrackSource } from "@/utils/subtitles/fetchers/edx"
import { NetflixSubtitlesFetcher } from "@/utils/subtitles/fetchers/netflix"
import { primeVideoTrackSource } from "@/utils/subtitles/fetchers/primevideo"
import { TextTrackFetcher } from "@/utils/subtitles/fetchers/text-track"
import { TrackSubtitlesFetcher } from "@/utils/subtitles/fetchers/track"
import { udemyTrackSource } from "@/utils/subtitles/fetchers/udemy"
import { YoutubeSubtitlesFetcher } from "@/utils/subtitles/fetchers/youtube"
import {
  getBilibiliPartId,
  getCourseraVideoItemId,
  getEdxVideoId,
  getNetflixMovieId,
  getPrimeVideoTitleId,
  getUdemyLectureId,
  getYoutubeVideoId,
  markActiveCourseraPlayer,
} from "@/utils/subtitles/video-id"
import { markActiveEdxVideo } from "./edx/dom"
import {
  getCurrentXcomSubtitlesVideo,
  getCurrentXcomVideoId,
  getCurrentXcomVideoUrl,
} from "./xcom/dom"
import { isYoutubeAdPlaying } from "./youtube/config"

/**
 * Where a platform's own subtitles come from: the player's video and the
 * fetcher that loads its captions. The subtitles feature builds its "native"
 * fetcher from here, and so does Chat's transcript reader, so the two find the
 * video and pick its track by the same rules. What the feature's running
 * fetcher remembers is not shared: the track picked in Bilibili's menu, or the
 * one an X player showed before it was hidden. A read, in a script of its own,
 * takes what the fetcher's rules pick with nothing remembered there.
 */
export interface NativeSubtitlesSource {
  /** Marks, on a page with several players, the one the platform's lookups go by. */
  selectPlayer?: () => void
  /** The video the player is on, or null where the page has none. */
  getVideoId: () => string | null
  /** A link to that video, where the page's address does not name it. */
  getVideoPageUrl?: () => string | null
  /** Whether the player shows an ad in place of the video, whose captions are then not to be had. */
  isAdPlaying?: () => boolean
  /** Whether the player has yet to load its video, which it does only once it is started. */
  isUnstarted?: () => boolean
  createFetcher: () => SubtitlesFetcher
}

// In-band captions, as a broadcast replay's, arrive just ahead of playback: one read would keep
// only their first seconds. Uploaded and auto-generated tracks are "subtitles".
export function isXcomSourceTrack(track: Pick<TextTrack, "kind" | "label">): boolean {
  return track.kind !== "captions" && track.label !== XCOM_RENDER_TRACK_LABEL
}

export const NATIVE_SUBTITLES_SOURCES: Record<SubtitlesPlatform, NativeSubtitlesSource> = {
  youtube: {
    getVideoId: getYoutubeVideoId,
    isAdPlaying: () =>
      [...document.querySelectorAll<HTMLElement>(".html5-video-player")].some(isYoutubeAdPlaying),
    // An embedded player loads the video, captions and all, at its first play. A watch page has
    // them from the start, however it plays.
    isUnstarted: () =>
      window.location.pathname.startsWith("/embed/") &&
      document.querySelector(".html5-video-player")?.classList.contains("unstarted-mode") === true,
    createFetcher: () => new YoutubeSubtitlesFetcher(),
  },
  xcom: {
    getVideoId: getCurrentXcomVideoId,
    getVideoPageUrl: getCurrentXcomVideoUrl,
    createFetcher: () =>
      new TextTrackFetcher({
        resolveVideo: getCurrentXcomSubtitlesVideo,
        getVideoId: getCurrentXcomVideoId,
        isSourceTrack: isXcomSourceTrack,
        isBroadcastTimed: (track) => !track.label.includes(XCOM_AUTO_GENERATED_TRACK_MARK),
      }),
  },
  netflix: {
    getVideoId: getNetflixMovieId,
    createFetcher: () => new NetflixSubtitlesFetcher(),
  },
  bilibili: {
    getVideoId: getBilibiliPartId,
    createFetcher: () => new TrackSubtitlesFetcher(bilibiliTrackSource),
  },
  udemy: {
    getVideoId: getUdemyLectureId,
    createFetcher: () => new TrackSubtitlesFetcher(udemyTrackSource),
  },
  edx: {
    selectPlayer: markActiveEdxVideo,
    getVideoId: getEdxVideoId,
    createFetcher: () => new TrackSubtitlesFetcher(edxTrackSource),
  },
  primevideo: {
    getVideoId: getPrimeVideoTitleId,
    createFetcher: () => new TrackSubtitlesFetcher(primeVideoTrackSource),
  },
  coursera: {
    selectPlayer: markActiveCourseraPlayer,
    getVideoId: getCourseraVideoItemId,
    createFetcher: () => new CourseraSubtitlesFetcher(),
  },
}
