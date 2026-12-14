import {
  COURSERA_ACTIVE_PLAYER_ATTRIBUTE,
  COURSERA_ACTIVE_PLAYER_SELECTOR,
  COURSERA_PLAYER_SELECTOR,
} from "@/utils/constants/subtitles"

const COURSERA_VIDEO_ITEM_PATH_PATTERN =
  /^\/learn\/([^/]+)\/(?:lecture|ungradedLab|gradedLab)\/([^/]+)(?:\/|$)/
const COURSERA_PROGRAMMING_LAB_PATH_PATTERN =
  /^\/learn\/([^/]+)\/programming\/([^/]+)\/[^/]+\/lab(?:\/|$)/

// A lab's video steps share one URL, and Coursera mounts a new <video> for each step, so each
// element gets its own number. A new source on the same element (a re-signed URL, another
// quality) is still the same video; keying on the source would restart subtitles for those.
const labVideoNumbers = new WeakMap<HTMLVideoElement, number>()
let lastLabVideoNumber = 0

// Players playing at the last check, to tell one that just started from one already playing.
let playingBefore: ReadonlySet<HTMLElement> = new Set()
// The player last picked with a video to show, kept while Coursera swaps that video.
let followedPlayer: HTMLElement | null = null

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
 * The player subtitles follow, marked so the platform's selectors find it too: the one whose
 * video started last, else the one followed before, else one playing, else the first whose
 * video has a source, else the first with a video, else the first player.
 */
export function markActiveCourseraPlayer(): HTMLElement | null {
  const players = [...document.querySelectorAll<HTMLElement>(COURSERA_PLAYER_SELECTOR)]
  const videoOf = (player: HTMLElement) => player.querySelector("video")
  const playing = players.filter((player) => videoOf(player)?.paused === false)
  const started = playing.find((player) => !playingBefore.has(player))
  playingBefore = new Set(playing)
  if (followedPlayer && !players.includes(followedPlayer)) followedPlayer = null

  const active =
    started ??
    followedPlayer ??
    playing[0] ??
    players.find((player) => hasSource(videoOf(player))) ??
    players.find(videoOf) ??
    players[0] ??
    null
  if (active && hasSource(videoOf(active))) followedPlayer = active

  for (const marked of document.querySelectorAll(COURSERA_ACTIVE_PLAYER_SELECTOR)) {
    if (marked !== active) marked.removeAttribute(COURSERA_ACTIVE_PLAYER_ATTRIBUTE)
  }
  if (active && !active.hasAttribute(COURSERA_ACTIVE_PLAYER_ATTRIBUTE)) {
    active.setAttribute(COURSERA_ACTIVE_PLAYER_ATTRIBUTE, "")
  }
  return active
}

/**
 * A lecture's item, or on a lab the item and a number for the active player's `<video>`.
 * A lab video counts only once it has a source, so subtitles wait for the real video.
 */
export function getCourseraVideoItemId(): string | null {
  const itemId = getCourseraVideoItemIdFromUrl(window.location.href)
  if (!itemId || /^\/learn\/[^/]+\/lecture\//.test(window.location.pathname)) return itemId

  const video = markActiveCourseraPlayer()?.querySelector("video")
  if (!video) return null
  let number = labVideoNumbers.get(video)
  if (number === undefined) {
    if (!hasSource(video)) return null
    number = ++lastLabVideoNumber
    labVideoNumbers.set(video, number)
  }
  return `${itemId}/${number}`
}

function hasSource(video: HTMLVideoElement | null): boolean {
  return !!(
    video?.getAttribute("src") ||
    video?.querySelector("source[src]")?.getAttribute("src") ||
    video?.currentSrc
  )
}

export function parseCourseraVideoItemId(id: string): { courseSlug: string; itemId: string } {
  const [courseSlug = "", itemId = ""] = id.split("/")
  return { courseSlug, itemId }
}
