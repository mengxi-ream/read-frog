import type { Point } from "@/types/dom"
import { DOUBLE_TAP_DISTANCE_PX } from "@/utils/constants/gestures"
import { closestInPath } from "@/utils/dom/closest-in-path"
import { createFingersDown } from "@/utils/dom/fingers-down"
import { findOverlayHost } from "@/utils/dom/overlay-host"
import { isUnderFinger } from "@/utils/dom/under-finger"

const MAX_TAP_MS = 500
/** Two fingers stray less than this in a tap, and more in the shortest scroll or pinch. */
const TAP_STRAY_PX = 10
/** Four fingers coming down together are less steady, and scroll or pinch nothing. */
const MANY_FINGERS_STRAY_PX = 30
const DOUBLE_TAP_MS = 300
/** A system that has gestures with three fingers takes them as the third comes down. */
const TAKEN_MS = 50
/** A hand that taps twice comes down this near to where it did, on the screen. */
const SAME_PLACE_PX = 100

const PRESSED_BY_ONE_FINGER =
  'a[href], button, [role="button"], input, textarea, select, summary, label, video, audio, [contenteditable]:not([contenteditable="false"])'

/** How a tap with several fingers stands to others with as many, right before it or after it. */
export interface TapOrder {
  /** It ends a double tap. A third one begins another. */
  isSecond: boolean
  /** Whether it begins one, told as soon as that shows. */
  hasSecond: Promise<boolean>
}

export interface TapListeners {
  /** All fingers of the tap, where they came down. */
  onTap?: (fingers: Point[], order: TapOrder) => void
  /** The phone's system took three fingers or more, which had just come down, for itself. */
  onTaken?: (fingerCount: number) => void
  /** Whether a second tap with one finger at the same place counts as one gesture with the first. */
  takesDoubleTap?: () => boolean
  /** Says whether it did something with them. If not, the page gets its second tap. */
  onDoubleTap?: (point: Point) => boolean
}

interface Finger {
  client: Point
  screen: Point
}

/** A tap with several fingers, for as long as a second one may follow. */
interface FirstTap {
  fingerCount: number
  center: Point
  tell: (hasSecond: boolean) => void
  timer: ReturnType<typeof setTimeout>
}

function getDistance(a: Point, b: Point): number {
  return Math.hypot(a.x - b.x, a.y - b.y)
}

function getCenter(points: readonly Point[]): Point {
  const average = (values: number[]) =>
    values.reduce((sum, value) => sum + value, 0) / values.length
  return { x: average(points.map(({ x }) => x)), y: average(points.map(({ y }) => y)) }
}

/**
 * Tells taps with several fingers, and double taps, from scrolls, pinches and holds. The page
 * moves along with the fingers that scroll or pinch it, so in the page's coordinates they hardly
 * move: how far they went shows only on the screen.
 */
export function watchTaps({
  onTap,
  onTaken,
  takesDoubleTap,
  onDoubleTap,
}: TapListeners): () => void {
  let fingers = new Map<number, Finger>()
  let startedAt = 0
  let landedAt = 0
  let mostAtOnce = 0
  let farthest = 0
  let isSpoiled = false
  let lastSingleTap: { at: number; point: Point } | null = null
  let first: FirstTap | null = null
  const countDown = createFingersDown()

  const controller = new AbortController()
  const passive = { capture: true, passive: true, signal: controller.signal }

  const measure = (touches: TouchList) => {
    for (const touch of touches) {
      const finger = fingers.get(touch.identifier)
      if (!finger) continue
      farthest = Math.max(
        farthest,
        getDistance(finger.screen, { x: touch.screenX, y: touch.screenY }),
      )
    }
  }

  const endWait = (hasSecond: boolean) => {
    clearTimeout(first?.timer)
    first?.tell(hasSecond)
    first = null
  }
  const putInOrder = (taps: readonly Finger[]): TapOrder => {
    const center = getCenter(taps.map(({ screen }) => screen))
    const isSecond =
      first?.fingerCount === taps.length && getDistance(first.center, center) < SAME_PLACE_PX
    endWait(isSecond)
    if (isSecond) return { isSecond, hasSecond: Promise.resolve(false) }
    const hasSecond = new Promise<boolean>((tell) => {
      const timer = setTimeout(endWait, DOUBLE_TAP_MS, false)
      first = { fingerCount: taps.length, center, tell, timer }
    })
    return { isSecond, hasSecond }
  }

  document.addEventListener(
    "touchstart",
    (event) => {
      const down = countDown(event)
      if (down === event.changedTouches.length) {
        if (first) {
          // Came in time. What it is shows as it ends, or once it is too long for a tap.
          clearTimeout(first.timer)
          first.timer = setTimeout(endWait, MAX_TAP_MS, false)
        }
        fingers = new Map()
        startedAt = performance.now()
        mostAtOnce = 0
        farthest = 0
        isSpoiled = false
      }
      const ours = findOverlayHost(event)
      for (const touch of event.changedTouches) {
        fingers.set(touch.identifier, {
          client: { x: touch.clientX, y: touch.clientY },
          screen: { x: touch.screenX, y: touch.screenY },
        })
        if (ours && isUnderFinger(ours, touch.clientX, touch.clientY)) isSpoiled = true
      }
      mostAtOnce = Math.max(mostAtOnce, down)
      landedAt = performance.now()
    },
    passive,
  )
  document.addEventListener("touchmove", (event) => measure(event.touches), passive)
  document.addEventListener(
    "touchcancel",
    (event) => {
      countDown(event)
      const isTaken =
        !isSpoiled &&
        mostAtOnce > 2 &&
        farthest <= TAP_STRAY_PX &&
        performance.now() - landedAt <= TAKEN_MS
      // There is one for each element the fingers are on.
      isSpoiled = true
      endWait(false)
      if (isTaken) onTaken?.(mostAtOnce)
    },
    passive,
  )
  document.addEventListener(
    "touchend",
    (event) => {
      // A quick flick can end with no touchmove before it.
      measure(event.changedTouches)
      if (countDown(event) > 0) return

      const now = performance.now()
      const previousTap = lastSingleTap
      lastSingleTap = null
      const strayed =
        farthest > (fingers.size > 2 ? MANY_FINGERS_STRAY_PX : TAP_STRAY_PX) ||
        // One finger after another is not a tap of them all.
        mostAtOnce !== fingers.size
      if (isSpoiled || strayed || now - startedAt > MAX_TAP_MS) {
        endWait(false)
        return
      }

      const taps = [...fingers.values()]
      const points = taps.map((finger) => finger.client)
      const [point] = points
      if (points.length > 1 || !point) {
        onTap?.(points, putInOrder(taps))
        return
      }

      endWait(false)
      if (!takesDoubleTap?.()) return
      if (closestInPath(event, PRESSED_BY_ONE_FINGER)) return
      const isSecond =
        previousTap !== null &&
        now - previousTap.at < DOUBLE_TAP_MS &&
        getDistance(previousTap.point, point) < DOUBLE_TAP_DISTANCE_PX
      if (!isSecond) {
        lastSingleTap = { at: now, point }
        return
      }
      // Firefox would select the word, and any browser zoom in on a page made for computers.
      if (onDoubleTap?.(point)) event.preventDefault()
    },
    { capture: true, passive: !takesDoubleTap, signal: controller.signal },
  )

  return () => {
    clearTimeout(first?.timer)
    controller.abort()
  }
}
