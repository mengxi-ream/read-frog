import type { AnalyticsFailureReason } from "@/types/analytics"
import type { ConnectedAppId } from "@/types/config/connected-apps"
import type { ConnectedAppError, ConnectedAppSaveSuccess } from "@/utils/connected-apps/types"
import { toastManager } from "@/components/ui/base-ui/toast"
import { formatUiList, i18n } from "@/utils/i18n"
import { sendMessage } from "@/utils/message"
import { buildConnectedAppRoute, buildCustomActionOptionsRoute } from "@/utils/navigation"

// What the reader sees after a save to Anki or Maimemo. A card's save is never
// queued: one that failed says so at once, and offers what can be done now. The
// card keeps its result meanwhile. A page's words do wait, for Maimemo's limit
// (save-words/destinations.ts).

export interface ConnectedAppToastActions {
  /** Left out, as with `saveToNotebase`, by who asks the reader to try again in another way. */
  retry?: () => void
  saveToNotebase?: () => void
  /** Opens the setting the error is about. */
  openSettings: () => void
}

/** Opens the action's "Save to" tab at the app's card. */
export function openConnectedAppActionSettings(app: ConnectedAppId, actionId: string) {
  void sendMessage("openOptionsPage", {
    route: buildCustomActionOptionsRoute(actionId, { tab: "save", card: app }),
  })
}

/** Opens the setting a failed save is about. */
export function openConnectedAppErrorSettings(
  app: ConnectedAppId,
  { reason }: ConnectedAppError,
  actionId: string,
  isConnected: boolean,
) {
  // A note type, its fields and a notepad are the action's own setting; a
  // key, the address or the connection is the app's.
  const aboutAction =
    isConnected &&
    (reason === "model_missing" ||
      reason === "model_field_missing" ||
      reason === "first_field_unmapped" ||
      reason === "notepad_missing")
  if (aboutAction) openConnectedAppActionSettings(app, actionId)
  else void sendMessage("openOptionsPage", { route: buildConnectedAppRoute(app) })
}

export function getConnectedAppName(app: ConnectedAppId): string {
  return i18n.t(`connectedApps.names.${app}`)
}

/**
 * After a save to Anki that left out fields the reader hasn't decided on:
 * names them, on every save until each one is mapped or skipped. Closing the
 * toast decides nothing. The Notebase's save says the same.
 */
export function showAnkiSavedUndecidedToast(
  fieldNames: readonly string[],
  actions: { skipUndecided: () => void; openSettings: () => void },
) {
  const toastId = toastManager.add({
    type: "warning",
    title: i18n.t("connectedApps.toast.anki.savedUndecided"),
    description: formatUiList(fieldNames),
    actionProps: {
      children: i18n.t("connectedApps.toast.skipUndecided"),
      onClick: () => {
        toastManager.close(toastId)
        actions.skipUndecided()
      },
    },
    data: {
      secondaryActions: [
        {
          children: i18n.t("connectedApps.toast.goConfigure"),
          onClick: () => {
            toastManager.close(toastId)
            actions.openSettings()
          },
        },
      ],
    },
  })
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
  // Maimemo's one setting a save can find wrong is the notepad; otherwise only
  // connecting (again) helps.
  if (app === "maimemo") {
    return error.reason === "notepad_missing"
      ? i18n.t("connectedApps.toast.maimemo.notepadMissing", [error.notepadTitle ?? ""])
      : i18n.t("connectedApps.toast.maimemo.notConnected")
  }
  if (error.reason === "not_connected") return i18n.t("connectedApps.toast.anki.notConnected")
  if (error.reason === "first_field_unmapped") {
    return i18n.t("connectedApps.toast.anki.firstFieldUnmapped")
  }
  return i18n.t("connectedApps.toast.anki.needsSetup")
}

function needsSetupDescription(app: ConnectedAppId, error: ConnectedAppError): string {
  if (app === "maimemo") {
    return error.reason === "notepad_missing"
      ? i18n.t("connectedApps.toast.maimemo.notepadMissingDescription")
      : i18n.t("connectedApps.toast.maimemo.notConnectedDescription")
  }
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
    case "first_field_unmapped":
      return i18n.t("connectedApps.toast.anki.firstFieldUnmappedDescription", [
        error.fieldName ?? "",
      ])
    case "not_connected":
      return i18n.t("connectedApps.toast.anki.notConnectedDescription")
    case "addon_outdated":
      return i18n.t("connectedApps.toast.anki.addonOutdatedDescription")
    default:
      return i18n.t("connectedApps.toast.notSaved")
  }
}

/** Anki or Maimemo didn't take the note now: not running, busy, or not ready. */
function unavailableText(app: ConnectedAppId, error: ConnectedAppError) {
  if (app === "anki" && (error.reason === "busy" || error.reason === "timeout")) {
    return {
      title: i18n.t("connectedApps.toast.anki.busy"),
      description: i18n.t("connectedApps.toast.anki.busyDescription"),
    }
  }
  if (app === "anki" && error.reason === "collection_unavailable") {
    return {
      title: i18n.t("connectedApps.toast.anki.notReady"),
      description: i18n.t("connectedApps.toast.anki.notReadyDescription"),
    }
  }
  return {
    title: i18n.t(`connectedApps.toast.${app}.unavailable`),
    description: i18n.t(`connectedApps.toast.${app}.unavailableDescription`),
  }
}

function rejectedText(app: ConnectedAppId, error: ConnectedAppError) {
  if (error.reason === "unknown_word") {
    return {
      title: i18n.t("connectedApps.toast.maimemo.unknownWord", [error.word ?? ""]),
      description: i18n.t("connectedApps.toast.notSaved"),
    }
  }
  if (app === "maimemo" && error.reason === "permission_denied") {
    return {
      title: i18n.t("connectedApps.toast.maimemo.forbidden"),
      description: error.message
        ? i18n.t("connectedApps.toast.maimemo.rejectedMessage", [error.message])
        : i18n.t("connectedApps.toast.notSaved"),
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
  // The app's own words, which may be in another language than the reader's,
  // after a sentence in theirs.
  return {
    title: i18n.t(`connectedApps.toast.${app}.rejected`),
    description: error.message
      ? i18n.t(`connectedApps.toast.${app}.rejectedMessage`, [error.message])
      : i18n.t("connectedApps.toast.notSaved"),
  }
}

/** A failed save in the reader's words: what happened, and what to do about it. */
export function getConnectedAppErrorText(app: ConnectedAppId, error: ConnectedAppError) {
  return errorText(app, error)
}

function errorText(app: ConnectedAppId, error: ConnectedAppError) {
  if (error.kind === "unavailable") return unavailableText(app, error)
  if (error.kind === "needs_setup") {
    return { title: needsSetupTitle(app, error), description: needsSetupDescription(app, error) }
  }
  return rejectedText(app, error)
}

interface ToastButton {
  label: string
  onClick: () => void
}

/** What the reader can do about a failure, the main thing first. */
function errorButtons(
  app: ConnectedAppId,
  error: ConnectedAppError,
  actions: ConnectedAppToastActions,
): ToastButton[] {
  const button = (label: string, onClick: (() => void) | undefined): ToastButton[] =>
    onClick ? [{ label, onClick }] : []
  const retry = button(i18n.t("connectedApps.toast.retry"), actions.retry)
  const settings = button(i18n.t("connectedApps.toast.goSettings"), actions.openSettings)
  const notebase = button(
    i18n.t("connectedApps.toast.saveToNotebaseInstead"),
    actions.saveToNotebase,
  )
  if (error.kind === "unavailable") {
    // An Anki that doesn't answer at all may be at another address or port
    // than the settings have.
    const mayBeAddress =
      app === "anki" && (error.reason === "not_running" || error.reason === "http_error")
    return mayBeAddress ? [...retry, ...settings, ...notebase] : [...retry, ...notebase]
  }
  if (error.kind === "needs_setup") return [...settings, ...notebase]
  return notebase
}

/** A toast whose buttons each close it first. */
function addToastWithButtons(
  type: "error" | "warning",
  text: { title: string; description: string },
  buttons: readonly ToastButton[],
) {
  let toastId = ""
  const press = (button: ToastButton) => () => {
    toastManager.close(toastId)
    button.onClick()
  }
  const [first, ...rest] = buttons
  toastId = toastManager.add({
    type,
    ...text,
    ...(first && { actionProps: { children: first.label, onClick: press(first) } }),
    ...(rest.length > 0 && {
      data: {
        secondaryActions: rest.map((button) => ({
          children: button.label,
          onClick: press(button),
        })),
      },
    }),
  })
}

export function showConnectedAppFailedToast(
  app: ConnectedAppId,
  error: ConnectedAppError,
  actions: ConnectedAppToastActions,
) {
  addToastWithButtons("error", errorText(app, error), errorButtons(app, error, actions))
}

/**
 * After a save that went in for some notes, or found them there already, but
 * not for all: says how many didn't, and why. For Maimemo the why is the
 * words its dictionary lacks (`words`). The actions given here are for those
 * notes only, so none ends up saved twice.
 */
export function showPartlySavedToast(
  app: ConnectedAppId,
  notSavedCount: number,
  error: ConnectedAppError,
  actions: ConnectedAppToastActions,
  words: readonly string[] = [],
) {
  addToastWithButtons(
    "warning",
    {
      title: i18n.t(`connectedApps.toast.${app}.partlySaved`, [String(notSavedCount)]),
      description:
        app === "maimemo" && error.reason === "unknown_word"
          ? i18n.t("connectedApps.toast.maimemo.unknownWord", [formatUiList(words)])
          : errorText(app, error).description,
    },
    errorButtons(app, error, actions),
  )
}

/** The note-save analytics' reason for a failed save to an app. */
export function getConnectedAppFailureReason(error: ConnectedAppError): AnalyticsFailureReason {
  if (error.kind === "unavailable") {
    return error.reason === "rate_limited" ? "rate_limited" : "network"
  }
  if (error.kind === "needs_setup") {
    if (
      error.reason === "model_missing" ||
      error.reason === "model_field_missing" ||
      error.reason === "notepad_missing"
    ) {
      return "not_found"
    }
    // What a save with nothing in the first field was counted as before it
    // was caught early: a note Anki refused.
    return error.reason === "first_field_unmapped" ? "validation" : "provider_auth"
  }
  return error.reason === "permission_denied" ? "provider_auth" : "validation"
}
