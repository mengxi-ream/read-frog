import type { PlatformConfig } from "@/entrypoints/subtitles.content/platforms"
import {
  DEFAULT_CONTROLS_HEIGHT,
  YOUTUBE_NATIVE_SUBTITLES_CLASS,
  YOUTUBE_NAVIGATE_FINISH_EVENT,
  YOUTUBE_NAVIGATE_START_EVENT,
  YOUTUBE_PHONE_NAVIGATE_FINISH_EVENT,
  YOUTUBE_PHONE_NAVIGATE_START_EVENT,
} from "@/utils/constants/subtitles"
import { resolveAiSubtitlesContext } from "@/utils/subtitles/ai/ai-subtitles-context"
import { requestPlayerData } from "@/utils/subtitles/fetchers/youtube"
import { getYoutubeVideoId } from "@/utils/subtitles/video-id"

export type YoutubeMode = "watch" | "embed" | "shorts" | "phone"

interface YoutubeConfigOptions {
  mode?: YoutubeMode
}

const NAVIGATE_EVENTS = {
  navigateStart: YOUTUBE_NAVIGATE_START_EVENT,
  navigateFinish: YOUTUBE_NAVIGATE_FINISH_EVENT,
}

const SHORTS_ACTIVE_PLAYER = "#reel-overlay-container .html5-video-player"
// The watch page's player, and the only one in an embed.
const WATCH_PLAYER = "#movie_player.html5-video-player"
const ABOVE_PLAYER_CHROME_BELOW_PLAYER_MENUS = 60
// The phone player has the time at 2 and the play buttons at 6.
const ABOVE_TIME_BELOW_PLAY_BUTTONS = 3

/**
 * The video in a layout's own player. YouTube keeps the player of a layout it has left hidden in
 * the page, and can build one before showing it, so the first video on the page may be another
 * layout's.
 */
function videoInPlayer(player: string): string {
  return `${player} video.html5-main-video`
}

function createYoutubeAiSubtitlesContext(videoSelector: string) {
  // The same video element plays the ads, so a request made during one claims the ad's length.
  // Billing is untouched (the server bills the length it measures and never checks a YouTube
  // claim), and the wait shown to the reader reads the player's length once the ad is over. The
  // claim still sets the poll's deadline (`pollTimeoutMs`), and create's length and quota
  // pre-checks see it, so during an ad a long video can time out early, and a refusal those
  // checks would give comes later, as the job's failure.
  return async () =>
    resolveAiSubtitlesContext({
      url: location.href,
      video: document.querySelector<HTMLVideoElement>(videoSelector),
    })
}

// A player that doesn't answer lets the request through: the server still decides, as it did
// before these checks existed.
async function readPlayerDataFlag(flag: "isLiveContent" | "isPrivate"): Promise<boolean> {
  const videoId = getYoutubeVideoId()
  if (!videoId) {
    return false
  }
  const response = await requestPlayerData(videoId)
  return response.data?.[flag] ?? false
}

const isYoutubeLiveContent = () => readPlayerDataFlag("isLiveContent")

const isYoutubePrivateVideo = () => readPlayerDataFlag("isPrivate")

/** YouTube marks mid-rolls / pre-rolls on the html5 player with these classes. */
export function isYoutubeAdPlaying(playerContainer: HTMLElement): boolean {
  return (
    playerContainer.classList.contains("ad-showing") ||
    playerContainer.classList.contains("ad-interrupting")
  )
}

const YOUTUBE_MODE_CONFIGS: Record<YoutubeMode, PlatformConfig> = {
  watch: {
    platform: "youtube",
    embedded: false,
    subtitlesZIndex: ABOVE_PLAYER_CHROME_BELOW_PLAYER_MENUS,
    selectors: {
      video: videoInPlayer(WATCH_PLAYER),
      playerContainer: WATCH_PLAYER,
      controlsBar: "#movie_player .ytp-right-controls",
      nativeSubtitles: YOUTUBE_NATIVE_SUBTITLES_CLASS,
    },
    events: NAVIGATE_EVENTS,
    controls: {
      measureHeight: (container) => {
        const player = container.closest(".html5-video-player")
        const controlsBar = player?.querySelector(".ytp-chrome-bottom")
        return controlsBar?.getBoundingClientRect().height ?? DEFAULT_CONTROLS_HEIGHT
      },
      checkVisibility: (container) => {
        const player = container.closest(".html5-video-player")
        return !!player && !player.classList.contains("ytp-autohide")
      },
    },
    supportsSidebar: true,
    getVideoId: getYoutubeVideoId,
    createAiSubtitlesContext: createYoutubeAiSubtitlesContext(videoInPlayer(WATCH_PLAYER)),
    isAdPlaying: isYoutubeAdPlaying,
    isLiveContent: isYoutubeLiveContent,
    isPrivateVideo: isYoutubePrivateVideo,
  },

  embed: {
    platform: "youtube",
    embedded: true,
    subtitlesZIndex: ABOVE_PLAYER_CHROME_BELOW_PLAYER_MENUS,
    selectors: {
      video: videoInPlayer(WATCH_PLAYER),
      playerContainer: WATCH_PLAYER,
      controlsBar: ".quick-actions-wrapper",
      nativeSubtitles: YOUTUBE_NATIVE_SUBTITLES_CLASS,
    },
    events: {},
    controls: {
      findVideoContainer: () => document.querySelector<HTMLElement>("#movie_player"),
      measureHeight: () => {
        const wrapper = document.querySelector(".quick-actions-wrapper")
        const player = document.querySelector("#movie_player")
        const progressBar = player?.querySelector(".ytp-chrome-bottom .ytp-progress-bar-container")
        if (!wrapper || !progressBar) return DEFAULT_CONTROLS_HEIGHT
        return wrapper.getBoundingClientRect().top - progressBar.getBoundingClientRect().top
      },
      checkVisibility: () => true,
    },
    getVideoId: getYoutubeVideoId,
    createAiSubtitlesContext: createYoutubeAiSubtitlesContext(videoInPlayer(WATCH_PLAYER)),
    isAdPlaying: isYoutubeAdPlaying,
    isLiveContent: isYoutubeLiveContent,
    isPrivateVideo: isYoutubePrivateVideo,
  },

  shorts: {
    platform: "youtube",
    embedded: true,
    subtitlesZIndex: ABOVE_PLAYER_CHROME_BELOW_PLAYER_MENUS,
    silentErrors: true,
    containerShrinkRatio: (container) => {
      const ratio = Number.parseFloat(
        getComputedStyle(container).getPropertyValue("--ytd-shorts-player-ratio"),
      )
      return Number.isFinite(ratio) && ratio > 0 ? ratio : null
    },
    selectors: {
      video: videoInPlayer(SHORTS_ACTIVE_PLAYER),
      playerContainer: SHORTS_ACTIVE_PLAYER,
      nativeSubtitles: YOUTUBE_NATIVE_SUBTITLES_CLASS,
    },
    events: {},
    controls: {
      findVideoContainer: () => document.querySelector<HTMLElement>(SHORTS_ACTIVE_PLAYER),
      measureHeight: () => DEFAULT_CONTROLS_HEIGHT,
      checkVisibility: () => true,
    },
    getVideoId: getYoutubeVideoId,
    createAiSubtitlesContext: createYoutubeAiSubtitlesContext(videoInPlayer(SHORTS_ACTIVE_PLAYER)),
    isAdPlaying: isYoutubeAdPlaying,
    isLiveContent: isYoutubeLiveContent,
    isPrivateVideo: isYoutubePrivateVideo,
  },

  phone: {
    platform: "youtube",
    phonePlayer: { controlsLayer: "#player-control-container", minFontSize: 14 },
    subtitlesZIndex: ABOVE_TIME_BELOW_PLAY_BUTTONS,
    // No controls bar: the row the button goes in comes and goes, see phone-translate-button.ts.
    selectors: {
      video: videoInPlayer(WATCH_PLAYER),
      playerContainer: WATCH_PLAYER,
      nativeSubtitles: YOUTUBE_NATIVE_SUBTITLES_CLASS,
    },
    events: {
      navigateStart: YOUTUBE_PHONE_NAVIGATE_START_EVENT,
      navigateFinish: YOUTUBE_PHONE_NAVIGATE_FINISH_EVENT,
    },
    controls: {
      measureHeight: (container) => {
        const timeRow = container.querySelector(".player-controls-bottom")
        if (!timeRow) return DEFAULT_CONTROLS_HEIGHT
        return container.getBoundingClientRect().bottom - timeRow.getBoundingClientRect().top
      },
      checkVisibility: (container) =>
        container.querySelector("#player-control-overlay.fadein") !== null,
    },
    getVideoId: getYoutubeVideoId,
    createAiSubtitlesContext: createYoutubeAiSubtitlesContext(videoInPlayer(WATCH_PLAYER)),
    isAdPlaying: isYoutubeAdPlaying,
    isLiveContent: isYoutubeLiveContent,
    isPrivateVideo: isYoutubePrivateVideo,
  },
}

export function getYoutubeConfig({ mode = "watch" }: YoutubeConfigOptions = {}): PlatformConfig {
  return YOUTUBE_MODE_CONFIGS[mode]
}
