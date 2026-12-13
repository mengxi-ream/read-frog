import { useAtomValue } from "jotai"
import { useCallback, useSyncExternalStore } from "react"
import {
  estimateAiSubtitlesWaitSec,
  formatAiSubtitlesEstimate,
} from "@/utils/subtitles/ai/wait-estimate"
import { subtitlesSettingsPanelOpenAtom } from "../../../atoms"
import { useSubtitlesUI } from "../../subtitles-ui-context"

/**
 * How long AI subtitles would take for the video playing now, such as "~2 min",
 * from the same length the request would claim. Null while the length is
 * unknown (no metadata yet) or endless (a live stream).
 */
export function useAiSubtitlesEstimate(): string | null {
  const { platform, getVideoElement } = useSubtitlesUI()
  const panelOpen = useAtomValue(subtitlesSettingsPanelOpenAtom)

  // The panel stays mounted while closed, so each opening reads the video playing then:
  // an X timeline or a Bilibili part switch can put another one in its place.
  const subscribe = useCallback(
    (onChange: () => void) => {
      const video = panelOpen ? getVideoElement() : null
      video?.addEventListener("durationchange", onChange)
      return () => video?.removeEventListener("durationchange", onChange)
    },
    [getVideoElement, panelOpen],
  )
  const durationSec = useSyncExternalStore(
    subscribe,
    () => getVideoElement()?.duration ?? Number.NaN,
  )

  const estimateSec = estimateAiSubtitlesWaitSec(platform, durationSec)
  return estimateSec === null ? null : formatAiSubtitlesEstimate(estimateSec)
}
