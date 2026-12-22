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

/** False until the platform answers: AI can't transcribe a live stream or a private video. */
function useCanTranscribeVideo(): boolean {
  const { isLiveContent, isPrivateVideo } = useSubtitlesUI()
  const [canTranscribe, setCanTranscribe] = useState(false)

  useEffect(() => {
    let current = true
    // The click asks again and says why; until then, a failed check hides no offer.
    void Promise.all([
      isLiveContent().catch(() => false),
      isPrivateVideo().catch(() => false),
    ]).then(([live, privateVideo]) => {
      if (current) setCanTranscribe(!live && !privateVideo)
    })
    return () => {
      current = false
    }
  }, [isLiveContent, isPrivateVideo])

  return canTranscribe
}

/** What a reader whose video has no subtitles can do next; "none" while that is being found out. */
export function useNoSubtitlesOffer(): NoSubtitlesOffer {
  const canTranscribe = useCanTranscribeVideo()
  const { isSignedIn, isSessionPending, usageQuery, status } = useAiSubtitlesUsage({
    enabled: canTranscribe,
  })
  const usage = usageQuery.data
  const quotaUsedUp = !!usage && usage.plan !== "free" && usage.remainingMinutes <= 0
  const quotaActionQuery = useQuery({
    queryKey: ["ai-subtitles-quota-action", usage?.plan],
    queryFn: async () => (await getAiSubtitlesQuotaAction(usage?.plan)) ?? null,
    enabled: canTranscribe && quotaUsedUp,
    staleTime: 60_000,
    meta: { suppressToast: true },
  })

  if (!canTranscribe || isSessionPending) return { kind: "none" }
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
