import { useCallback, useSyncExternalStore } from "react"
import { useSubtitlesUI } from "./subtitles-ui-context"

/**
 * The playing video's length in seconds, NaN before its metadata loads, kept current while
 * `watching`. On YouTube the same video element plays the ads, so during one this is the ad's.
 */
export function useVideoDurationSec(watching: boolean): number {
  const { getVideoElement } = useSubtitlesUI()

  // Each start of watching reads the video playing then: an X timeline or a Bilibili part
  // switch can put another one in its place.
  const subscribe = useCallback(
    (onChange: () => void) => {
      const video = watching ? getVideoElement() : null
      video?.addEventListener("durationchange", onChange)
      return () => video?.removeEventListener("durationchange", onChange)
    },
    [getVideoElement, watching],
  )
  return useSyncExternalStore(subscribe, () => getVideoElement()?.duration ?? Number.NaN)
}
