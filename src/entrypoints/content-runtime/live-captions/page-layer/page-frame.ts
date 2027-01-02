import { atom } from "jotai"
import { findPlayers, isAudible } from "@/entrypoints/player-capture/players"

/** Whether the layer over the page lies over a video of it, and not over the whole window. */
export const isOverVideoAtom = atom(false)

const VIDEO_ASPECT_RATIO = 16 / 9
/** Of the height of a 16:9 picture, as in a player's own subtitles layer. */
const FONT_RATIO = 0.03
const MIN_FONT_PX = 16
/** With no video to go by, a large window does not mean that the reader sits further away. */
const MAX_WINDOW_FONT_PX = 24

/** A smaller video leaves too little room for captions. */
const MIN_VIDEO_WIDTH = 320
const MIN_VIDEO_HEIGHT = 180
/** How much of a video has to be in the window, by height. */
const MIN_VISIBLE_RATIO = 0.5
/** How far its bottom, where captions are, may be under the window's, by height. */
const MAX_HIDDEN_BOTTOM_RATIO = 0.05

/** A video that holds captions: a call's are one per speaker, and captions are for them all. */
function canHoldCaptions(video: HTMLMediaElement): boolean {
  if (!(video instanceof HTMLVideoElement) || !video.isConnected) return false
  if (typeof MediaStream !== "undefined" && video.srcObject instanceof MediaStream) return false
  const { top, bottom, left, right, width, height } = video.getBoundingClientRect()
  if (width < MIN_VIDEO_WIDTH || height < MIN_VIDEO_HEIGHT) return false
  const visibleHeight = Math.min(bottom, window.innerHeight) - Math.max(top, 0)
  return (
    visibleHeight >= height * MIN_VISIBLE_RATIO &&
    bottom - window.innerHeight <= height * MAX_HIDDEN_BOTTOM_RATIO &&
    left >= -1 &&
    right <= window.innerWidth + 1
  )
}

const area = ({ clientWidth, clientHeight }: HTMLMediaElement) => clientWidth * clientHeight

/**
 * The video the captions belong to, for a page whose player has no subtitles layer of ours.
 * `current` keeps them while it is paused. Null is for the whole window.
 */
export function findCaptionedVideo(current: HTMLMediaElement | null): HTMLMediaElement | null {
  const [largest] = findPlayers()
    .filter((player) => isAudible(player) && canHoldCaptions(player))
    .toSorted((a, b) => area(b) - area(a))
  return largest ?? (current && canHoldCaptions(current) ? current : null)
}

/** What a frame of this size is to multiply its usual font size by. */
export function getPageFontRatio(
  { width, height }: { width: number; height: number },
  isOverVideo: boolean,
): number {
  if (height <= 0) return 1
  const fitting = Math.min(height, width / VIDEO_ASPECT_RATIO) * FONT_RATIO
  const fontSize = Math.max(
    MIN_FONT_PX,
    isOverVideo ? fitting : Math.min(MAX_WINDOW_FONT_PX, fitting),
  )
  return fontSize / (height * FONT_RATIO)
}

/** Keeps `layer` over the video being captioned, or over the window. */
export function followCaptionedVideo(
  layer: HTMLElement,
  onChange: (isOverVideo: boolean) => void,
): () => void {
  let video: HTMLMediaElement | null = null

  const place = () => {
    if (video && !canHoldCaptions(video)) video = null
    const rect = video?.getBoundingClientRect()
    Object.assign(layer.style, {
      left: rect ? `${rect.left}px` : "0",
      top: rect ? `${rect.top}px` : "0",
      width: rect ? `${rect.width}px` : "100%",
      height: rect ? `${rect.height}px` : "100%",
    })
    onChange(!!rect)
  }
  const resizes = new ResizeObserver(place)
  const look = () => {
    const next = findCaptionedVideo(video)
    if (next !== video) {
      resizes.disconnect()
      if (next) resizes.observe(next)
      video = next
    }
    place()
  }

  look()
  // Pages swap and move their players without saying so.
  const timer = setInterval(look, 1_000)
  window.addEventListener("scroll", place, { capture: true, passive: true })
  window.addEventListener("resize", place)
  document.addEventListener("fullscreenchange", look)
  return () => {
    clearInterval(timer)
    resizes.disconnect()
    window.removeEventListener("scroll", place, { capture: true })
    window.removeEventListener("resize", place)
    document.removeEventListener("fullscreenchange", look)
  }
}
