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

const PRESSED_BY_ONE_FINGER =
  'a[href], button, [role="button"], input, textarea, select, summary, label, video, audio, [contenteditable]:not([contenteditable="false"])'

export interface TapListeners {
  /** All fingers of the tap, where they came down. */
  onTap?: (fingers: Point[]) => void
  /** Whether a second tap at the same place counts as one gesture with the first. */
  takesDoubleTap?: () => boolean
  /** Says whether it did something with them. If not, the page gets its second tap. */
  onDoubleTap?: (point: Point) => boolean
}

interface Finger {
  client: Point
  screen: Point
}

function getDistance(a: Point, b: Point): number {
  return Math.hypot(a.x - b.x, a.y - b.y)
}

/**
 * Tells taps with several fingers, and double taps, from scrolls, pinches and holds. The page
 * moves along with the fingers that scroll or pinch it, so in the page's coordinates they hardly
 * move: how far they went shows only on the screen.
 */
export function watchTaps({ onTap, takesDoubleTap, onDoubleTap }: TapListeners): () => void {
  let fingers = new Map<number, Finger>()
  let startedAt = 0
  let mostAtOnce = 0
  let farthest = 0
  let isSpoiled = false
  let lastSingleTap: { at: number; point: Point } | null = null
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

  document.addEventListener(
    "touchstart",
    (event) => {
      const down = countDown(event)
      if (down === event.changedTouches.length) {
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
    },
    passive,
  )
  document.addEventListener("touchmove", (event) => measure(event.touches), passive)
  document.addEventListener(
    "touchcancel",
    (event) => {
      countDown(event)
      isSpoiled = true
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
      if (isSpoiled || strayed || now - startedAt > MAX_TAP_MS) return

      const points = [...fingers.values()].map((finger) => finger.client)
      const [point] = points
      if (points.length > 1 || !point) {
        onTap?.(points)
        return
      }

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

  return () => controller.abort()
}
