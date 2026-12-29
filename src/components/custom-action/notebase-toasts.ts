import { toastManager } from "@/components/ui/base-ui/toast"
import { ANALYTICS_FEATURE } from "@/types/analytics"
import { pricingUrl } from "@/utils/error-action"
import { i18n } from "@/utils/i18n"
import { sendMessage } from "@/utils/message"
import { buildCustomActionOptionsRoute } from "@/utils/navigation"

export function showNotebaseLimitExceededToast() {
  const toastId = toastManager.add({
    type: "error",
    title: i18n.t("action.saveToNotebaseLimitExceeded"),
    actionProps: {
      children: i18n.t("action.upgrade"),
      onClick: () => {
        toastManager.close(toastId)
        void sendMessage("openPage", {
          url: pricingUrl("extension_notebase_limit", ANALYTICS_FEATURE.NOTE_SAVE),
          active: true,
        })
      },
    },
  })
}

/** The action's link can't be saved to as it is set up. */
export function showNotebaseConnectionInvalidToast(
  actionId: string,
  title = i18n.t("action.saveToNotebaseConnectionInvalid"),
) {
  const toastId = toastManager.add({
    type: "error",
    title,
    actionProps: {
      children: i18n.t("action.openCustomActions"),
      onClick: () => {
        toastManager.close(toastId)
        void sendMessage("openOptionsPage", {
          route: buildCustomActionOptionsRoute(actionId, { tab: "save", card: "notebase" }),
        })
      },
    },
  })
}
