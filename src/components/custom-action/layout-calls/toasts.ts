import type { LayoutCallNotices } from "./functions"
import { toastManager } from "@/components/ui/base-ui/toast"
import { env } from "@/env"
import { i18n } from "@/utils/i18n"
import { sendMessage } from "@/utils/message"
import {
  buildConnectedAppRoute,
  buildCustomActionOptionsRoute,
  CUSTOM_ACTION_LAYOUT_SECTION_ID,
  SECTION_QUERY_PARAM,
} from "@/utils/navigation"
import { isORPCValidationError } from "@/utils/notebase/errors"
import { showConnectedAppFailedToast, showPartlySavedToast } from "../connected-app-toasts"
import { showNotebaseLimitExceededToast } from "../notebase-toasts"

function toastWithAction(key: "signIn" | "notebaseMissing", onClick: () => void) {
  const toastId = toastManager.add({
    type: "error",
    title: i18n.t(`layoutCalls.${key}.title`),
    description: i18n.t(`layoutCalls.${key}.description`),
    actionProps: {
      children: i18n.t(`layoutCalls.${key}.action`),
      onClick: () => {
        toastManager.close(toastId)
        onClick()
      },
    },
  })
}

// The server's words for a cell it refuses name the column by id: the
// reader's words instead, as an action's own save says it.
function notebaseFailureText(error: unknown): string | undefined {
  if (isORPCValidationError(error)) return i18n.t("layoutCalls.invalidContent")
  return error instanceof Error ? error.message : undefined
}

/**
 * What a save from a card's layout tells the reader beside its trigger. A
 * trigger says that a save failed and offers another try; why, and what to
 * do first, is said here. `actionId`: the action whose layout it is, which
 * "Pick again" opens.
 */
export function createLayoutCallNotices(actionId: string): LayoutCallNotices {
  const openApp = (app: Parameters<typeof buildConnectedAppRoute>[0]) => () => {
    void sendMessage("openOptionsPage", { route: buildConnectedAppRoute(app) })
  }
  return {
    signInToSave: () =>
      toastWithAction("signIn", () => {
        void sendMessage("openPage", { url: `${env.WXT_WEBSITE_URL}/log-in`, active: true })
      }),
    notebaseMissing: () =>
      toastWithAction("notebaseMissing", () => {
        // The Layout heading, whose editor lists what the layout uses and
        // offers to pick the Notebase again.
        void sendMessage("openOptionsPage", {
          route: `${buildCustomActionOptionsRoute(actionId, { tab: "config" })}&${SECTION_QUERY_PARAM}=${CUSTOM_ACTION_LAYOUT_SECTION_ID}`,
        })
      }),
    noteLimitReached: showNotebaseLimitExceededToast,
    notebaseFailed: (notSaved, error) => {
      toastManager.add({
        type: "error",
        title: i18n.t("layoutCalls.notSavedToNotebase", [String(notSaved)]),
        description: notebaseFailureText(error),
      })
    },
    // No "retry" or "save to the Notebase instead": the trigger is the retry,
    // and the layout chose where it saves.
    appFailed: (app, error) =>
      showConnectedAppFailedToast(app, error, { openSettings: openApp(app) }),
    appPartlySaved: (app, notSaved, error, words) =>
      showPartlySavedToast(app, notSaved, error, { openSettings: openApp(app) }, words),
  }
}
