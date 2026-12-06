import type { AnimatedIconDef } from "./engine"
import { isIconPlaying, playIcon, sinceIconPlayed } from "./engine"

/**
 * Looking for a setting, the pointer sweeps across many rows. Playing on every row it enters
 * set half the sidebar moving at once, so an icon waits until the pointer comes to rest on its
 * control: no further than JITTER_PX for REST_MS.
 */
const REST_MS = 140
const JITTER_PX = 3
/** Coming back to the same control within this time doesn't play it again. */
const REPLAY_AFTER_MS = 2000
/** A click that follows the hover which just played the icon doesn't play it a second time. */
const JUST_PLAYED_MS = 700

/**
 * Plays `def` on `svg` when the pointer rests on `control` (once per visit), when `control`
 * gets keyboard focus, and when it gains `data-active` (a link, a shortcut or the command
 * palette opened its page). Returns the cleanup.
 */
export function playOnRestOrActivation(
  control: HTMLElement,
  svg: SVGSVGElement,
  def: AnimatedIconDef,
) {
  let anchor: { x: number; y: number } | null = null
  let restTimer: ReturnType<typeof setTimeout> | undefined
  let playedThisVisit = false
  let wasActive = control.hasAttribute("data-active")

  const onRest = () => {
    if (playedThisVisit) return
    playedThisVisit = true
    if (sinceIconPlayed(svg) >= REPLAY_AFTER_MS) playIcon(svg, def)
  }
  const onEnter = () => {
    playedThisVisit = false
    anchor = null
  }
  const onMove = (event: PointerEvent) => {
    if (anchor && Math.hypot(event.clientX - anchor.x, event.clientY - anchor.y) <= JITTER_PX)
      return
    anchor = { x: event.clientX, y: event.clientY }
    clearTimeout(restTimer)
    restTimer = setTimeout(onRest, REST_MS)
  }
  const onLeave = () => {
    clearTimeout(restTimer)
    anchor = null
  }
  // Keyboard focus moves one control at a time, so it needs no rest.
  const onFocus = () => {
    if (control.matches(":focus-visible")) playIcon(svg, def)
  }
  const activeObserver = new MutationObserver(() => {
    const active = control.hasAttribute("data-active")
    if (active && !wasActive && !isIconPlaying(svg) && sinceIconPlayed(svg) >= JUST_PLAYED_MS)
      playIcon(svg, def)
    wasActive = active
  })

  control.addEventListener("pointerenter", onEnter)
  control.addEventListener("pointermove", onMove)
  control.addEventListener("pointerleave", onLeave)
  control.addEventListener("focus", onFocus)
  activeObserver.observe(control, { attributes: true, attributeFilter: ["data-active"] })

  return () => {
    clearTimeout(restTimer)
    control.removeEventListener("pointerenter", onEnter)
    control.removeEventListener("pointermove", onMove)
    control.removeEventListener("pointerleave", onLeave)
    control.removeEventListener("focus", onFocus)
    activeObserver.disconnect()
  }
}
