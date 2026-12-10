import type { ExperimentVariant } from "@/types/analytics"
import { useAtomValue, useStore } from "jotai"
import { useEffect } from "react"
import { ANALYTICS_SURFACE } from "@/types/analytics"
import { createLogger } from "@/utils/logging/logger"
import { sendMessage } from "@/utils/message"
import { onNoteSaveCompleted } from "@/utils/note-save/analytics"
import {
  adPlayingAtom,
  currentVideoIdAtom,
  subtitlesPositionAtom,
  subtitlesShowContentAtom,
  subtitlesVisibleAtom,
} from "../atoms"
import { subtitlesHeldAtom, wordLookupAtom } from "../learning/atoms"
import { useSubtitlesUI } from "../ui/subtitles-ui-context"
import {
  currentSubtitlePositionSessionAtom,
  stableSubtitlePositionAtom,
  subtitlePositionSessionAtom,
} from "./atoms"
import { addSubtitleWatchTime, countSubtitleUse, flushSubtitleUse } from "./stats"

const log = createLogger("subtitles.content/position-experiment")

/**
 * How long a video waits for its arm before going on as before, uncounted. The background
 * waits at most 1.5 s on our API; the rest covers a service worker slow to wake.
 */
export const ARM_WAIT_MS = 2500

/** How often counted use goes to the background, besides when the page hides. */
export const FLUSH_INTERVAL_MS = 30_000

const WATCH_TICK_MS = 1000

/** A longer gap between ticks (a sleeping computer) adds no more than this. */
const MAX_WATCH_TICK_MS = 60_000

/** A pause the reader undoes within this looks like a click on a word that missed it. */
export const QUICK_RESUME_MS = 2000

async function askArm(): Promise<ExperimentVariant | null> {
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    return await Promise.race([
      sendMessage("getSubtitlePositionVariant"),
      new Promise<null>((resolve) => {
        timer = setTimeout(resolve, ARM_WAIT_MS, null)
      }),
    ])
  } catch (error) {
    log.warn("Could not read the subtitle-position arm", { error })
    return null
  } finally {
    clearTimeout(timer)
  }
}

/**
 * The content script's half of the subtitle-position experiment
 * (utils/experiments/subtitle-position.ts), for as long as the subtitles' UI is mounted:
 *
 * - When a video's subtitles first come on, settles its arm: the background's answer when
 *   these are subtitles the experiment covers (a YouTube watch page, the lower half), and
 *   none otherwise. The video keeps it until the next one.
 * - The first time the subtitles then show in the lower half under the arm's rule, the
 *   install is exposed and this video's use starts to count.
 * - While it counts: watch time, lookups, notes saved and quick pause-and-play here; drags,
 *   moves and controls shown in useVerticalDrag; turning off in SubtitlesStartRequests.
 */
export function useSubtitlePositionExperiment() {
  const { subtitlePositionExperiment = false, getVideoElement } = useSubtitlesUI()
  const store = useStore()
  const visible = useAtomValue(subtitlesVisibleAtom)
  const videoId = useAtomValue(currentVideoIdAtom)
  const { anchor } = useAtomValue(subtitlesPositionAtom)
  const session = useAtomValue(currentSubtitlePositionSessionAtom)
  const showContent = useAtomValue(subtitlesShowContentAtom)
  const stable = useAtomValue(stableSubtitlePositionAtom)

  useEffect(() => {
    if (!visible || !videoId || store.get(subtitlePositionSessionAtom)?.videoId === videoId) {
      return
    }
    // Asked only here, so the API hears nothing about other players, subtitles in the
    // upper half, or a service worker that just started.
    const covered = subtitlePositionExperiment && anchor === "bottom"
    store.set(subtitlePositionSessionAtom, {
      videoId,
      settled: !covered,
      variant: null,
      exposed: false,
    })
    if (!covered) {
      return
    }
    void askArm().then((variant) => {
      store.set(subtitlePositionSessionAtom, (current) =>
        current?.videoId === videoId && !current.settled
          ? { ...current, settled: true, variant }
          : current,
      )
    })
  }, [anchor, store, subtitlePositionExperiment, videoId, visible])

  // The test arm counts as shown only once it can keep the subtitles above the controls:
  // until their height is known, its subtitles are placed as in control.
  const exposureDue =
    session !== null &&
    session.variant !== null &&
    !session.exposed &&
    showContent &&
    anchor === "bottom" &&
    (session.variant === "control" || stable)

  useEffect(() => {
    if (!exposureDue) {
      return
    }
    store.set(subtitlePositionSessionAtom, (current) =>
      current ? { ...current, exposed: true } : current,
    )
    void sendMessage("reportSubtitlePositionExposure").catch((error: unknown) => {
      log.warn("Could not report the subtitle-position exposure", { error })
    })
  }, [exposureDue, store])

  const counting = session?.exposed === true

  useEffect(() => {
    if (!counting) {
      return undefined
    }

    // Watch time: the video playing with our subtitles on, whether or not a line is up.
    let lastTick = Date.now()
    const watchTimer = window.setInterval(() => {
      const now = Date.now()
      const elapsed = Math.min(now - lastTick, MAX_WATCH_TICK_MS)
      lastTick = now
      const video = getVideoElement()
      if (
        video &&
        !video.paused &&
        !video.ended &&
        store.get(subtitlesVisibleAtom) &&
        !store.get(adPlayingAtom)
      ) {
        addSubtitleWatchTime(elapsed)
      }
    }, WATCH_TICK_MS)

    // A lookup is a new word opened; closing one or clicking the same word again isn't.
    let lookup = store.get(wordLookupAtom)
    const stopLookups = store.sub(wordLookupAtom, () => {
      const next = store.get(wordLookupAtom)
      if (next && (next.cueStart !== lookup?.cueStart || next.index !== lookup?.index)) {
        countSubtitleUse("word_lookups")
      }
      lookup = next
    })

    const stopSaves = onNoteSaveCompleted((completion) => {
      if (completion.surface === ANALYTICS_SURFACE.VIDEO_SUBTITLES && !completion.failureReason) {
        countSubtitleUse("notes_saved")
      }
    })

    // Our own pauses (a lookup, or resting on the subtitles with pause-on-hover) hold the
    // subtitles, and the ones the ad or the end make aren't the reader's.
    let pausedAt: number | null = null
    const onPause = (event: Event) => {
      const video = getVideoElement()
      if (!video || event.target !== video) return
      const ours = video.ended || store.get(subtitlesHeldAtom) || store.get(adPlayingAtom)
      pausedAt = ours ? null : Date.now()
    }
    const onPlay = (event: Event) => {
      if (event.target !== getVideoElement()) return
      if (pausedAt !== null && Date.now() - pausedAt <= QUICK_RESUME_MS) {
        countSubtitleUse("quick_pause_resume")
      }
      pausedAt = null
    }
    // Media events don't bubble, so they are caught on their way down.
    document.addEventListener("pause", onPause, true)
    document.addEventListener("play", onPlay, true)

    const flushTimer = window.setInterval(flushSubtitleUse, FLUSH_INTERVAL_MS)
    const onVisibilityChange = () => {
      if (document.visibilityState === "hidden") flushSubtitleUse()
    }
    document.addEventListener("visibilitychange", onVisibilityChange)
    window.addEventListener("pagehide", flushSubtitleUse)

    return () => {
      window.clearInterval(watchTimer)
      window.clearInterval(flushTimer)
      stopLookups()
      stopSaves()
      document.removeEventListener("pause", onPause, true)
      document.removeEventListener("play", onPlay, true)
      document.removeEventListener("visibilitychange", onVisibilityChange)
      window.removeEventListener("pagehide", flushSubtitleUse)
      flushSubtitleUse()
    }
  }, [counting, getVideoElement, store])
}
