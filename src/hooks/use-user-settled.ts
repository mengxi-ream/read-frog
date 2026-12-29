import { useEffect, useState } from "react"

/** How long a page must have been on screen, in all, before a card may show on it. */
export const SETTLE_VISIBLE_MS = 10_000

/** A key pressed this recently means someone is typing. */
export const TYPING_PAUSE_MS = 3_000

const TICK_MS = 500

/** Someone reading where the window does not hear it: in a frame of the page. */
export interface ActivityElsewhere {
  /**
   * Where the pointer was last seen there, in this window's viewport; `null`
   * when none is seen there, and the window keeps what it knows.
   */
  pointer: { x: number; y: number } | null
  /** Whether text is selected there, which would have the selection toolbar up. */
  selecting: boolean
  /** Whether they pressed, scrolled or typed there, not only moved the pointer. */
  interacted: boolean
}

export type SubscribeActivityElsewhere = (
  listener: (activity: ActivityElsewhere) => void,
) => () => void

/**
 * Turns true once someone has settled on the page, and stays true: the page has been on
 * screen for 10 seconds in all and they have scrolled or clicked on it; and at that moment
 * they are not typing, nothing is selected (which would have the selection toolbar up),
 * nothing is fullscreen, and the pointer is not over `isAvoided`, where the card would go.
 * Checked twice a second while `active`.
 *
 * `elsewhere` tells of reading in frames of the page, which the window's own listeners
 * never hear, as in the book of the ebook reader: a press, scroll or key there counts as
 * scrolling or clicking on the page, a pointer moved there as one moved on the page, and a
 * selection there as one on the page.
 *
 * `isWantedPage` says whether the page as it is now is one to settle on, asked at every check.
 * A single-page app changes its page without loading another, as from its sign-in page to a
 * chat. A check that finds it saying no starts the count over: the 10 seconds and the scroll
 * or click then count only from the next page it says yes to. A press that opens that page
 * before the next check, as a click on a chat in a list, is still the click there.
 */
export function useUserSettled(
  active: boolean,
  isAvoided: (x: number, y: number) => boolean,
  elsewhere?: SubscribeActivityElsewhere,
  isWantedPage?: () => boolean,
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
    let selectingElsewhere = false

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
    const unsubscribeElsewhere = elsewhere?.((activity) => {
      if (activity.interacted) interacted = true
      if (activity.pointer) pointer = activity.pointer
      selectingElsewhere = activity.selecting
    })

    const timer = setInterval(() => {
      if (isWantedPage && !isWantedPage()) {
        visibleMs = 0
        interacted = false
        return
      }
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
        !selectingElsewhere &&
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
      unsubscribeElsewhere?.()
    }
  }, [active, settled, isAvoided, elsewhere, isWantedPage])

  return settled
}
