import type { MangaUsage } from "@read-frog/api-contract"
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
 * Manga translation's page allowance, on the usage card of an account the server lets use it. Free
 * pages are a total that doesn't come back; a plan's come back each month.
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
    return <MangaPool usage={usage.data.usage} />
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

function MangaPool({ usage }: { usage: MangaUsage }) {
  const { limitPages, usedPages, remainingPages, resetAt } = usage
  const remainingPercent =
    limitPages > 0 ? Math.min(100, Math.max(0, (remainingPages / limitPages) * 100)) : 0
  const resetsOn = formatQuotaDate(resetAt)
  return (
    <UsagePoolRow
      value={remainingPercent}
      remainingText={i18n.t("manga.usage.remainingOf", [remainingPages, limitPages])}
      label={
        usage.plan === "free"
          ? i18n.t("manga.usage.pools.free")
          : i18n.t("manga.usage.pools.monthly")
      }
      meta={i18n.t("manga.usage.used", [usedPages])}
      note={resetsOn ? i18n.t("manga.usage.resetsOn", [resetsOn]) : null}
      nearLimit={remainingPercent <= NEAR_LIMIT_REMAINING_PERCENT}
    />
  )
}
