import type {
  ExperimentVariant,
  SubtitleDailyStatsCount,
  SubtitleDailyStatsCounts,
} from "@/types/analytics"
import { z } from "zod"
import { storage } from "#imports"
import { EXPERIMENT_VARIANTS, SUBTITLE_DAILY_STATS_COUNTS } from "@/types/analytics"
import {
  ANALYTICS_EXPERIMENT_EXPOSED_EVENT,
  ANALYTICS_SUBTITLE_DAILY_STATS_EVENT,
} from "@/utils/constants/analytics"
import {
  assignSubtitlePositionVariant,
  hasSubtitlePositionExperimentEnded,
  SUBTITLE_POSITION_EXPERIMENT,
} from "@/utils/experiments/subtitle-position"
import { createLogger } from "@/utils/logging/logger"
import { onMessage } from "@/utils/message"
import {
  captureExperimentEventInBackground,
  getAnalyticsInstallId,
  isAnalyticsEnabled,
} from "./analytics"
import { getFeatureUsageDay } from "./analytics-feature-cache"
import {
  isExtensionExperimentRunning,
  readExtensionExperimentAnswer,
} from "./extension-experiments"

const log = createLogger("background/subtitle-position-experiment")

/**
 * The background's half of the subtitle-position experiment
 * (utils/experiments/subtitle-position.ts): which arm a video's subtitles get, the one
 * exposure event, and the daily use counts. Only an install with analytics on takes part.
 * With analytics off our API is never asked, its videos get no arm (null: the subtitles
 * stay as they were, as in control), and nothing is sent.
 */

/** Each experiment an install has been exposed to, with its arm. Local storage. */
const EXPOSURES_STORAGE_KEY = "local:experimentExposures"

/** The day's counts so far, until the day after sends them. Local storage. */
const DAILY_STATS_STORAGE_KEY = "local:subtitleDailyStats"

/** No message adds more than this to one count: anything above is a bug, not use. */
const MAX_COUNT_PER_REPORT = 24 * 60 * 60

const exposuresSchema = z.record(z.string(), z.enum(EXPERIMENT_VARIANTS))

const countsSchema = z.object(
  Object.fromEntries(SUBTITLE_DAILY_STATS_COUNTS.map((count) => [count, z.number()])) as Record<
    SubtitleDailyStatsCount,
    z.ZodNumber
  >,
)

const dailyStatsSchema = z.object({
  /** The day the counts are for, as `analytics-feature-cache` names days. */
  day: z.string(),
  counts: countsSchema,
  /** When the day's last counts came in, in ms: the time the day's event is sent with. */
  lastReportedAt: z.number().optional(),
})

type DailyStats = z.infer<typeof dailyStatsSchema>

let pendingChange: Promise<unknown> = Promise.resolve()

/** One change at a time, so two tabs reporting together neither double an exposure nor lose counts. */
function serially<T>(task: () => Promise<T>): Promise<T> {
  const run = pendingChange.then(task)
  pendingChange = run.catch(() => undefined)
  return run
}

async function readExposures(): Promise<Record<string, ExperimentVariant>> {
  const parsed = exposuresSchema.safeParse(await storage.getItem(EXPOSURES_STORAGE_KEY))
  return parsed.success ? parsed.data : {}
}

async function readDailyStats(): Promise<DailyStats | null> {
  const parsed = dailyStatsSchema.safeParse(await storage.getItem(DAILY_STATS_STORAGE_KEY))
  return parsed.success ? parsed.data : null
}

async function getVariant(): Promise<ExperimentVariant> {
  return assignSubtitlePositionVariant(await getAnalyticsInstallId())
}

/**
 * The arm for a video whose subtitles just came on in the lower half of a YouTube watch
 * page, or null when the experiment doesn't take it and the subtitles stay as they were:
 * analytics is off, the experiment has ended or isn't running, or the API has never
 * answered (in time). The content script asks only for subtitles the experiment covers.
 */
export async function getSubtitlePositionVariant(
  now: () => number = Date.now,
): Promise<ExperimentVariant | null> {
  if (hasSubtitlePositionExperimentEnded(now()) || !(await isAnalyticsEnabled())) {
    return null
  }
  if ((await isExtensionExperimentRunning(SUBTITLE_POSITION_EXPERIMENT, now)) !== true) {
    return null
  }
  return getVariant()
}

/**
 * Records that this install saw its arm: subtitles shown in the experiment's place, placed
 * by its arm's rule. The first time sends `experiment_exposed`; every later time does
 * nothing. From here on its days of subtitle use are counted.
 */
export function recordSubtitlePositionExposure(now: () => number = Date.now): Promise<void> {
  return serially(async () => {
    if (hasSubtitlePositionExperimentEnded(now()) || !(await isAnalyticsEnabled())) {
      return
    }
    if ((await readExtensionExperimentAnswer(SUBTITLE_POSITION_EXPERIMENT)) !== true) {
      return
    }
    const exposures = await readExposures()
    if (exposures[SUBTITLE_POSITION_EXPERIMENT]) {
      return
    }
    const variant = await getVariant()
    // Written first: an install is exposed at most once, even if the capture fails.
    await storage.setItem(EXPOSURES_STORAGE_KEY, {
      ...exposures,
      [SUBTITLE_POSITION_EXPERIMENT]: variant,
    })
    await captureExperimentEventInBackground({
      event: ANALYTICS_EXPERIMENT_EXPOSED_EVENT,
      properties: {
        experiment: SUBTITLE_POSITION_EXPERIMENT,
        variant,
        "$feature/subtitle-position": variant,
      },
    })
  })
}

/**
 * The known counts in a report from a content script, each a whole number from 0 up, or
 * null when it adds nothing. A content script of another version may send counts this
 * one doesn't know; those are dropped.
 */
export function normalizeSubtitleDailyStatsReport(
  report: unknown,
): Partial<SubtitleDailyStatsCounts> | null {
  if (typeof report !== "object" || report === null) {
    return null
  }
  const counts: Partial<SubtitleDailyStatsCounts> = {}
  for (const count of SUBTITLE_DAILY_STATS_COUNTS) {
    const value = (report as Record<string, unknown>)[count]
    if (typeof value === "number" && Number.isInteger(value) && value > 0) {
      counts[count] = Math.min(value, MAX_COUNT_PER_REPORT)
    }
  }
  return Object.keys(counts).length > 0 ? counts : null
}

function emptyCounts(): SubtitleDailyStatsCounts {
  return Object.fromEntries(
    SUBTITLE_DAILY_STATS_COUNTS.map((count) => [count, 0]),
  ) as SubtitleDailyStatsCounts
}

/**
 * Sends a past day's counts once: they are cleared first, so a day can't go out twice. They
 * go out a day or more late, so the event names its day and carries the time of the day's
 * last counts, rather than landing on the day it happens to be sent.
 */
async function sendDailyStats(stats: DailyStats, now: () => number): Promise<void> {
  await storage.removeItem(DAILY_STATS_STORAGE_KEY)
  if (!(await isAnalyticsEnabled())) {
    return
  }
  const variant = await getVariant()
  await captureExperimentEventInBackground({
    event: ANALYTICS_SUBTITLE_DAILY_STATS_EVENT,
    properties: {
      variant,
      "$feature/subtitle-position": variant,
      day: stats.day,
      ...stats.counts,
    },
    timestamp: new Date(stats.lastReportedAt ?? now()),
  })
}

/**
 * Adds a content script's counts to today's. Only an exposed install with analytics on
 * keeps counts. When the stored counts are from an earlier day, they are sent first.
 */
export function recordSubtitleDailyStats(
  report: unknown,
  now: () => number = Date.now,
): Promise<void> {
  return serially(async () => {
    const counts = normalizeSubtitleDailyStatsReport(report)
    if (!counts || !(await isAnalyticsEnabled())) {
      return
    }
    if (!(await readExposures())[SUBTITLE_POSITION_EXPERIMENT]) {
      return
    }
    const today = getFeatureUsageDay(new Date(now()))
    let stats = await readDailyStats()
    if (stats && stats.day !== today) {
      await sendDailyStats(stats, now)
      stats = null
    }
    const total = stats?.counts ?? emptyCounts()
    for (const [count, value] of Object.entries(counts) as [SubtitleDailyStatsCount, number][]) {
      total[count] += value
    }
    await storage.setItem<DailyStats>(DAILY_STATS_STORAGE_KEY, {
      day: today,
      counts: total,
      lastReportedAt: now(),
    })
  })
}

/**
 * Sends the counts of a day that has ended. Run when the service worker starts, so the
 * first wake of the day after sends them; it asks our API nothing.
 */
export function flushSubtitleDailyStats(now: () => number = Date.now): Promise<void> {
  return serially(async () => {
    const stats = await readDailyStats()
    if (stats && stats.day !== getFeatureUsageDay(new Date(now()))) {
      await sendDailyStats(stats, now)
    }
  })
}

export function setupSubtitlePositionExperimentHandlers(): void {
  onMessage("getSubtitlePositionVariant", () => getSubtitlePositionVariant())
  onMessage("reportSubtitlePositionExposure", () => recordSubtitlePositionExposure())
  onMessage("recordSubtitleDailyStats", ({ data }) => recordSubtitleDailyStats(data))
  void flushSubtitleDailyStats().catch((error: unknown) => {
    log.warn("Could not send the last day's subtitle counts", { error })
  })
}
