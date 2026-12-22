import type { MangaUsage } from "@/utils/manga/contract"
import { useQuery } from "@tanstack/react-query"
import { useAtomValue } from "jotai"
import { Separator } from "@/components/ui/base-ui/separator"
import { configAtom } from "@/utils/atoms/config"
import { isBetaFeatureOn } from "@/utils/beta-features"
import { i18n } from "@/utils/i18n"
import { sendMessage } from "@/utils/message"
import { formatQuotaDate } from "@/utils/subtitles/ai/entitlement"
import {
  NEAR_LIMIT_REMAINING_PERCENT,
  UsageGroup,
  UsageNotice,
  UsagePoolRow,
  UsagePoolRowSkeleton,
} from "../usage-group"

/**
 * Manga translation's page allowance, on the usage card while manga translation is in beta:
 * only with its Beta on, for an account the server lets try it. Free pages are a total that
 * doesn't come back; a plan's come back each month.
 */
export function MangaUsageSection() {
  const config = useAtomValue(configAtom)
  const beta = isBetaFeatureOn(config, "manga")
  const access = useQuery({
    queryKey: ["mangaAccess"],
    queryFn: () => sendMessage("getMangaAccess", {}),
    enabled: beta,
    staleTime: 60_000,
    meta: { suppressToast: true },
  })
  const shown = beta && access.data !== undefined && access.data !== "denied"
  const usage = useQuery({
    queryKey: ["mangaUsage"],
    queryFn: () => sendMessage("fetchMangaUsage"),
    enabled: shown && access.data !== "signedOut",
    staleTime: 60_000,
    meta: { suppressToast: true },
  })
  if (!shown) return null

  function renderContent() {
    if (access.data === "signedOut" || usage.data?.kind === "signedOut") {
      return <UsageNotice>{i18n.t("options.usage.logInToView")}</UsageNotice>
    }
    if (usage.isPending) return <UsagePoolRowSkeleton />
    if (usage.data?.kind !== "ok") {
      return <UsageNotice>{i18n.t("manga.usage.loadError")}</UsageNotice>
    }
    return <MangaPool usage={usage.data.usage} />
  }

  // The server keeps manga from this account after all.
  if (usage.data?.kind === "restricted") return null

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
