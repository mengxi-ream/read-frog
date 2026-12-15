import type { AnalyticsFailureReason } from "@/types/analytics"
import type { ConnectedAppId } from "@/types/config/connected-apps"
import type { ConnectedAppError, ConnectedAppSaveSuccess } from "@/utils/connected-apps/types"
import { toastManager } from "@/components/ui/base-ui/toast"
import { i18n } from "@/utils/i18n"

// What the reader sees after a save to Anki or Maimemo. Nothing is queued: a
// save that failed says so at once, and offers what can be done now. The
// popover keeps its result meanwhile.

export interface ConnectedAppToastActions {
  retry: () => void
  saveToNotebase: () => void
  /** Opens the setting the error is about. */
  openSettings: () => void
}

export function getConnectedAppName(app: ConnectedAppId): string {
  return i18n.t(`connectedApps.names.${app}`)
}

export function showConnectedAppSavedToast(
  app: ConnectedAppId,
  result: ConnectedAppSaveSuccess,
  /** The deck or the notepad the save went to. */
  place: string,
) {
  if (result.saved === 0 && result.duplicates > 0) {
    toastManager.add({ type: "info", title: i18n.t(`connectedApps.toast.${app}.duplicate`) })
    return
  }
  const description =
    app === "anki"
      ? result.createdModelName
        ? i18n.t("connectedApps.toast.anki.savedDeckCreatedModel", [place, result.createdModelName])
        : i18n.t("connectedApps.toast.anki.savedDeck", [place])
      : i18n.t("connectedApps.toast.maimemo.savedNotepad", [place])
  toastManager.add({
    type: "success",
    title: i18n.t(`connectedApps.toast.${app}.saved`),
    description,
  })
}

function needsSetupTitle(app: ConnectedAppId, error: ConnectedAppError): string {
  // Maimemo has no setting to fix: only connecting (again) helps.
  if (app === "maimemo") return i18n.t("connectedApps.toast.maimemo.notConnected")
  return error.reason === "not_connected"
    ? i18n.t("connectedApps.toast.anki.notConnected")
    : i18n.t("connectedApps.toast.anki.needsSetup")
}

function needsSetupDescription(app: ConnectedAppId, error: ConnectedAppError): string {
  if (app === "maimemo") return i18n.t("connectedApps.toast.maimemo.notConnectedDescription")
  switch (error.reason) {
    case "bad_key":
      return i18n.t("connectedApps.toast.anki.badKeyDescription")
    case "permission_denied":
      return i18n.t("connectedApps.toast.anki.permissionDeniedDescription")
    case "model_missing":
      return i18n.t("connectedApps.toast.anki.modelMissingDescription", [error.modelName ?? ""])
    case "model_field_missing":
      return i18n.t("connectedApps.toast.anki.modelFieldMissingDescription", [
        error.modelName ?? "",
        error.fieldName ?? "",
      ])
    case "not_connected":
      return i18n.t("connectedApps.toast.anki.notConnectedDescription")
    default:
      return i18n.t("connectedApps.toast.notSaved")
  }
}

function rejectedText(app: ConnectedAppId, error: ConnectedAppError) {
  if (error.reason === "unknown_word") {
    return {
      title: i18n.t("connectedApps.toast.maimemo.unknownWord", [error.word ?? ""]),
      description: i18n.t("connectedApps.toast.notSaved"),
    }
  }
  if (error.reason === "empty_field") {
    return {
      title: i18n.t(`connectedApps.toast.${app}.rejected`),
      description: i18n.t(`connectedApps.toast.${app}.emptyFieldDescription`, [
        error.fieldName ?? "",
      ]),
    }
  }
  return {
    title: i18n.t(`connectedApps.toast.${app}.rejected`),
    description: error.message ?? i18n.t("connectedApps.toast.notSaved"),
  }
}

export function showConnectedAppFailedToast(
  app: ConnectedAppId,
  error: ConnectedAppError,
  actions: ConnectedAppToastActions,
) {
  let toastId = ""
  const saveToNotebase = {
    children: i18n.t("connectedApps.toast.saveToNotebaseInstead"),
    onClick: () => {
      toastManager.close(toastId)
      actions.saveToNotebase()
    },
  }
  const withFirst = (first: { label: string; onClick: () => void }) => ({
    actionProps: {
      children: first.label,
      onClick: () => {
        toastManager.close(toastId)
        first.onClick()
      },
    },
    data: { secondaryAction: saveToNotebase },
  })

  if (error.kind === "unavailable") {
    toastId = toastManager.add({
      type: "error",
      title: i18n.t(`connectedApps.toast.${app}.unavailable`),
      description: i18n.t(`connectedApps.toast.${app}.unavailableDescription`),
      ...withFirst({ label: i18n.t("connectedApps.toast.retry"), onClick: actions.retry }),
    })
    return
  }
  if (error.kind === "needs_setup") {
    toastId = toastManager.add({
      type: "error",
      title: needsSetupTitle(app, error),
      description: needsSetupDescription(app, error),
      ...withFirst({
        label: i18n.t("connectedApps.toast.goSettings"),
        onClick: actions.openSettings,
      }),
    })
    return
  }
  toastId = toastManager.add({
    type: "error",
    ...rejectedText(app, error),
    actionProps: saveToNotebase,
  })
}

/** The note-save analytics' reason for a failed save to an app. */
export function getConnectedAppFailureReason(error: ConnectedAppError): AnalyticsFailureReason {
  if (error.kind === "unavailable") {
    return error.reason === "rate_limited" ? "rate_limited" : "network"
  }
  if (error.kind === "needs_setup") {
    return error.reason === "model_missing" || error.reason === "model_field_missing"
      ? "not_found"
      : "provider_auth"
  }
  return "validation"
}
