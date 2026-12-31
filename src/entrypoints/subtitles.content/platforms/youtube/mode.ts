import type { YoutubeMode } from "./config"
import {
  YOUTUBE_EMBED_PATH_PATTERN,
  YOUTUBE_LIVE_PATH_PATTERN,
  YOUTUBE_SHORTS_PATH_PATTERN,
  YOUTUBE_WATCH_URL_PATTERN,
} from "@/utils/constants/subtitles"

function isYoutubeWatch(): boolean {
  return window.location.href.includes(YOUTUBE_WATCH_URL_PATTERN)
}

function isYoutubeLive(): boolean {
  return YOUTUBE_LIVE_PATH_PATTERN.test(window.location.pathname)
}

export function isYoutubeEmbed(): boolean {
  return YOUTUBE_EMBED_PATH_PATTERN.test(window.location.pathname)
}

function isYoutubeShorts(): boolean {
  return YOUTUBE_SHORTS_PATH_PATTERN.test(window.location.pathname)
}

/** The site phones are sent to. Its player is not the desktop one, so it has a mode of its own. */
function isYoutubePhoneSite(): boolean {
  return window.location.hostname === "m.youtube.com"
}

/** The player layout the current URL shows, or null where YouTube has no player to translate. */
export function resolveYoutubeMode(): YoutubeMode | null {
  if (isYoutubeEmbed()) return "embed"
  // The phone site's Shorts have yet another player, not supported so far.
  if (isYoutubeShorts()) return isYoutubePhoneSite() ? null : "shorts"
  if (isYoutubeWatch() || isYoutubeLive()) return isYoutubePhoneSite() ? "phone" : "watch"
  return null
}
