import type { SubtitlesPlatform } from "@/types/config/subtitles"
import { getVideoIdFromUrl } from "@read-frog/definitions"
import { NETFLIX_WATCH_PATH_PATTERN } from "@/utils/constants/subtitles"
import { getSubtitlesPlatformForHostname } from "./platform-host"
import { getBilibiliPartIdFromUrl } from "./video-id/bilibili"
import { getUdemyLectureIdFromUrl } from "./video-id/udemy"

/** A Coursera lecture: a lab's address is the same with and without a video in it. */
const COURSERA_LECTURE_PATH_PATTERN = /^\/learn\/[^/]+\/lecture\//

/**
 * Whether an address on a platform's site is of a page with a video, as far as
 * the address alone tells. Where it cannot, false: an X post may have no
 * video, and edX and Prime Video name theirs only in the page.
 */
const IS_VIDEO_PAGE_URL: Record<SubtitlesPlatform, (url: URL) => boolean> = {
  youtube: (url) => getVideoIdFromUrl(url.href) !== null,
  xcom: () => false,
  netflix: (url) => NETFLIX_WATCH_PATH_PATTERN.test(url.pathname),
  bilibili: (url) => getBilibiliPartIdFromUrl(url.href) !== null,
  udemy: (url) => getUdemyLectureIdFromUrl(url.href) !== null,
  edx: () => false,
  primevideo: () => false,
  coursera: (url) => COURSERA_LECTURE_PATH_PATTERN.test(url.pathname),
}

/**
 * Whether the page at `url` plays a video whose transcript Chat can read, by
 * its address alone: no script runs in the page to find out. A page this says
 * no to may still have one, as a video embedded in an article.
 */
export function isVideoPageUrl(url: string): boolean {
  let parsed: URL
  try {
    parsed = new URL(url)
  } catch {
    return false
  }
  const platform = getSubtitlesPlatformForHostname(parsed.hostname)
  return platform !== null && IS_VIDEO_PAGE_URL[platform](parsed)
}
