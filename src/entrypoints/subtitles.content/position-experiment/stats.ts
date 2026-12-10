import type { SubtitleDailyStatsCount, SubtitleDailyStatsCounts } from "@/types/analytics"
import { createLogger } from "@/utils/logging/logger"
import { sendMessage } from "@/utils/message"
import { subtitlesStore } from "../atoms"
import { currentSubtitlePositionSessionAtom } from "./atoms"

const log = createLogger("subtitles.content/position-experiment")

/** Each use is one; watch time is added up separately and sent in whole seconds. */
export type CountedSubtitleUse = Exclude<SubtitleDailyStatsCount, "watch_seconds">

let pendingCounts: Partial<SubtitleDailyStatsCounts> = {}
let pendingWatchMs = 0

/**
 * Whether use counts now: only once this video's subtitles have shown under their arm's
 * rule, which also means analytics is on and the experiment running
 * (use-subtitle-position-experiment.ts).
 */
function isCounting(): boolean {
  return subtitlesStore.get(currentSubtitlePositionSessionAtom)?.exposed === true
}

/** Counts one use toward today's `subtitle_daily_stats`, when this video's use counts. */
export function countSubtitleUse(use: CountedSubtitleUse): void {
  if (!isCounting()) {
    return
  }
  pendingCounts[use] = (pendingCounts[use] ?? 0) + 1
}

/** Adds time the video played with our subtitles on, when this video's use counts. */
export function addSubtitleWatchTime(ms: number): void {
  if (!isCounting() || !(ms > 0)) {
    return
  }
  pendingWatchMs += ms
}

/**
 * Hands what was counted since the last time to the background, which adds it to the day's
 * counts. Part of a second watched stays for the next time.
 */
export function flushSubtitleUse(): void {
  const watchSeconds = Math.floor(pendingWatchMs / 1000)
  pendingWatchMs -= watchSeconds * 1000
  const report: Partial<SubtitleDailyStatsCounts> = {
    ...pendingCounts,
    ...(watchSeconds > 0 ? { watch_seconds: watchSeconds } : {}),
  }
  pendingCounts = {}
  if (Object.keys(report).length === 0) {
    return
  }
  void sendMessage("recordSubtitleDailyStats", report).catch((error: unknown) => {
    log.warn("Could not hand over the subtitle use counts", { error })
  })
}
