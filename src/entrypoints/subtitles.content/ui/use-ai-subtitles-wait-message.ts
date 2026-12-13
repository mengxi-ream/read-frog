import { useAtomValue } from "jotai"
import { useEffect, useState } from "react"
import {
  aiSubtitlesWaitPhase,
  estimateAiSubtitlesWaitSec,
  formatAiSubtitlesWaitMessage,
} from "@/utils/subtitles/ai/wait-estimate"
import { aiSubtitlesWaitAtom } from "../atoms"
import { useSubtitlesUI } from "./subtitles-ui-context"
import { useVideoDurationSec } from "./use-video-duration-sec"

/** Often enough for the words to keep up with their own rounding, without redrawing the player every second. */
const RECOUNT_MS = 5_000

/**
 * The loading message while an AI transcription runs: how long is left, by the
 * estimate for this platform and video length. Undefined when the player is
 * not loading or nothing is being transcribed, so the scheduler's own message shows.
 *
 * The length is the player's now, not the one the request claimed: a request
 * made during a YouTube ad claims the ad's, and the player hides this message
 * until the ad is over, when the video element has the video's own.
 */
export function useAiSubtitlesWaitMessage(loading: boolean): string | undefined {
  const wait = useAtomValue(aiSubtitlesWaitAtom)
  const { platform } = useSubtitlesUI()
  const activeWait = loading ? wait : null
  const durationSec = useVideoDurationSec(activeWait !== null)
  const [now, setNow] = useState(Date.now)

  useEffect(() => {
    if (!activeWait) {
      return undefined
    }
    const recount = () => setNow(Date.now())
    // A wait that started after the last recount would otherwise begin from an old clock.
    const startTimeoutId = setTimeout(recount, 0)
    const intervalId = setInterval(recount, RECOUNT_MS)
    return () => {
      clearTimeout(startTimeoutId)
      clearInterval(intervalId)
    }
  }, [activeWait])

  if (!activeWait) {
    return undefined
  }
  const estimateSec = estimateAiSubtitlesWaitSec(platform, durationSec)
  if (estimateSec === null) {
    return undefined
  }
  const elapsedSec = Math.max(0, (now - activeWait.startedAt) / 1000)
  return formatAiSubtitlesWaitMessage(aiSubtitlesWaitPhase({ estimateSec, elapsedSec }))
}
