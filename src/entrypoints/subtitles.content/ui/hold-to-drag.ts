import { createFingersDown } from "@/utils/dom/fingers-down"

/** As long as a finger keeps still on the floating button before that comes loose. */
const HOLD_MS = 350
/** A held finger is never quite still. */
const HOLD_SLOP_PX = 10

interface HoldToDragHandlers {
  onStart: (y: number) => void
  onMove: (y: number) => void
  onEnd: () => void
}

/**
 * Lets a finger drag `element` up and down once it has held it still for a moment. One that moves
 * sooner is scrolling the page, and is left to it.
 *
 * The handlers get `clientY`, in the page's px however far it is zoomed in. Whether the finger has
 * moved is told by the screen: while the page scrolls under it, `clientY` can stay the same.
 */
export function holdToDrag(
  element: HTMLElement,
  { onStart, onMove, onEnd }: HoldToDragHandlers,
): () => void {
  let release: (() => void) | null = null
  const controller = new AbortController()
  const { signal } = controller

  const countDown = createFingersDown()
  let fingersDown = 0
  for (const type of ["touchstart", "touchend", "touchcancel"] as const) {
    document.addEventListener(
      type,
      (event) => {
        fingersDown = countDown(event)
        // A second finger is a pinch, or a mistake: neither drags.
        if (fingersDown > 1) release?.()
      },
      { capture: true, passive: true, signal },
    )
  }

  const handleTouchStart = (event: TouchEvent) => {
    release?.()
    const touch = event.changedTouches[0]
    const target = event.composedPath()[0]
    if (fingersDown !== 1 || !touch || !target) return

    const { identifier, clientY: startClientY, screenX: startX, screenY: startY } = touch
    let dragging = false
    const hold = setTimeout(() => {
      dragging = true
      onStart(startClientY)
    }, HOLD_MS)

    const handleTouchMove = (move: Event) => {
      const { touches } = move as TouchEvent
      const { clientY, screenX, screenY } =
        [...touches].find((t) => t.identifier === identifier) ?? touch
      if (dragging) {
        // Or the page scrolls along.
        move.preventDefault()
        onMove(clientY)
      } else if (Math.hypot(screenX - startX, screenY - startY) > HOLD_SLOP_PX) {
        release?.()
      }
    }
    const handleTouchEnd = (end: Event) => {
      // Or the drag ends in a click, on a word or on the player.
      if (dragging && end.cancelable) end.preventDefault()
      release?.()
    }

    // On the word touched, not on `element`: the next line takes it out of the page mid-drag, and
    // a touch keeps going to where it started.
    target.addEventListener("touchmove", handleTouchMove, { passive: false })
    target.addEventListener("touchend", handleTouchEnd)
    target.addEventListener("touchcancel", handleTouchEnd)
    release = () => {
      release = null
      clearTimeout(hold)
      target.removeEventListener("touchmove", handleTouchMove)
      target.removeEventListener("touchend", handleTouchEnd)
      target.removeEventListener("touchcancel", handleTouchEnd)
      if (dragging) onEnd()
    }
  }

  // A browser asks a listener about scrolling only where one is in place before the touch.
  const claimTouchMoves = () => {}
  element.addEventListener("touchstart", handleTouchStart, { passive: true, signal })
  element.addEventListener("touchmove", claimTouchMoves, { passive: false, signal })
  return () => {
    release?.()
    controller.abort()
  }
}
