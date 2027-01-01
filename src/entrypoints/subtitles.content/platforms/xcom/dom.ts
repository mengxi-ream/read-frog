import {
  XCOM_CONTROLS_CONTAINER_SELECTOR,
  XCOM_PLAYER_CONTAINER_SELECTOR,
} from "@/utils/constants/subtitles"
import {
  getXcomMediaViewStatusId,
  getXcomStatusId,
  getXcomStatusIdFromUrl,
} from "@/utils/subtitles/video-id"

const XCOM_SLIDER_SELECTOR = '[role="slider"]'

// X serves two pages: an old one with these test ids, and a new one with none, where the
// video's parent is the whole player.
const XCOM_VIDEO_CONTAINER_SELECTORS = [
  "[data-testid='videoPlayer']",
  "[data-testid='videoComponent']",
  "[data-testid='videoPlayerContainer']",
]

// X hides a card's media from screen readers, yet plays a broadcast replay there.
const XCOM_HIDDEN_ANCESTOR_SELECTOR =
  "[aria-hidden='true']:not([data-testid='card.layoutLarge.media'])"

// X's media view: a post's media as slides in a dialog over the page, with no article.
// Its URL tells it from other dialogs; the new page does not mark it `aria-modal`.
const XCOM_MEDIA_VIEW_SELECTOR = "[role='dialog']"

function hasRenderedSize(element: HTMLElement): boolean {
  const rect = element.getBoundingClientRect()
  return rect.width > 0 && rect.height > 0
}

// The media view keeps the slides it does not show mounted beside the screen, paused;
// going by the center, only one slide counts mid-swipe.
function isCenteredOnScreen(element: HTMLElement): boolean {
  const { left, width } = element.getBoundingClientRect()
  const center = left + width / 2
  return center >= 0 && center <= window.innerWidth
}

function isMiddleOnScreen(element: HTMLElement): boolean {
  const { top, height } = element.getBoundingClientRect()
  const middle = top + height / 2
  return middle >= 0 && middle <= window.innerHeight
}

// The URL names the media view's post, though not always which of its media is shown.
function getMediaViewStatusId(video: HTMLVideoElement): string | null {
  return video.closest(XCOM_MEDIA_VIEW_SELECTOR) ? getXcomMediaViewStatusId() : null
}

function isCandidateStatusVideo(video: HTMLVideoElement): boolean {
  return (
    video.isConnected &&
    !video.closest(XCOM_HIDDEN_ANCESTOR_SELECTOR) &&
    !!getXcomStatusVideoContainer(video) &&
    (!!video.closest("article") || (!!getMediaViewStatusId(video) && isCenteredOnScreen(video)))
  )
}

function belongsToStatus(video: HTMLVideoElement, statusId: string): boolean {
  const article = video.closest("article")
  if (!article) {
    return getMediaViewStatusId(video) === statusId
  }

  return Array.from(article.querySelectorAll<HTMLAnchorElement>("a[href]")).some(
    (anchor) => getXcomStatusIdFromUrl(anchor.href) === statusId,
  )
}

function isInHoveredPlayer(video: HTMLVideoElement): boolean {
  const container = getXcomStatusVideoContainer(video)
  return !!container && getXcomPlayer(container).matches(":hover")
}

// X pauses one video and plays the next as the page scrolls. It plays the next after the reader's
// own pause too, with that video still in full view, so being paused is not enough.
function isLeftBehind(video: HTMLVideoElement): boolean {
  return video.paused && !isMiddleOnScreen(video)
}

// `preferred` is the video the URL names, which only wins while the reader has not
// singled another one out: replies and quotes carry videos of their own. X playing one of
// those by itself, as the reader scrolls the replies, does not single it out.
function pickActiveCandidate(
  candidates: HTMLVideoElement[],
  preferred: HTMLVideoElement[],
  followAutoplay: boolean,
): HTMLVideoElement | null {
  const rendered = candidates.filter(hasRenderedSize)
  const followed = rendered.find((video) => video.closest(XCOM_PLAYER_CONTAINER_SELECTOR))
  const autoplayedNext =
    followAutoplay && followed && !preferred.includes(followed) && isLeftBehind(followed)
      ? rendered.find((video) => !video.paused && isMiddleOnScreen(video))
      : undefined

  return (
    rendered.find(isInHoveredPlayer) ??
    autoplayedNext ??
    followed ??
    pickSingleCandidate(preferred) ??
    rendered.find((video) => !video.paused) ??
    pickSingleCandidate(candidates)
  )
}

function pickSingleCandidate(candidates: HTMLVideoElement[]): HTMLVideoElement | null {
  const visibleCandidates = candidates.filter(hasRenderedSize)

  if (visibleCandidates.length === 1) {
    return visibleCandidates[0] ?? null
  }

  if (visibleCandidates.length > 1) {
    return null
  }

  return candidates.length === 1 ? (candidates[0] ?? null) : null
}

export function getXcomStatusVideoContainer(video: HTMLVideoElement): HTMLElement | null {
  return (
    video.closest<HTMLElement>(XCOM_VIDEO_CONTAINER_SELECTORS.join(", ")) ?? video.parentElement
  )
}

/** The whole player around a video container, controls included. */
export function getXcomPlayer(container: HTMLElement): HTMLElement {
  return container.closest<HTMLElement>("[data-testid='videoComponent']") ?? container
}

/** Both pages stack the seek slider's line on the row of buttons. */
export function findXcomControlsGroup(videoContainer: HTMLElement): HTMLElement | null {
  // The new page keeps the row while its controls are hidden, but no slider.
  const slider = videoContainer.querySelector(XCOM_SLIDER_SELECTOR)
  if (!slider) {
    return null
  }

  // The old page takes the seek slider away while its volume slider, inside the row, is open.
  // Dropping our button then moves the volume button from under the pointer, which closes it.
  const knownRow = videoContainer.querySelector<HTMLElement>(XCOM_CONTROLS_CONTAINER_SELECTOR)
  if (knownRow) {
    return knownRow
  }

  let line: Element | null = slider
  while (line && line !== videoContainer) {
    const row = line.nextElementSibling
    // The volume slider can have another control beside it, which is one button.
    if (row instanceof HTMLElement && row.querySelectorAll("button").length > 1) {
      return row
    }
    line = line.parentElement
  }

  return null
}

export function getCurrentPrimaryXcomStatusVideo({
  followAutoplay = true,
} = {}): HTMLVideoElement | null {
  const candidates = Array.from(
    document.querySelectorAll<HTMLVideoElement>(`article video, ${XCOM_MEDIA_VIEW_SELECTOR} video`),
  ).filter(isCandidateStatusVideo)
  const statusId = getXcomStatusId()
  const current = statusId ? candidates.filter((video) => belongsToStatus(video, statusId)) : []

  return pickActiveCandidate(candidates, current, followAutoplay)
}

// A quoted post's card links to no post of its own, so its video resolves to the post quoting
// it; the server finds the video by its media id, or as the only one, across both posts.
function getXcomVideoStatusId(video: HTMLVideoElement): string | null {
  const article = video.closest("article")
  if (!article) {
    return getMediaViewStatusId(video)
  }

  for (const anchor of article.querySelectorAll<HTMLAnchorElement>("a[href]")) {
    const statusId = getXcomStatusIdFromUrl(anchor.href)
    if (statusId) {
      return statusId
    }
  }

  return null
}

// The URL names only the main post, and names nothing on a timeline.
export function getCurrentXcomVideoId(): string | null {
  const video = getCurrentXcomSubtitlesVideo()
  return (video && getXcomVideoStatusId(video)) ?? getXcomStatusId()
}

const toXcomPostUrl = (statusId: string | null) =>
  statusId ? `https://x.com/i/status/${statusId}` : null

/** The playing video's own post, which a timeline or parent post URL does not name. */
export function getCurrentXcomVideoUrl(): string | null {
  return toXcomPostUrl(getCurrentXcomVideoId())
}

/** The post holding this video, never the page's: an ad links to no post of its own. */
export function getXcomVideoPostUrl(video: HTMLVideoElement): string | null {
  return toXcomPostUrl(getXcomVideoStatusId(video))
}

/** Its video is still a candidate: in the page, not behind the media view nor off its screen. */
export function isXcomCandidatePlayer(container: HTMLElement | null): boolean {
  const video = container?.querySelector("video")
  return !!video && isCandidateStatusVideo(video)
}

function getReadFrogXcomStatusVideo(): HTMLVideoElement | null {
  return pickSingleCandidate(
    Array.from(
      document.querySelectorAll<HTMLVideoElement>(`${XCOM_PLAYER_CONTAINER_SELECTOR} video`),
    ).filter(isCandidateStatusVideo),
  )
}

export function getCurrentXcomSubtitlesVideo(): HTMLVideoElement | null {
  return getReadFrogXcomStatusVideo() ?? getCurrentPrimaryXcomStatusVideo()
}
