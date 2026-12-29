import type { BillingPlan } from "@read-frog/api-contract"
import type { ErrorAction } from "@/utils/error-action"
import { ANALYTICS_FEATURE } from "@/types/analytics"
import { canBuyCreditPack } from "@/utils/credit-packs"
import { creditPackAction, upgradeAction } from "@/utils/error-action"

/**
 * What an account out of AI subtitle minutes is offered: the upgrade below Ultra, and the
 * minute pack on Ultra, the top plan, when it may buy one now. Only Ultra may buy that pack,
 * so where the plan is unknown, as when the server refuses a job, a pack the account may
 * buy says it is on Ultra.
 */
export async function getAiSubtitlesQuotaAction(
  plan: BillingPlan | undefined,
): Promise<ErrorAction | undefined> {
  if (plan === undefined || plan === "ultra") {
    if (await canBuyCreditPack("subtitleMinutes")) {
      return creditPackAction(
        "subtitleMinutes",
        "extension_video_quota",
        ANALYTICS_FEATURE.VIDEO_SUBTITLES,
      )
    }
    if (plan === "ultra") {
      return undefined
    }
  }
  return upgradeAction("extension_video_quota", ANALYTICS_FEATURE.VIDEO_SUBTITLES)
}
