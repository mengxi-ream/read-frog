import type { MangaUsage, MangaUsagePool } from "@/utils/manga/usage-schema"
import { useQuery } from "@tanstack/react-query"
import { Separator } from "@/components/ui/base-ui/separator"
import { authClient } from "@/utils/auth/auth-client"
import { i18n } from "@/utils/i18n"
import { sendMessage } from "@/utils/message"
import { formatQuotaDate } from "@/utils/subtitles/ai/entitlement"
import {
  NEAR_LIMIT_REMAINING_PERCENT,
  NoSessionNotice,
  UsageGroup,
  UsageNotice,
  UsagePoolRow,
  UsagePoolRowSkeleton,
} from "../usage-group"

/**
 * Manga translation's page allowance, on the usage card of an account the server lets use it: a
 * row for the plan's pages, and one for each time the account was given some. Free pages are a
 * total that doesn't come back; a plan's come back each month; given ones expire.
 */
export function MangaUsageSection({
  sessionCheckFailed = false,
}: {
  sessionCheckFailed?: boolean
}) {
  const { data: session, isPending: isSessionPending } = authClient.useSession()
  // In both keys: an answer is one account's, and the page stays open while another logs in.
  const userId = session?.user?.id
  const access = useQuery({
    queryKey: ["mangaAccess", userId],
    // `fresh`: someone the server has let in since it refused them comes here to see.
    queryFn: () => sendMessage("getMangaAccess", { fresh: true }),
    enabled: !isSessionPending,
    staleTime: 60_000,
    meta: { suppressToast: true },
  })
  const usage = useQuery({
    queryKey: ["mangaUsage", userId],
    queryFn: () => sendMessage("fetchMangaUsage"),
    enabled: userId !== undefined && access.data === true,
    staleTime: 60_000,
    meta: { suppressToast: true },
  })
  if (!access.data || usage.data?.kind === "restricted") return null

  function renderContent() {
    if (userId === undefined) return <NoSessionNotice sessionCheckFailed={sessionCheckFailed} />
    if (usage.data?.kind === "signedOut") {
      return <UsageNotice>{i18n.t("options.usage.logInToView")}</UsageNotice>
    }
    if (usage.isPending) return <UsagePoolRowSkeleton />
    if (usage.data?.kind !== "ok") {
      return <UsageNotice>{i18n.t("manga.usage.loadError")}</UsageNotice>
    }
    const { plan } = usage.data.usage
    return getMangaPools(usage.data.usage).map((pool) => (
      <MangaPool key={pool.id} plan={plan} pool={pool} />
    ))
  }

  return (
    <>
      <Separator />
      <UsageGroup
        id="manga-quota"
        title={i18n.t("manga.usage.title")}
        description={i18n.t("manga.usage.description")}
      >
        {renderContent()}
      </UsageGroup>
    </>
  )
}

/** The usage's pools; a server that predates pools reports the plan's pages only. */
function getMangaPools(usage: MangaUsage): MangaUsagePool[] {
  if (usage.pools?.length) return usage.pools
  const { limitPages, usedPages, remainingPages, resetAt } = usage
  return [
    { id: "plan", source: "plan", limitPages, usedPages, remainingPages, resetAt, expiresAt: null },
  ]
}

function getPoolLabel(plan: MangaUsage["plan"], pool: MangaUsagePool): string {
  if (pool.source !== "plan") return i18n.t("manga.usage.pools.grant")
  return plan === "free" ? i18n.t("manga.usage.pools.free") : i18n.t("manga.usage.pools.monthly")
}

function MangaPool({ plan, pool }: { plan: MangaUsage["plan"]; pool: MangaUsagePool }) {
  const { limitPages, usedPages, remainingPages } = pool
  const remainingPercent =
    limitPages > 0 ? Math.min(100, Math.max(0, (remainingPages / limitPages) * 100)) : 0
  const resetsOn = formatQuotaDate(pool.resetAt)
  const expiresOn = formatQuotaDate(pool.expiresAt)
  return (
    <UsagePoolRow
      value={remainingPercent}
      remainingText={i18n.t("manga.usage.remainingOf", [remainingPages, limitPages])}
      label={getPoolLabel(plan, pool)}
      meta={i18n.t("manga.usage.used", [usedPages])}
      note={
        resetsOn
          ? i18n.t("manga.usage.resetsOn", [resetsOn])
          : expiresOn
            ? i18n.t("manga.usage.expiresOn", [expiresOn])
            : null
      }
      nearLimit={remainingPercent <= NEAR_LIMIT_REMAINING_PERCENT}
    />
  )
}
