import type { ErrorAction } from "@/utils/error-action"
import { useQuery } from "@tanstack/react-query"
import { useEffect, useState } from "react"
import { useAiSubtitlesUsage } from "@/components/usage/ai-subtitles-usage"
import { ANALYTICS_FEATURE } from "@/types/analytics"
import { upgradeAction } from "@/utils/error-action"
import { getAiSubtitlesQuotaAction } from "@/utils/subtitles/ai/quota-action"
import { useSubtitlesUI } from "./subtitles-ui-context"

export type NoSubtitlesOffer =
  | { kind: "none" }
  | { kind: "upgrade"; action: ErrorAction }
  | { kind: "transcribe" }
  | { kind: "quotaUsedUp"; action: ErrorAction | null }

/** False until the platform answers, and for a live stream or a private video, which AI can't take. */
function useCanOfferAi(): boolean {
  const { isLiveContent, isPrivateVideo, canOfferAiSubtitles } = useSubtitlesUI()
  const [canOffer, setCanOffer] = useState(false)

  useEffect(() => {
    let current = true
    // A failed check hides no offer. For a live or private video, the click asks again and says why.
    void Promise.all([
      isLiveContent().catch(() => false),
      isPrivateVideo().catch(() => false),
      canOfferAiSubtitles().catch(() => true),
    ]).then(([live, privateVideo, offerable]) => {
      if (current) setCanOffer(!live && !privateVideo && offerable)
    })
    return () => {
      current = false
    }
  }, [isLiveContent, isPrivateVideo, canOfferAiSubtitles])

  return canOffer
}

/** What a reader whose video has no subtitles can do next; "none" while that is being found out. */
export function useNoSubtitlesOffer(): NoSubtitlesOffer {
  const canOffer = useCanOfferAi()
  const { isSignedIn, isSessionPending, isSessionUnread, usageQuery, status } = useAiSubtitlesUsage(
    {
      enabled: canOffer,
    },
  )
  const usage = usageQuery.data
  const quotaUsedUp = !!usage && usage.plan !== "free" && usage.remainingMinutes <= 0
  const quotaActionQuery = useQuery({
    queryKey: ["ai-subtitles-quota-action", usage?.plan],
    queryFn: async () => (await getAiSubtitlesQuotaAction(usage?.plan)) ?? null,
    enabled: canOffer && quotaUsedUp,
    staleTime: 60_000,
    meta: { suppressToast: true },
  })

  if (!canOffer || isSessionPending) return { kind: "none" }
  // It may be a paid account: the click reads the session again, and asks a guest to log in.
  if (isSessionUnread) return { kind: "transcribe" }
  // As in the panel's row, a guest is offered the plan it would still lack after signing in.
  if (!isSignedIn || status === 401 || status === 403 || usage?.plan === "free") {
    return {
      kind: "upgrade",
      action: upgradeAction("extension_video_quota", ANALYTICS_FEATURE.VIDEO_SUBTITLES),
    }
  }
  if (usageQuery.isFetching && !usage) return { kind: "none" }
  if (quotaUsedUp) return { kind: "quotaUsedUp", action: quotaActionQuery.data ?? null }
  // Usage that could not be read fails open, as the click's own check does.
  return { kind: "transcribe" }
}
