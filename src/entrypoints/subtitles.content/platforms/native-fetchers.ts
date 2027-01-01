import type { PlatformConfig } from "."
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
import { getBilibiliConfig } from "./bilibili/config"
import { getCourseraConfig } from "./coursera/config"
import { getEdxConfig } from "./edx/config"
import { markActiveEdxVideo } from "./edx/dom"
import { getNetflixConfig } from "./netflix/config"
import { getPrimeVideoConfig } from "./primevideo/config"
import { getUdemyConfig } from "./udemy/config"
import { getXcomConfig } from "./xcom/config"
import {
  getCurrentXcomSubtitlesVideo,
  getCurrentXcomVideoId,
  getCurrentXcomVideoUrl,
} from "./xcom/dom"
import { getYoutubeConfig, isYoutubeAdPlaying } from "./youtube/config"
import { resolveYoutubeMode } from "./youtube/mode"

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
  /** The platform as the subtitles feature sets it up. Only YouTube's can be null: on a page with no player layout. */
  getConfig: () => PlatformConfig | null
  /**
   * The player's `<video>`, which the subtitles feature times its subtitles
   * by: its `currentTime` is on the clock the captions' times are, except
   * while an ad plays through it (see `isAdPlaying`). Null while the page has
   * none.
   */
  getVideo: () => HTMLVideoElement | null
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

/** The `<video>` a platform's config names, which the subtitles feature attaches to. */
function videoOf(config: PlatformConfig): HTMLVideoElement | null {
  return document.querySelector<HTMLVideoElement>(config.selectors.video)
}

// Each layout has a player of its own, and YouTube keeps the one it left in the page.
function getShownYoutubeConfig(): PlatformConfig | null {
  const mode = resolveYoutubeMode()
  return mode ? getYoutubeConfig({ mode }) : null
}

export const NATIVE_SUBTITLES_SOURCES: Record<SubtitlesPlatform, NativeSubtitlesSource> = {
  youtube: {
    getVideoId: getYoutubeVideoId,
    getConfig: getShownYoutubeConfig,
    getVideo: () => {
      const config = getShownYoutubeConfig()
      return config && videoOf(config)
    },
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
    getConfig: getXcomConfig,
    getVideoPageUrl: getCurrentXcomVideoUrl,
    // The config's selector names a player the subtitles feature marked, and it may not run here.
    getVideo: getCurrentXcomSubtitlesVideo,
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
    getConfig: getNetflixConfig,
    getVideo: () => videoOf(getNetflixConfig()),
    createFetcher: () => new NetflixSubtitlesFetcher(),
  },
  bilibili: {
    getVideoId: getBilibiliPartId,
    getConfig: getBilibiliConfig,
    getVideo: () => videoOf(getBilibiliConfig()),
    createFetcher: () => new TrackSubtitlesFetcher(bilibiliTrackSource),
  },
  udemy: {
    getVideoId: getUdemyLectureId,
    getConfig: getUdemyConfig,
    getVideo: () => videoOf(getUdemyConfig()),
    createFetcher: () => new TrackSubtitlesFetcher(udemyTrackSource),
  },
  edx: {
    selectPlayer: markActiveEdxVideo,
    getVideoId: getEdxVideoId,
    getConfig: getEdxConfig,
    getVideo: () => videoOf(getEdxConfig()),
    createFetcher: () => new TrackSubtitlesFetcher(edxTrackSource),
  },
  primevideo: {
    getVideoId: getPrimeVideoTitleId,
    getConfig: getPrimeVideoConfig,
    getVideo: () => videoOf(getPrimeVideoConfig()),
    createFetcher: () => new TrackSubtitlesFetcher(primeVideoTrackSource),
  },
  coursera: {
    selectPlayer: markActiveCourseraPlayer,
    getVideoId: getCourseraVideoItemId,
    getConfig: getCourseraConfig,
    getVideo: () => videoOf(getCourseraConfig()),
    createFetcher: () => new CourseraSubtitlesFetcher(),
  },
}
