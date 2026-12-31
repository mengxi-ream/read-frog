import type { LiveCaptionsNotice } from "./protocol"
import type { ErrorAction } from "@/utils/error-action"
import { match } from "ts-pattern"
import { ANALYTICS_FEATURE } from "@/types/analytics"
import { billingAction, logInAction, upgradeAction } from "@/utils/error-action"
import { i18n } from "@/utils/i18n"
import { getAiSubtitlesQuotaAction } from "@/utils/subtitles/ai/quota-action"

/** The one thing a reader can do about a notice: open a page, start again, or reload the tab. */
export type LiveCaptionsNoticeAction =
  | ({ kind: "open" } & ErrorAction)
  | { kind: "restart" | "reload"; label: string }

const open = (action: ErrorAction | undefined): LiveCaptionsNoticeAction | null =>
  action ? { kind: "open", ...action } : null

export async function getNoticeAction(
  notice: LiveCaptionsNotice,
): Promise<LiveCaptionsNoticeAction | null> {
  return match(notice)
    .with("signed_out", () => open(logInAction()))
    .with("membership_required", () =>
      open(upgradeAction("extension_upgrade", ANALYTICS_FEATURE.VIDEO_SUBTITLES)),
    )
    .with("payment_required", () => open(billingAction()))
    .with("quota_exhausted", async () => open(await getAiSubtitlesQuotaAction(undefined)))
    .with("page_unreachable", () => ({
      kind: "reload" as const,
      label: i18n.t("liveCaptions.action.reload"),
    }))
    .with("replaced", () => ({
      kind: "restart" as const,
      label: i18n.t("liveCaptions.action.moveHere"),
    }))
    .with(
      "navigated",
      "connection_lost",
      "idle",
      "server_shutdown",
      "recognition_failed",
      "server_error",
      "failed",
      () => ({ kind: "restart" as const, label: i18n.t("liveCaptions.action.restart") }),
    )
    .with(
      "stopped",
      "audio_ended",
      "not_granted",
      "no_player",
      "protected",
      "silent_source",
      () => null,
    )
    .exhaustive()
}
