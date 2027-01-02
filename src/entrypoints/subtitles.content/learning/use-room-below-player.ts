import { use, useCallback, useSyncExternalStore } from "react"
import { getContainingShadowRoot } from "@/utils/host/dom/node"
import { ShadowWrapperContext } from "@/utils/react-shadow-host/create-shadow-host"
import { useSubtitlesUI } from "../ui/subtitles-ui-context"

/** Any less, as in fullscreen or over a keyboard, and reading the window matters more. */
const LEAST_ROOM_PX = 320

/** The bottom of what is seen of the page: the keyboard covers it in Edge without a resize. */
function getSeenBottom(): number {
  const viewport = window.visualViewport
  // Zoomed in, the visual viewport is small for another reason.
  return viewport && Math.abs(viewport.scale - 1) < 0.01
    ? viewport.offsetTop + viewport.height
    : window.innerHeight
}

/**
 * How tall a window that comes up from the bottom of a phone can be without covering the player,
 * in px. Undefined with too little room for that, with the player scrolled away, and on other
 * players.
 */
export function useRoomBelowPlayer(): number | undefined {
  const { phonePlayer } = useSubtitlesUI()
  const subtitlesRoot = use(ShadowWrapperContext)
  const player =
    phonePlayer && subtitlesRoot
      ? (getContainingShadowRoot(subtitlesRoot)?.host.parentElement ?? null)
      : null

  const subscribe = useCallback(
    (onChange: () => void) => {
      if (!player) return () => {}
      const observer = new ResizeObserver(onChange)
      observer.observe(player)
      window.addEventListener("resize", onChange)
      window.addEventListener("scroll", onChange, { passive: true })
      window.visualViewport?.addEventListener("resize", onChange)
      return () => {
        observer.disconnect()
        window.removeEventListener("resize", onChange)
        window.removeEventListener("scroll", onChange)
        window.visualViewport?.removeEventListener("resize", onChange)
      }
    },
    [player],
  )

  return useSyncExternalStore(subscribe, () => {
    if (!player) return undefined
    const { bottom } = player.getBoundingClientRect()
    const room = Math.floor(getSeenBottom() - bottom)
    return bottom > 0 && room >= LEAST_ROOM_PX ? room : undefined
  })
}
