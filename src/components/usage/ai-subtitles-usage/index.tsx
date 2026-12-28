import type { VideoTranscriptUsage, VideoTranscriptUsagePool } from "@read-frog/api-contract"
import { ORPCError } from "@orpc/client"
import { useQuery } from "@tanstack/react-query"
import { useEffect, useRef } from "react"
import { ANALYTICS_FEATURE } from "@/types/analytics"
import { authClient } from "@/utils/auth/auth-client"
import { creditPackUrl } from "@/utils/error-action"
import { i18n } from "@/utils/i18n"
import { sendMessage } from "@/utils/message"
import { orpc } from "@/utils/orpc/client"
import { formatQuotaDate } from "@/utils/subtitles/ai/entitlement"
import { UsageGroupLink, useCreditPackOffer } from "../credit-pack-offer"
import {
  NEAR_LIMIT_REMAINING_PERCENT,
  NoSessionNotice,
  UsageGroup,
  UsageNotice,
  UsagePoolRow,
  UsagePoolRowSkeleton,
} from "../usage-group"

function errorStatus(error: unknown): number | null {
  return error instanceof ORPCError ? error.status : null
}

/**
 * The account's AI transcription usage, shared by the usage group below and the popup's usage
 * ring so the two make one request between them. `status` is the failed request's HTTP status.
 * `isSessionUnread`: reading the session failed, so signed out is only a guess.
 *
 * The background keeps the session for a day, so one the server has since ended (signed out
 * elsewhere, password changed) still reads as signed in, and only this request finds out. Then
 * the hook clears that cache and reads the session again, once: whatever shows the account turns
 * into its logged-out form, with its Log in button.
 */
export function useAiSubtitlesUsage({ enabled = true }: { enabled?: boolean } = {}) {
  const {
    data: session,
    isPending: isSessionPending,
    error: sessionError,
    refetch: refetchSession,
  } = authClient.useSession()
  const isSignedIn = !!session?.user
  const isSessionUnread = !isSignedIn && !!sessionError && sessionError.status !== 401

  const usageQuery = useQuery(
    orpc.videoTranscript.getUsage.queryOptions({
      enabled: enabled && isSignedIn,
      retry: false,
      staleTime: 60_000,
      meta: {
        suppressToast: true,
      },
    }),
  )

  const status = errorStatus(usageQuery.error)

  const isStaleSession = isSignedIn && status === 401
  const hasRecheckedSessionRef = useRef(false)
  useEffect(() => {
    if (!isStaleSession || hasRecheckedSessionRef.current) {
      return
    }
    hasRecheckedSessionRef.current = true
    void (async () => {
      await sendMessage("invalidateAuthCache").catch(() => {})
      await refetchSession()
    })()
  }, [isStaleSession, refetchSession])

  return { isSignedIn, isSessionPending, isSessionUnread, usageQuery, status }
}

/**
 * How much AI transcription the account has spent. One progress bar per quota
 * pool: the monthly subscription pool (labeled with its reset date) and, for
 * launch-window subscribers, the one-time gift, and the minute packs the
 * account bought, folded into one (each labeled with its expiry).
 *
 * The walls are a line each, not a button: logging in and upgrading are the
 * usage card's footer, so a second button here would ask twice. The minute
 * pack's link sits beside the title, and only for an account that may buy it.
 *
 * `showDescription` is off in the popup's usage panel, where the group has no room for a line
 * about what AI subtitles are, and so is `showBuyLink`.
 */
export function AiSubtitlesUsage({
  showDescription = true,
  showBuyLink = true,
  sessionCheckFailed = false,
}: {
  showDescription?: boolean
  showBuyLink?: boolean
  sessionCheckFailed?: boolean
}) {
  const { isSignedIn, isSessionPending, usageQuery, status } = useAiSubtitlesUsage()
  const creditPackOffer = useCreditPackOffer("subtitleMinutes", { enabled: showBuyLink })

  function renderContent() {
    if (isSessionPending || (isSignedIn && usageQuery.isPending)) {
      return <UsagePoolRowSkeleton />
    }

    // Not signed in, or a session the server has ended (see useAiSubtitlesUsage).
    if (!isSignedIn || status === 401) {
      return <NoSessionNotice sessionCheckFailed={sessionCheckFailed} />
    }

    // A pre-launch server still gates getUsage behind the beta 403; the new
    // server answers free accounts with plan "free" instead. Both mean the
    // same thing now: this account needs a subscription. Drop this branch once
    // the server retires VIDEO_TRANSCRIPTION_BETA_RESTRICTED for good.
    if (status === 403 || usageQuery.data?.plan === "free") {
      return <UsageNotice>{i18n.t("options.videoSubtitles.aiQuota.upgradeRequired")}</UsageNotice>
    }

    if (usageQuery.isError || !usageQuery.data) {
      return <UsageNotice>{i18n.t("options.videoSubtitles.aiQuota.loadError")}</UsageNotice>
    }

    return <QuotaUsage usage={usageQuery.data} />
  }

  return (
    <UsageGroup
      id="subtitles-ai-quota"
      title={i18n.t("options.videoSubtitles.aiQuota.title")}
      description={
        showDescription ? i18n.t("options.videoSubtitles.aiQuota.description") : undefined
      }
      action={
        creditPackOffer?.buyable && (
          <UsageGroupLink
            label={i18n.t("action.buySubtitleMinutePack")}
            url={creditPackUrl(
              "subtitleMinutes",
              "extension_upgrade",
              ANALYTICS_FEATURE.VIDEO_SUBTITLES,
            )}
          />
        )
      }
    >
      {renderContent()}
    </UsageGroup>
  )
}

/** The usage's pools; a server that predates pools reports totals only, read as one pool. */
export function getAiSubtitlesPools(usage: VideoTranscriptUsage): VideoTranscriptUsagePool[] {
  return usage.pools?.length
    ? usage.pools
    : [
        {
          id: "subscription",
          usedMinutes: usage.usedMinutes,
          limitMinutes: usage.limitMinutes,
          remainingMinutes: usage.remainingMinutes,
          resetAt: null,
          expiresAt: null,
        },
      ]
}

/** The share of a pool's minutes left, 0–100, unrounded. */
export function getPoolRemainingPercent(pool: VideoTranscriptUsagePool): number {
  const ratio = pool.limitMinutes > 0 ? pool.remainingMinutes / pool.limitMinutes : 0
  return Math.min(100, Math.max(0, ratio * 100))
}

function QuotaUsage({ usage }: { usage: VideoTranscriptUsage }) {
  const pools = getAiSubtitlesPools(usage)

  return (
    <div className="flex flex-col gap-4">
      {pools.map((pool) => (
        <QuotaPoolUsage key={pool.id} pool={pool} />
      ))}
    </div>
  )
}

/**
 * The spent minutes and the pool's one meaningful date sit under the bar; the
 * bar turns red once 90% of the pool is gone.
 */
function QuotaPoolUsage({ pool }: { pool: VideoTranscriptUsagePool }) {
  const { usedMinutes, limitMinutes, remainingMinutes } = pool
  const remainingPercent = getPoolRemainingPercent(pool)

  const label =
    pool.source === "creditPack"
      ? i18n.t("options.videoSubtitles.aiQuota.pools.creditPack")
      : pool.id === "launchBonus"
        ? i18n.t("options.videoSubtitles.aiQuota.pools.launchBonus")
        : i18n.t("options.videoSubtitles.aiQuota.pools.subscription")
  // The monthly pool resets; the one-time gift and the packs only expire. Show
  // whichever date the pool actually has.
  const resetAt = formatQuotaDate(pool.resetAt)
  const expiresAt = formatQuotaDate(pool.expiresAt)
  const dateNote = resetAt
    ? i18n.t("options.videoSubtitles.aiQuota.resetsOn", [resetAt])
    : expiresAt
      ? i18n.t("options.videoSubtitles.aiQuota.expiresOn", [expiresAt])
      : null

  return (
    <UsagePoolRow
      value={remainingPercent}
      remainingText={i18n.t("options.videoSubtitles.aiQuota.remainingOf", [
        remainingMinutes,
        limitMinutes,
      ])}
      label={label}
      meta={i18n.t("options.videoSubtitles.aiQuota.used", [usedMinutes])}
      note={dateNote}
      nearLimit={remainingPercent <= NEAR_LIMIT_REMAINING_PERCENT}
    />
  )
}
