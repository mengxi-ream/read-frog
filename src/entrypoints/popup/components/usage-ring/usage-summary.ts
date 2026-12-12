import type { VideoTranscriptUsage } from "@read-frog/api-contract"
import type { HostedAiStatus } from "@/utils/hosted-ai/types"
import { getAiSubtitlesPools, getPoolRemainingPercent } from "@/components/usage/ai-subtitles-usage"
import { getRemainingPercent } from "@/components/usage/built-in-ai-usage"
import { getHostedAiPools } from "@/utils/hosted-ai/status"

/**
 * What the popup's usage ring knows about one kind of quota: still loading, a share left,
 * not part of the account's plan, or unreadable (the request failed).
 */
export type UsageReading =
  | { state: "pending" }
  | { state: "remaining"; percent: number }
  | { state: "upgrade" }
  | { state: "unavailable" }

/**
 * Built-in AI's share left, read from the pool the plan refills (the weekly one). A one-time
 * pool (a gift, a support credit) is extra on top: it shows in the usage panel, never in the
 * ring. A status with only one-time pools is read from the first.
 */
export function readBuiltInAiUsage({
  status,
  isPending,
  isError,
}: {
  status: HostedAiStatus | undefined
  isPending: boolean
  isError: boolean
}): UsageReading {
  if (isPending) return { state: "pending" }
  if (isError) return { state: "unavailable" }
  const pools = getHostedAiPools(status)
  const pool = pools.find((candidate) => candidate.periodKind !== "once") ?? pools[0]
  if (!pool) return { state: "unavailable" }
  return { state: "remaining", percent: getRemainingPercent(pool.usedPercent) }
}

/**
 * AI subtitles' share left, read from the monthly subscription pool rather than the launch gift,
 * for the same reason as Built-in AI's one-time pools. Usage with no subscription pool is read
 * from the first. A free account (plan "free", or a pre-launch server's 403) has no subtitles
 * quota to show.
 */
export function readAiSubtitlesUsage({
  data,
  isPending,
  isError,
  status,
}: {
  data: VideoTranscriptUsage | undefined
  isPending: boolean
  isError: boolean
  status: number | null
}): UsageReading {
  if (isPending) return { state: "pending" }
  if (status === 403 || data?.plan === "free") return { state: "upgrade" }
  if (isError || !data) return { state: "unavailable" }
  const pools = getAiSubtitlesPools(data)
  const pool = pools.find((candidate) => candidate.id === "subscription") ?? pools[0]
  if (!pool) return { state: "unavailable" }
  return { state: "remaining", percent: getPoolRemainingPercent(pool) }
}

/** The ring's one number: the smallest share left among the readings that have one. */
export function getRingPercent(readings: UsageReading[]): number | null {
  let lowest: number | null = null
  for (const reading of readings) {
    if (reading.state === "remaining" && (lowest === null || reading.percent < lowest)) {
      lowest = reading.percent
    }
  }
  return lowest
}
