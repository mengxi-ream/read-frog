import type { Plan } from "@/components/badges/plan-badge"
import { useAtomValue } from "jotai"
import { useAiSubtitlesUsage } from "@/components/usage/ai-subtitles-usage"
import { subtitlesSettingsPanelOpenAtom } from "../../../atoms"
import { useAiSubtitlesEstimate } from "./use-ai-subtitles-estimate"

/**
 * Every paid plan transcribes (the server's `getTranscriptionEntitlement`), so
 * the cheapest one is what an account without AI subtitles lacks. The server
 * does not name it; this mirrors that rule.
 */
const AI_SUBTITLES_PLAN: Plan = "pro"

export type AiSubtitlesRowHint = { kind: "plan"; plan: Plan } | { kind: "estimate"; text: string }

/**
 * What the Request AI subtitles row shows before the click: the plan an
 * account lacks, or how long the wait would be. Null while that is still being
 * found out, so a free account never sees a wait flash before its badge.
 */
export function useAiSubtitlesRowHint(): AiSubtitlesRowHint | null {
  const panelOpen = useAtomValue(subtitlesSettingsPanelOpenAtom)
  const estimate = useAiSubtitlesEstimate()
  // Asked only once the panel opens: the one in the player is mounted on every video page.
  const { isSignedIn, isSessionPending, usageQuery, status } = useAiSubtitlesUsage({
    enabled: panelOpen,
  })

  if (isSessionPending) {
    return null
  }
  // Signing in is not the wall (as for Built-in AI's models): a guest sees the plan it would
  // still lack, like a free account. A 401 is a session the server has ended, and 403 the
  // pre-launch server's answer to a free account.
  if (!isSignedIn || status === 401 || status === 403 || usageQuery.data?.plan === "free") {
    return { kind: "plan", plan: AI_SUBTITLES_PLAN }
  }
  if (usageQuery.isFetching && !usageQuery.data) {
    return null
  }
  // A paid account, or usage that could not be read: fail open, as the click's own check does.
  return estimate === null ? null : { kind: "estimate", text: estimate }
}
