// @vitest-environment jsdom
// @vitest-environment-options { "url": "https://www.youtube.com/" }
import type { PlatformConfig } from ".."
import type { SubtitlesPlatform } from "@/types/config/subtitles"
import { describe, expect, it, vi } from "vitest"
import { subtitlesPlatformSchema } from "@/types/config/subtitles"
import { CourseraSubtitlesFetcher } from "@/utils/subtitles/fetchers/coursera"
import { NetflixSubtitlesFetcher } from "@/utils/subtitles/fetchers/netflix"
import { TextTrackFetcher } from "@/utils/subtitles/fetchers/text-track"
import { TrackSubtitlesFetcher } from "@/utils/subtitles/fetchers/track"
import { YoutubeSubtitlesFetcher } from "@/utils/subtitles/fetchers/youtube"
import { getBilibiliConfig } from "../bilibili/config"
import { getCourseraConfig } from "../coursera/config"
import { getEdxConfig } from "../edx/config"
import { NATIVE_SUBTITLES_SOURCES } from "../native-fetchers"
import { getNetflixConfig } from "../netflix/config"
import { getPrimeVideoConfig } from "../primevideo/config"
import { getUdemyConfig } from "../udemy/config"
import { getXcomConfig } from "../xcom/config"
import { getCurrentXcomSubtitlesVideo } from "../xcom/dom"
import { getYoutubeConfig } from "../youtube/config"

const CONFIGS: Record<SubtitlesPlatform, () => PlatformConfig> = {
  youtube: getYoutubeConfig,
  xcom: getXcomConfig,
  netflix: getNetflixConfig,
  bilibili: getBilibiliConfig,
  udemy: getUdemyConfig,
  edx: getEdxConfig,
  primevideo: getPrimeVideoConfig,
  coursera: getCourseraConfig,
}

const FETCHERS: Record<SubtitlesPlatform, new (...args: never[]) => unknown> = {
  youtube: YoutubeSubtitlesFetcher,
  xcom: TextTrackFetcher,
  netflix: NetflixSubtitlesFetcher,
  bilibili: TrackSubtitlesFetcher,
  udemy: TrackSubtitlesFetcher,
  edx: TrackSubtitlesFetcher,
  primevideo: TrackSubtitlesFetcher,
  coursera: CourseraSubtitlesFetcher,
}

// Chat's transcript reader goes by these and the subtitles feature by the platform's config:
// the two have to name the same video.
describe("NATIVE_SUBTITLES_SOURCES", () => {
  it.each(subtitlesPlatformSchema.options)(
    "finds %s's video as the platform's config does",
    (platform) => {
      const source = NATIVE_SUBTITLES_SOURCES[platform]
      const config = CONFIGS[platform]()
      expect(source.getVideoId).toBe(config.getVideoId)
      expect(source.getVideoPageUrl).toBe(config.getVideoPageUrl)
      expect(source.createFetcher()).toBeInstanceOf(FETCHERS[platform])
    },
  )

  it.each(subtitlesPlatformSchema.options)(
    "knows which AI subtitles %s's video has as the subtitles feature does",
    (platform) => {
      window.history.replaceState(null, "", "/watch?v=frog")
      const ai = NATIVE_SUBTITLES_SOURCES[platform].getConfig()?.createAiSubtitlesContext
      expect(ai).toBe(CONFIGS[platform]().createAiSubtitlesContext)
      expect(ai !== undefined).toBe(["youtube", "xcom", "bilibili"].includes(platform))
    },
  )

  it.each(subtitlesPlatformSchema.options.filter((platform) => platform !== "xcom"))(
    "finds %s's player video by the selector the subtitles feature times its subtitles by",
    (platform) => {
      window.history.replaceState(null, "", "/watch?v=frog")
      const video = document.createElement("video")
      const selector = CONFIGS[platform]().selectors.video
      const querySelector = vi
        .spyOn(document, "querySelector")
        .mockImplementation((asked: string) => (asked === selector ? video : null))
      expect(NATIVE_SUBTITLES_SOURCES[platform].getVideo()).toBe(video)
      querySelector.mockRestore()
    },
  )

  it("finds X's player video as its fetcher does, with no player the subtitles feature marked", () => {
    expect(NATIVE_SUBTITLES_SOURCES.xcom.getVideo).toBe(getCurrentXcomSubtitlesVideo)
  })

  it("finds the video of the YouTube layout on screen, not of the one YouTube keeps from before", () => {
    document.body.innerHTML = `
      <div id="movie_player" class="html5-video-player"><video class="html5-main-video" id="watch"></video></div>
      <div id="reel-overlay-container"><div class="html5-video-player"><video class="html5-main-video" id="short"></video></div></div>`
    const { getVideo } = NATIVE_SUBTITLES_SOURCES.youtube
    window.history.replaceState(null, "", "/shorts/frog")
    expect(getVideo()?.id).toBe("short")
    window.history.replaceState(null, "", "/watch?v=frog")
    expect(getVideo()?.id).toBe("watch")
    window.history.replaceState(null, "", "/embed/frog")
    expect(getVideo()?.id).toBe("watch")
    window.history.replaceState(null, "", "/feed/subscriptions")
    expect(getVideo()).toBeNull()
  })

  it("takes a YouTube player showing an ad as the config does", () => {
    document.body.innerHTML = '<div id="movie_player" class="html5-video-player"></div>'
    const { isAdPlaying } = NATIVE_SUBTITLES_SOURCES.youtube
    expect(isAdPlaying?.()).toBe(false)
    const player = document.querySelector<HTMLElement>("#movie_player")!
    for (const ad of ["ad-showing", "ad-interrupting"]) {
      player.className = `html5-video-player ${ad}`
      expect(isAdPlaying?.()).toBe(getYoutubeConfig().isAdPlaying!(player))
      expect(isAdPlaying?.()).toBe(true)
    }
  })

  it("takes only an embedded YouTube player not yet started as one whose video is not loaded", () => {
    const { isUnstarted } = NATIVE_SUBTITLES_SOURCES.youtube
    const at = (path: string, className: string) => {
      window.history.replaceState(null, "", path)
      document.body.innerHTML = `<div class="${className}"></div>`
      return isUnstarted?.()
    }
    expect(at("/embed/frog", "html5-video-player unstarted-mode")).toBe(true)
    expect(at("/embed/frog", "html5-video-player playing-mode")).toBe(false)
    // A watch page has its video's captions before it plays.
    expect(at("/watch?v=frog", "html5-video-player unstarted-mode")).toBe(false)
  })
})
