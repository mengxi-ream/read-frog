import { COURSERA_ACTIVE_VIDEO_SELECTOR } from "@/utils/constants/subtitles"

const COURSERA_VIDEO_ITEM_PATH_PATTERN =
  /^\/learn\/([^/]+)\/(?:lecture|ungradedLab|gradedLab)\/([^/]+)(?:\/|$)/
const COURSERA_PROGRAMMING_LAB_PATH_PATTERN =
  /^\/learn\/([^/]+)\/programming\/([^/]+)\/[^/]+\/lab(?:\/|$)/

// A lab's video steps share one URL, and Coursera mounts a new <video> for each step, so each
// element gets its own number. A new source on the same element (a re-signed URL, another
// quality) is still the same video.
const labVideoNumbers = new WeakMap<HTMLVideoElement, number>()
let lastLabVideoNumber = 0

/** The Coursera video item as `<course slug>/<item id>`. */
export function getCourseraVideoItemIdFromUrl(url: string): string | null {
  let parsedUrl: URL

  try {
    parsedUrl = new URL(url)
  } catch {
    return null
  }

  const [, courseSlug, itemId] =
    parsedUrl.pathname.match(COURSERA_VIDEO_ITEM_PATH_PATTERN) ||
    parsedUrl.pathname.match(COURSERA_PROGRAMMING_LAB_PATH_PATTERN) ||
    []
  return courseSlug && itemId ? `${courseSlug}/${itemId}` : null
}

/**
 * A lecture's item, or on a lab the item and a number for the marked player's `<video>`.
 * A lab video counts only once it has a source, so subtitles wait for the real video.
 */
export function getCourseraVideoItemId(): string | null {
  const itemId = getCourseraVideoItemIdFromUrl(window.location.href)
  if (!itemId || /^\/learn\/[^/]+\/lecture\//.test(window.location.pathname)) return itemId

  const video = document.querySelector<HTMLVideoElement>(COURSERA_ACTIVE_VIDEO_SELECTOR)
  if (!video) return null
  let number = labVideoNumbers.get(video)
  if (number === undefined) {
    if (!hasSource(video)) return null
    number = ++lastLabVideoNumber
    labVideoNumbers.set(video, number)
  }
  return `${itemId}/${number}`
}

function hasSource(video: HTMLVideoElement): boolean {
  return !!(
    video.getAttribute("src") ||
    video.querySelector("source[src]")?.getAttribute("src") ||
    video.currentSrc
  )
}

export function parseCourseraVideoItemId(id: string): { courseSlug: string; itemId: string } {
  const [courseSlug = "", itemId = ""] = id.split("/")
  return { courseSlug, itemId }
}
