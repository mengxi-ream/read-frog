import type { SubtitlesPlatform } from "@/types/config/subtitles"
import type { AiSubtitlesContext } from "@/utils/subtitles/ai/request-ai-subtitles"

export interface ControlsConfig {
  findVideoContainer?: () => HTMLElement | null
  measureHeight: (container: HTMLElement) => number
  checkVisibility: (container: HTMLElement) => boolean
  /** The change to recheck the controls on, for a player whose subtree churns, as with danmaku. */
  observe?: MutationObserverInit
}

/** A player made for fingers: with no room for our menu in it, and no pointer to hover with. */
export interface PhonePlayerConfig {
  /**
   * What the player lays over all of itself to take the taps. The subtitles go beside it instead
   * of in the player, where no finger would reach them.
   */
  controlsLayer: string
  /** In px, before the reader's own scale: a share of a phone player's height is too small to read. */
  minFontSize: number
}

export interface PlatformConfig {
  /** Which site's player this is; picks that site's translate-on-open switch. */
  platform: SubtitlesPlatform
  embedded?: boolean
  silentErrors?: boolean
  containerShrinkRatio?: (container: HTMLElement) => number | null
  phonePlayer?: PhonePlayerConfig
  subtitlesZIndex?: number

  selectors: {
    video: string
    playerContainer: string
    controlsBar?: string
    nativeSubtitles?: string
  }

  events: {
    navigateStart?: string
    navigateFinish?: string
  }

  controls?: ControlsConfig

  /** Height of the translate button's box, for a controls row taller than the buttons it holds. */
  translateButtonHeight?: number

  supportsSidebar?: boolean

  getVideoId?: () => string | null

  /** The id a downloaded subtitles file is named with, where `getVideoId` adds more than the page names. */
  getDownloadVideoId?: () => string | null

  /**
   * A link to the video playing now, for a note saved from its subtitles.
   * Needed where the page URL does not name the video (a timeline, a reply's
   * video); without it the page URL is used.
   */
  getVideoPageUrl?: () => string | null

  createAiSubtitlesContext?: () => Promise<AiSubtitlesContext | null>

  isLiveContent?: () => Promise<boolean>

  /** What a refused live request tells the reader, when it is not "live streams and their replays". */
  liveContentMessage?: () => string

  /**
   * Whether the video is private. The server fetches a video's audio without signing in, so it
   * can't open one, and the request is refused before it is sent. Only YouTube reports it; the
   * refusal's message says how to fix it in YouTube Studio.
   */
  isPrivateVideo?: () => Promise<boolean>

  /**
   * Whether a video without subtitles may be offered AI ones, for a site that knows better on some:
   * the AI can't take the video, or its subtitles only need a login.
   */
  canOfferAiSubtitles?: () => Promise<boolean>

  /** Whether the video has subtitles that the site keeps from this viewer until they sign in. */
  subtitlesNeedLogin?: () => Promise<boolean>

  /**
   * When true, the host player is showing an ad. Overlay captions for the main
   * video should be suppressed until the ad ends.
   */
  isAdPlaying?: (playerContainer: HTMLElement) => boolean
}
