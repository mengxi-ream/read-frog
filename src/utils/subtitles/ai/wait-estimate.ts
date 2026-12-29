import type { SubtitlesPlatform } from "@/types/config/subtitles"
import { i18n } from "@/utils/i18n"

/**
 * How long a transcription takes on one platform, as a straight line in the
 * video's length: `baseSec + secPerVideoMinute × minutes`. Each line is the
 * time 9 in 10 production jobs finished within (quantile regression at 0.9 on
 * the server's transcription logs, Nov 29 – Dec 13, 2026), so most readers get
 * their subtitles before the time they were told. Refit them from the worker's
 * Grafana logs when the audio sources change.
 */
interface WaitLine {
  baseSec: number
  secPerVideoMinute: number
}

/**
 * YouTube's audio comes from a converter that sends a large MP3 slowly, so it
 * grows with length. X's audio stream is small, so speech recognition is most
 * of its wait.
 */
const YOUTUBE_LINE: WaitLine = { baseSec: 27.5, secPerVideoMinute: 4.25 }
const XCOM_LINE: WaitLine = { baseSec: 8, secPerVideoMinute: 1.15 }

const SLOW_WAIT_LINES: Partial<Record<SubtitlesPlatform, WaitLine>> = {
  youtube: YOUTUBE_LINE,
  xcom: XCOM_LINE,
  // Too few jobs for a line of its own; its audio stream is as small as X's.
  bilibili: XCOM_LINE,
}

/** A platform with no line yet gets the slowest one known. */
const FALLBACK_LINE = YOUTUBE_LINE

/** Seconds the reader should expect to wait, or null when the video's length is not known yet or never ends. */
export function estimateAiSubtitlesWaitSec(
  platform: SubtitlesPlatform,
  durationSec: number,
): number | null {
  if (!Number.isFinite(durationSec) || durationSec <= 0) {
    return null
  }
  const { baseSec, secPerVideoMinute } = SLOW_WAIT_LINES[platform] ?? FALLBACK_LINE
  return baseSec + secPerVideoMinute * (durationSec / 60)
}

export type WaitAmount = { unit: "seconds"; seconds: number } | { unit: "minutes"; minutes: number }

/** Under a minute the wait is said in seconds: "< 1 min" reads as a minute even when it is ten seconds. */
const SECOND_STEPS = [10, 15, 20, 30, 45] as const

/** Rounds a wait to a step a reader takes in at a glance: up to the next step under a minute, to the nearest minute above. */
export function roundWait(sec: number): WaitAmount {
  const step = SECOND_STEPS.find((seconds) => sec <= seconds)
  if (step !== undefined) {
    return { unit: "seconds", seconds: step }
  }
  return { unit: "minutes", minutes: Math.max(1, Math.round(sec / 60)) }
}

/** At most this long, a wait is over before a number could be read, so the player gives none. */
const SHORT_WAIT_SEC = 15

/** The last stretch before the expected end. */
const ALMOST_READY_SEC = 15

export type AiSubtitlesWaitPhase =
  | { kind: "working" }
  | { kind: "remaining"; amount: WaitAmount }
  | { kind: "almostReady" }
  | { kind: "late" }

/** What the player says while the reader waits: counts down from the estimate, then owns up to running late. */
export function aiSubtitlesWaitPhase({
  estimateSec,
  elapsedSec,
}: {
  estimateSec: number
  elapsedSec: number
}): AiSubtitlesWaitPhase {
  const remainingSec = estimateSec - elapsedSec
  if (remainingSec <= 0) {
    return { kind: "late" }
  }
  if (estimateSec <= SHORT_WAIT_SEC) {
    return { kind: "working" }
  }
  if (remainingSec <= ALMOST_READY_SEC) {
    return { kind: "almostReady" }
  }
  return { kind: "remaining", amount: roundWait(remainingSec) }
}

export function formatAiSubtitlesWaitMessage(phase: AiSubtitlesWaitPhase): string {
  if (phase.kind === "working") {
    return i18n.t("subtitles.loadingAiSubtitles")
  }
  if (phase.kind === "almostReady") {
    return i18n.t("subtitles.aiSubtitlesWait.almostReady")
  }
  if (phase.kind === "late") {
    return i18n.t("subtitles.aiSubtitlesWait.longerThanUsual")
  }
  return phase.amount.unit === "seconds"
    ? i18n.t("subtitles.aiSubtitlesWait.aboutSeconds", [phase.amount.seconds])
    : i18n.t("subtitles.aiSubtitlesWait.aboutMinutes", [phase.amount.minutes])
}

/** The estimate shown before the reader asks, such as "~10 s" or "~2 min". */
export function formatAiSubtitlesEstimate(estimateSec: number): string {
  const amount = roundWait(estimateSec)
  return amount.unit === "seconds"
    ? i18n.t("subtitles.aiSubtitlesEstimate.seconds", [amount.seconds])
    : i18n.t("subtitles.aiSubtitlesEstimate.minutes", [amount.minutes])
}
