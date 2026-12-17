import type { VideoTranscriptUsage } from "@read-frog/api-contract"
import type { HostedAiStatus } from "@/utils/hosted-ai/types"
import { getAiSubtitlesPools, getPoolRemainingPercent } from "@/components/usage/ai-subtitles-usage"
import { getRemainingPercent } from "@/components/usage/built-in-ai-usage"
import { getHostedAiPools } from "@/utils/hosted-ai/status"

/**
 * A pool besides the plan's own that a share left was read from: the credit packs the account
 * bought, or credit it was given (a gift, a support credit, the subtitles launch gift).
 */
export type UsageReadingPool = "creditPack" | "bonus"

/**
 * What the popup's usage ring knows about one kind of quota: still loading, a share left,
 * not part of the account's plan, or unreadable (the request failed). A share left read from
 * a pool other than the plan's own names it (`pool`).
 */
export type UsageReading =
  | { state: "pending" }
  | { state: "remaining"; percent: number; pool?: UsageReadingPool }
  | { state: "upgrade" }
  | { state: "unavailable" }

function remaining(percent: number, pool?: UsageReadingPool): UsageReading {
  return { state: "remaining", percent, ...(pool ? { pool } : {}) }
}

/**
 * Built-in AI's share left, read from the pool calls draw on now: the one the plan refills
 * (the weekly one) until it is spent, then the first one-time pool with credit left, since the
 * server lists those in the order it draws on them. A spent weekly pool would otherwise read
 * as nothing left while a credit pack still pays. With nothing left anywhere, the weekly pool.
 *
 * A pool counts as spent once its share left rounds to 0%, not only at 100% used: the server
 * stops drawing on a pool whose remainder is less than a call reserves, so a pool can stay at
 * 99.9% used for good while calls are paid from the next one.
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
  const hasShareLeft = (usedPercent: number) => getRemainingPercent(usedPercent) > 0
  const planPool = pools.find((candidate) => candidate.periodKind !== "once")
  if (planPool && hasShareLeft(planPool.usedPercent)) {
    return remaining(getRemainingPercent(planPool.usedPercent))
  }
  const oneTime = pools.find(
    (candidate) => candidate.periodKind === "once" && hasShareLeft(candidate.usedPercent),
  )
  if (oneTime?.periodKind === "once") {
    return remaining(
      getRemainingPercent(oneTime.usedPercent),
      oneTime.source === "creditPack" ? "creditPack" : "bonus",
    )
  }
  const pool = planPool ?? pools[0]
  if (!pool) return { state: "unavailable" }
  return remaining(getRemainingPercent(pool.usedPercent))
}

/**
 * AI subtitles' share left, read from the pool a job draws on now, as Built-in AI's is: the
 * monthly subscription pool until it is spent, then the first other pool with minutes left (the
 * launch gift, then the minute packs). A free account (plan "free", or a pre-launch server's
 * 403) has no subtitles quota to show.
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
  const planPool = pools.find((candidate) => candidate.id === "subscription")
  if (planPool && planPool.remainingMinutes > 0) {
    return remaining(getPoolRemainingPercent(planPool))
  }
  const other = pools.find((candidate) => candidate !== planPool && candidate.remainingMinutes > 0)
  if (other) {
    return remaining(
      getPoolRemainingPercent(other),
      other.source === "creditPack" ? "creditPack" : "bonus",
    )
  }
  const pool = planPool ?? pools[0]
  if (!pool) return { state: "unavailable" }
  return remaining(getPoolRemainingPercent(pool))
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
