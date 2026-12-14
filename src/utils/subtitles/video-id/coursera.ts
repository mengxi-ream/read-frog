const COURSERA_VIDEO_ITEM_PATH_PATTERN = /^\/learn\/([^/]+)\/(?:lecture|ungradedLab)\/([^/]+)/

/** The Coursera video item as `<course slug>/<item id>`. */
export function getCourseraLectureIdFromUrl(url: string): string | null {
  let parsedUrl: URL

  try {
    parsedUrl = new URL(url)
  } catch {
    return null
  }

  const [, courseSlug, itemId] = parsedUrl.pathname.match(COURSERA_VIDEO_ITEM_PATH_PATTERN) || []
  return courseSlug && itemId ? `${courseSlug}/${itemId}` : null
}

export function getCourseraLectureId(): string | null {
  return getCourseraLectureIdFromUrl(window.location.href)
}

export function parseCourseraLectureId(id: string): { courseSlug: string; itemId: string } {
  const [courseSlug = "", itemId = ""] = id.split("/")
  return { courseSlug, itemId }
}
