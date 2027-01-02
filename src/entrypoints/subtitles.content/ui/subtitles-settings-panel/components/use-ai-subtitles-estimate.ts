import { useAtomValue } from "jotai"
import { useEffect, useState } from "react"
import {
  estimateAiSubtitlesWaitSec,
  formatAiSubtitlesEstimate,
} from "@/utils/subtitles/ai/wait-estimate"
import { adPlayingAtom, subtitlesSettingsPanelOpenAtom } from "../../../atoms"
import { useSubtitlesUI } from "../../subtitles-ui-context"
import { useVideoDurationSec } from "../../use-video-duration-sec"

/** The answer to "would the request turn this video away?" for one video at one length. */
interface RefusalCheck {
  video: HTMLVideoElement | null
  durationSec: number
  refused: boolean
}

/**
 * How long AI subtitles would take for the video playing now, such as "~2 min".
 * Null while the length is unknown (no metadata yet), during an ad (the length
 * is the ad's), and for a video the request turns away: a live stream, an X
 * broadcast still live (its length is finite and grows), a YouTube live
 * stream's replay, or a private YouTube video. Until the platform's live and
 * private checks answer, also null, so a wait never shows for a video the
 * click then refuses.
 */
export function useAiSubtitlesEstimate(): string | null {
  const { platform, getVideoElement, isLiveContent, isPrivateVideo } = useSubtitlesUI()
  // The panel in the player stays mounted while closed, so the video is watched only while it is
  // open.
  const panelOpen = useAtomValue(subtitlesSettingsPanelOpenAtom)
  const adPlaying = useAtomValue(adPlayingAtom)
  const durationSec = useVideoDurationSec(panelOpen)
  const [refusalCheck, setRefusalCheck] = useState<RefusalCheck | null>(null)

  // Asked again for each video and length: an X broadcast still live grows, so a check made at
  // another length may be about another video.
  useEffect(() => {
    if (!panelOpen) {
      return undefined
    }
    let current = true
    const video = getVideoElement()
    // The click asks again and says why; until then, a failed check hides no estimate.
    void Promise.all([
      isLiveContent().catch(() => false),
      isPrivateVideo().catch(() => false),
    ]).then(([live, privateVideo]) => {
      if (current) {
        setRefusalCheck({ video, durationSec, refused: live || privateVideo })
      }
    })
    return () => {
      current = false
    }
  }, [panelOpen, durationSec, getVideoElement, isLiveContent, isPrivateVideo])

  const knownNotRefused =
    refusalCheck !== null &&
    !refusalCheck.refused &&
    refusalCheck.video === getVideoElement() &&
    Object.is(refusalCheck.durationSec, durationSec)
  if (adPlaying || !knownNotRefused) {
    return null
  }
  const estimateSec = estimateAiSubtitlesWaitSec(platform, durationSec)
  return estimateSec === null ? null : formatAiSubtitlesEstimate(estimateSec)
}
