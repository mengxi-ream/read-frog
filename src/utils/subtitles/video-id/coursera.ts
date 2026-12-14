import { COURSERA_PLAYER_SELECTOR } from "@/utils/constants/subtitles"

const COURSERA_VIDEO_ITEM_PATH_PATTERN =
  /^\/learn\/([^/]+)\/(?:lecture|ungradedLab|gradedLab)\/([^/]+)(?:\/|$)/
const COURSERA_PROGRAMMING_LAB_PATH_PATTERN =
  /^\/learn\/([^/]+)\/programming\/([^/]+)\/[^/]+\/lab(?:\/|$)/

const videoStates = new WeakMap<HTMLVideoElement, { source: string; id: number }>()
let nextVideoId = 0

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

export function getCourseraVideoItemId(): string | null {
  const itemId = getCourseraVideoItemIdFromUrl(window.location.href)
  if (!itemId || /^\/learn\/[^/]+\/lecture\//.test(window.location.pathname)) return itemId

  const video = document.querySelector<HTMLVideoElement>(`${COURSERA_PLAYER_SELECTOR} video`)
  if (!video) return null
  const source =
    video.getAttribute("src") ||
    video.querySelector("source[src]")?.getAttribute("src") ||
    video.currentSrc
  let state = videoStates.get(video)
  if (!state || state.source !== source) {
    state = { source, id: ++nextVideoId }
    videoStates.set(video, state)
  }
  return `${itemId}/${state.id}`
}

export function parseCourseraVideoItemId(id: string): { courseSlug: string; itemId: string } {
  const [courseSlug = "", itemId = ""] = id.split("/")
  return { courseSlug, itemId }
}
