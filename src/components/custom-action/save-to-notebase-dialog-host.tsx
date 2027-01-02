import type { AnalyticsFailureReason } from "@/types/analytics"
import type { SelectionToolbarCustomActionNotebaseAccount } from "@/types/config/selection-toolbar"
import type { PendingCreateNotebaseSave, PendingNotebaseSave } from "@/utils/notebase/pending-save"
import { useMutation, useQueryClient } from "@tanstack/react-query"
import { useAtom } from "jotai"
import { use, useRef, useState } from "react"
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/base-ui/avatar"
import { Button } from "@/components/ui/base-ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/base-ui/dialog"
import { toastManager } from "@/components/ui/base-ui/toast"
import { env } from "@/env"
import { classifyFailureReason } from "@/utils/analytics-failure-reason"
import { configFieldsAtomMap } from "@/utils/atoms/config"
import { authClient } from "@/utils/auth/auth-client"
import { SELECTION_CONTENT_OVERLAY_LAYERS } from "@/utils/constants/selection-overlay-layers"
import { patchSelectionToolbarAction } from "@/utils/custom-actions"
import { i18n } from "@/utils/i18n"
import { CENTERED_LEFT_OF_IN_PAGE_PANEL } from "@/utils/in-page-panel"
import { layoutQueries } from "@/utils/layout-calls/queries"
import { createLogger } from "@/utils/logging/logger"
import { sendMessage } from "@/utils/message"
import { buildCustomActionOptionsRoute } from "@/utils/navigation"
import { trackNoteSaveCompleted } from "@/utils/note-save/analytics"
import {
  createNotebaseConnectedAccountSnapshot,
  formatNotebaseConnectedAccountLabel,
} from "@/utils/notebase/connection"
import {
  isORPCForbiddenError,
  isORPCNoteLimitExceededError,
  isORPCUnauthorizedError,
  isORPCValidationError,
} from "@/utils/notebase/errors"
import {
  buildNotebaseConnectionFromPending,
  buildNotebaseCreateInputFromPending,
  getNotebaseDetailUrl,
  getPendingNotebaseSaveContext,
  getPendingNoteSaveAnalyticsSurface,
  recoverCreatedNotebase,
  setPendingNotebaseSave,
} from "@/utils/notebase/pending-save"
import { orpc, orpcClient } from "@/utils/orpc/client"
import { ShadowWrapperContext } from "@/utils/react-shadow-host/create-shadow-host"
import { showNotebaseLimitExceededToast } from "./notebase-toasts"
import {
  saveToNotebaseDialogAtom,
  unsettledCreateKey,
  unsettledCreates,
} from "./save-to-notebase-dialog-atom"

const log = createLogger("custom-action/save-to-notebase-dialog-host")

// How long "Create and save" waits for each answer of the server. The dialog
// cannot be closed while it saves, and nothing else ends a request in good
// time: the background passes it on without a time limit. Past this, what
// became of the save is not known.
const SAVE_WAIT_MS = 30_000

function getAccountFallback(account: SelectionToolbarCustomActionNotebaseAccount | undefined) {
  const label = formatNotebaseConnectedAccountLabel(account)
  return Array.from(label ?? "U")
    .slice(0, 2)
    .join("")
    .toUpperCase()
}

function ConnectedAccountDisplay({
  account,
}: {
  account: SelectionToolbarCustomActionNotebaseAccount | undefined
}) {
  const label = formatNotebaseConnectedAccountLabel(account)
  if (!label) {
    return null
  }

  return (
    <span className="inline-flex items-center gap-2 align-middle">
      <Avatar size="sm">
        <AvatarImage src={account?.image ?? ""} alt={label} />
        <AvatarFallback>{getAccountFallback(account)}</AvatarFallback>
      </Avatar>
      <span>{label}</span>
    </span>
  )
}

/** The server said no, and why: the Notebase was not made, and asking again as it is will not help. */
function isRefusedOutright(error: unknown) {
  return (
    isORPCUnauthorizedError(error) || isORPCForbiddenError(error) || isORPCValidationError(error)
  )
}

async function completeGuideDictionaryNotebaseFromPending(pendingSave: PendingCreateNotebaseSave) {
  const tracking = pendingSave.guideDictionaryNotebaseTracking
  if (!tracking || tracking.actionId !== pendingSave.actionId) {
    return
  }

  try {
    await sendMessage("completeGuideDictionaryNotebase", {
      trackingId: tracking.id,
      actionId: tracking.actionId,
      notebaseId: pendingSave.notebaseId,
      sourceUrl: tracking.sourceUrl,
    })
  } catch (error) {
    log.warn("Failed to complete guide Dictionary Notebase flow", { error })
  }
}

export function SaveToNotebaseDialogHost() {
  const shadowWrapper = use(ShadowWrapperContext)
  const [dialogState, setDialogState] = useAtom(saveToNotebaseDialogAtom)
  const [selectionToolbarConfig, setSelectionToolbarConfig] = useAtom(
    configFieldsAtomMap.selectionToolbar,
  )
  const { data: session } = authClient.useSession()
  const isAuthenticated = !!session?.user
  const currentAccount = createNotebaseConnectedAccountSnapshot(session?.user)
  const [isPreparingLogin, setIsPreparingLogin] = useState(false)
  const queryClient = useQueryClient()
  const pendingNotebaseSave = dialogState.open ? dialogState.pendingNotebaseSave : null
  const mode = dialogState.open ? dialogState.mode : null

  const closeDialog = () => {
    setDialogState({ open: false })
  }

  // One completion per request. A failed create keeps the dialog open for a
  // retry, so its failure is only final once the user leaves without saving;
  // a login hand-off reports nothing here, since the background reports that
  // save after login.
  const reportedSavesRef = useRef(new WeakSet<PendingNotebaseSave>())
  const lastCreateFailureRef = useRef(new WeakMap<PendingNotebaseSave, AnalyticsFailureReason>())

  const trackCreateAndSaveCompleted = (
    pendingCreateSave: PendingCreateNotebaseSave,
    failureReason?: AnalyticsFailureReason,
  ) => {
    if (reportedSavesRef.current.has(pendingCreateSave)) {
      return
    }
    reportedSavesRef.current.add(pendingCreateSave)

    const context = getPendingNotebaseSaveContext(pendingCreateSave)
    trackNoteSaveCompleted({
      surface: getPendingNoteSaveAnalyticsSurface(pendingCreateSave),
      saveSource: context.surface,
      isGuide: context.isGuide,
      noteCount: pendingCreateSave.rows.length,
      path: "create_notebase",
      startedAt: pendingCreateSave.createdAt,
      ...(failureReason ? { failureReason } : {}),
    })
  }

  // The user left the create dialog without saving or logging in. Declining
  // the login that the dialog asks for is the abandoned login itself, so a
  // signed-out dismissal without a failed attempt reports nothing.
  const trackLeftWithoutSaving = () => {
    if (pendingNotebaseSave?.kind !== "create_notebase") {
      return
    }

    const failureReason =
      lastCreateFailureRef.current.get(pendingNotebaseSave) ??
      (isAuthenticated ? "dismissed" : undefined)
    if (failureReason) {
      trackCreateAndSaveCompleted(pendingNotebaseSave, failureReason)
    }
  }

  const createAndSaveMutation = useMutation({
    meta: {
      suppressToast: true,
    },
    mutationFn: async ({
      pendingNotebaseSave: pendingCreateSave,
      connectedAccount,
    }: {
      pendingNotebaseSave: PendingCreateNotebaseSave
      connectedAccount: SelectionToolbarCustomActionNotebaseAccount
    }) => {
      const context = { analytics: getPendingNotebaseSaveContext(pendingCreateSave) }
      const key = unsettledCreateKey(connectedAccount.id, pendingCreateSave.actionId)
      // False once the wait is over: what the requests still answer after
      // that changes nothing here, and the next try finds out by asking.
      let isWaiting = true
      let timer: ReturnType<typeof setTimeout> | undefined
      let stopWaiting!: (error: Error) => void
      const noAnswer = new Promise<never>((_resolve, reject) => {
        stopWaiting = reject
      })
      const startWait = () => {
        clearTimeout(timer)
        timer = setTimeout(() => {
          isWaiting = false
          // The server may have made it, or may yet: asked for again, it is found there.
          unsettledCreates.set(key, pendingCreateSave)
          stopWaiting(new Error(i18n.t("action.saveToNotebaseNoAnswer")))
        }, SAVE_WAIT_MS)
      }
      // The wait is each request's own. After a lost answer the notes are
      // asked for one at a time (createNotesOnce), and fifty of them on a slow
      // connection take longer than one wait: a wait for the whole try would
      // end every try, and the Notebase would never be linked to the action.
      const answered = async <Answer,>(request: Promise<Answer>) => {
        try {
          return await request
        } finally {
          if (isWaiting) startWait()
        }
      }
      const createAndSave = async () => {
        try {
          await answered(
            orpcClient.notebase.create(buildNotebaseCreateInputFromPending(pendingCreateSave), {
              context,
            }),
          )
        } catch (error) {
          // Refused outright, the Notebase was not made. Anything else may be
          // the answer of a create that went through getting lost: now, or on
          // the try before this one, which the server then calls a duplicate.
          if (!isWaiting || isRefusedOutright(error)) throw error
          unsettledCreates.set(key, pendingCreateSave)
          const recovery = await recoverCreatedNotebase(
            {
              getSchema: (id) => answered(orpcClient.notebase.getSchema({ id })),
              notes: {
                create: (input) => answered(orpcClient.notebaseRow.create(input, { context })),
                createMany: (input) =>
                  answered(orpcClient.notebaseRow.createMany(input, { context })),
              },
            },
            pendingCreateSave,
          )
          if (!isWaiting) throw error
          if (recovery.notebase === "gone") unsettledCreates.delete(key)
          if (recovery.notebase !== "found") throw error
          if (recovery.error !== undefined) {
            // The Notebase is there, and some of the notes are in: a card shows those as saved.
            layoutQueries.noteSaved(
              pendingCreateSave.notebaseId,
              pendingCreateSave.rows.slice(0, recovery.saved).map((row) => row.id),
            )
            throw recovery.error
          }
        }
        if (isWaiting) unsettledCreates.delete(key)
        return pendingCreateSave
      }

      startWait()
      try {
        return await Promise.race([createAndSave(), noAnswer])
      } finally {
        clearTimeout(timer)
      }
    },
    onSuccess: async (createdPendingSave, variables) => {
      // Reported before the config write: the notes are on the server now, and
      // a write that fails below reaches onError, which must not undo that.
      trackCreateAndSaveCompleted(createdPendingSave)
      layoutQueries.noteSaved(
        createdPendingSave.notebaseId,
        createdPendingSave.rows.map((row) => row.id),
      )
      // The new notebase and its cards join the combined review's count.
      void queryClient.invalidateQueries({ queryKey: orpc.notebase.list.key() })
      void queryClient.invalidateQueries({
        queryKey: orpc.srs.scheduleStatusStats.key(),
      })
      const nextConnection = buildNotebaseConnectionFromPending(
        createdPendingSave,
        variables.connectedAccount,
      )
      await setSelectionToolbarConfig(
        patchSelectionToolbarAction(selectionToolbarConfig, createdPendingSave.actionId, {
          notebaseConnection: nextConnection,
        }),
      )

      closeDialog()
      toastManager.add({
        type: "success",
        title: i18n.t("action.saveToNotebaseSuccess"),
        description: createdPendingSave.actionName,
      })
      await completeGuideDictionaryNotebaseFromPending(createdPendingSave)

      try {
        await sendMessage("openPage", {
          url: getNotebaseDetailUrl(createdPendingSave.notebaseId),
          active: true,
        })
      } catch (error) {
        log.warn("Failed to open Notebase detail page", { error })
      }
    },
    onError: (error: unknown, variables) => {
      lastCreateFailureRef.current.set(variables.pendingNotebaseSave, classifyFailureReason(error))
      if (isORPCUnauthorizedError(error)) {
        toastManager.add({
          type: "error",
          title: i18n.t("action.saveToNotebaseLoginRequired"),
        })
        return
      }

      if (isORPCNoteLimitExceededError(error)) {
        showNotebaseLimitExceededToast()
        return
      }

      if (isORPCForbiddenError(error)) {
        toastManager.add({ type: "error", title: i18n.t("action.saveToNotebaseAccessDenied") })
        return
      }

      // The Notebase was just created from the action, so a rejected cell is
      // the answer's value, not the connection.
      if (isORPCValidationError(error)) {
        toastManager.add({
          type: "error",
          title: i18n.t("action.saveToNotebaseInvalidContent"),
        })
        return
      }

      toastManager.add({
        type: "error",
        title: i18n.t("action.saveToNotebaseFailed"),
        description: error instanceof Error ? error.message : undefined,
      })
    },
  })

  const handleCreateAndSave = () => {
    if (pendingNotebaseSave?.kind !== "create_notebase") {
      return
    }

    if (!currentAccount) {
      toastManager.add({ type: "error", title: i18n.t("action.saveToNotebaseLoginRequired") })
      return
    }

    createAndSaveMutation.mutate({ pendingNotebaseSave, connectedAccount: currentAccount })
  }

  const handleLoginWithPending = async (pendingSave: PendingNotebaseSave) => {
    if (!pendingSave) {
      return
    }

    setIsPreparingLogin(true)
    try {
      await setPendingNotebaseSave(pendingSave)

      const loginUrl = new URL("/log-in", env.WXT_WEBSITE_URL)
      loginUrl.searchParams.set("redirectTo", "/home")

      await sendMessage("openPage", {
        url: loginUrl.toString(),
        active: true,
      })

      closeDialog()
      toastManager.add({
        type: "success",
        title: i18n.t("action.saveToNotebasePendingLogin"),
        description:
          pendingSave.kind === "save_to_connected_notebase"
            ? i18n.t("action.saveToNotebasePendingConnectedLoginDescription")
            : i18n.t("action.saveToNotebasePendingLoginDescription"),
      })
    } catch (error) {
      toastManager.add({
        type: "error",
        title: i18n.t("action.saveToNotebaseFailed"),
        description: error instanceof Error ? error.message : undefined,
      })
    } finally {
      setIsPreparingLogin(false)
    }
  }

  const handleLoginAndAutoCreate = async () => {
    if (pendingNotebaseSave?.kind !== "create_notebase") {
      return
    }

    await handleLoginWithPending(pendingNotebaseSave)
  }

  const handleLoginAndContinueConnectedSave = async () => {
    if (pendingNotebaseSave?.kind !== "save_to_connected_notebase") {
      return
    }

    await handleLoginWithPending(pendingNotebaseSave)
  }

  const handleConnectExisting = () => {
    if (!pendingNotebaseSave) {
      return
    }

    trackLeftWithoutSaving()
    closeDialog()
    void sendMessage("openOptionsPage", {
      route: buildCustomActionOptionsRoute(pendingNotebaseSave.actionId, {
        tab: "save",
        card: "notebase",
      }),
    })
  }

  const isCreateFlowBusy = createAndSaveMutation.isPending || isPreparingLogin
  const connectedAccount =
    dialogState.open && "connectedAccount" in dialogState ? dialogState.connectedAccount : undefined
  const dialogTitle =
    mode === "connected_login_required"
      ? i18n.t("action.saveToNotebaseLoginConnectedTitle")
      : mode === "foreign_connection"
        ? i18n.t("action.saveToNotebaseConnectionUnavailableTitle")
        : i18n.t("action.saveToNotebaseCreateTitle")
  const primaryButtonLabel = isCreateFlowBusy
    ? i18n.t("action.saveToNotebaseSaving")
    : mode === "connected_login_required"
      ? i18n.t("action.saveToNotebaseLoginAndSave")
      : isAuthenticated
        ? i18n.t("action.saveToNotebaseCreateAndSaveShort")
        : i18n.t("action.saveToNotebaseLoginAndCreate")

  return (
    <Dialog
      open={dialogState.open}
      onOpenChange={(open) => {
        // Not while it saves (SAVE_WAIT_MS at most): closed then, the card
        // that asked would never hear that its notes went in.
        if (!open && !isCreateFlowBusy) {
          trackLeftWithoutSaving()
          closeDialog()
        }
      }}
    >
      <DialogContent
        container={shadowWrapper ?? document.body}
        className={`${SELECTION_CONTENT_OVERLAY_LAYERS.popoverOverlay} pointer-events-auto sm:max-w-lg`}
        // Clear of the side panel in a page while it is open.
        style={{ left: CENTERED_LEFT_OF_IN_PAGE_PANEL }}
        forceRenderOverlay
        overlayClassName={`${SELECTION_CONTENT_OVERLAY_LAYERS.popoverOverlay} pointer-events-auto`}
        showCloseButton={false}
      >
        <DialogHeader>
          <DialogTitle>{dialogTitle}</DialogTitle>
          <DialogDescription>
            {mode === "connected_login_required" && (
              <span className="flex flex-col gap-2">
                <span>{i18n.t("action.saveToNotebaseLoginConnectedDescription")}</span>
                <ConnectedAccountDisplay account={connectedAccount} />
              </span>
            )}
            {mode === "foreign_connection" && (
              <span className="flex flex-col gap-2">
                <span>{i18n.t("action.saveToNotebaseAccountUnavailableDescription")}</span>
                <ConnectedAccountDisplay account={connectedAccount} />
              </span>
            )}
            {mode === "create_or_connect" && i18n.t("action.saveToNotebaseCreateDescription")}
          </DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <Button
            type="button"
            variant="brand"
            disabled={isCreateFlowBusy}
            onClick={() => {
              if (mode === "connected_login_required") {
                void handleLoginAndContinueConnectedSave()
                return
              }

              if (isAuthenticated) {
                handleCreateAndSave()
                return
              }

              void handleLoginAndAutoCreate()
            }}
          >
            {primaryButtonLabel}
          </Button>
          <Button
            type="button"
            variant="outline"
            disabled={isCreateFlowBusy}
            onClick={handleConnectExisting}
          >
            {mode === "connected_login_required"
              ? i18n.t("action.saveToNotebaseGoConfigure")
              : i18n.t("action.saveToNotebaseConnectExisting")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
