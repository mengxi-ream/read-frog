import { useEffect, useState } from "react"

/** How long a page must have been on screen, in all, before a card may show on it. */
export const SETTLE_VISIBLE_MS = 10_000

/** A key pressed this recently means someone is typing. */
export const TYPING_PAUSE_MS = 3_000

const TICK_MS = 500

/**
 * Turns true once someone has settled on the page, and stays true: the page has been on
 * screen for 10 seconds in all and they have scrolled or clicked on it; and at that moment
 * they are not typing, nothing is selected (which would have the selection toolbar up),
 * nothing is fullscreen, and the pointer is not over `isAvoided`, where the card would go.
 * Checked twice a second while `active`.
 */
export function useUserSettled(
  active: boolean,
  isAvoided: (x: number, y: number) => boolean,
): boolean {
  const [settled, setSettled] = useState(false)

  useEffect(() => {
    if (!active || settled) {
      return undefined
    }

    let visibleMs = 0
    let interacted = false
    let lastKeyAt = Number.NEGATIVE_INFINITY
    let pointer: { x: number; y: number } | null = null

    const onInteract = () => {
      interacted = true
    }
    const onKeyDown = () => {
      lastKeyAt = Date.now()
    }
    // A pointer that hasn't moved since these listeners came sends no pointermove: a wheel or
    // trackpad scroll and a click are what say where it is.
    const onPointerAt = (event: MouseEvent) => {
      pointer = { x: event.clientX, y: event.clientY }
    }
    const onPointerDown = (event: PointerEvent) => {
      onInteract()
      onPointerAt(event)
    }

    // Capture: a scroll inside the page's own scroll box doesn't bubble, and a page may
    // stop a click or key from reaching the window.
    const options = { capture: true, passive: true } as const
    window.addEventListener("scroll", onInteract, options)
    window.addEventListener("pointerdown", onPointerDown, options)
    window.addEventListener("keydown", onKeyDown, options)
    window.addEventListener("pointermove", onPointerAt, options)
    window.addEventListener("wheel", onPointerAt, options)

    const timer = setInterval(() => {
      if (document.visibilityState !== "visible") {
        return
      }
      visibleMs += TICK_MS
      if (
        visibleMs >= SETTLE_VISIBLE_MS &&
        interacted &&
        Date.now() - lastKeyAt >= TYPING_PAUSE_MS &&
        !document.fullscreenElement &&
        window.getSelection()?.isCollapsed !== false &&
        !(pointer && isAvoided(pointer.x, pointer.y))
      ) {
        setSettled(true)
      }
    }, TICK_MS)

    return () => {
      clearInterval(timer)
      window.removeEventListener("scroll", onInteract, options)
      window.removeEventListener("pointerdown", onPointerDown, options)
      window.removeEventListener("keydown", onKeyDown, options)
      window.removeEventListener("pointermove", onPointerAt, options)
      window.removeEventListener("wheel", onPointerAt, options)
    }
  }, [active, settled, isAvoided])

  return settled
}
