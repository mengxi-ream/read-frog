import type { NotebaseRowCreateInput } from "@read-frog/api-contract"
import type { NoteOriginInput, NoteSaveSurface } from "@read-frog/definitions"
import type { SaveToNotebaseAnalyticsSource } from "./save-to-notebase-dialog-atom"
import type { AnalyticsFailureReason, SurfaceByFeature } from "@/types/analytics"
import type {
  SelectionToolbarCustomAction,
  SelectionToolbarCustomActionNotebaseAccount,
  SelectionToolbarCustomActionNotebaseConnection,
} from "@/types/config/selection-toolbar"
import type { GuideDictionaryNotebaseTracking } from "@/utils/guide/dictionary-notebase"
import { useMutation, useQueryClient } from "@tanstack/react-query"
import { useSetAtom, useStore } from "jotai"
import { useState } from "react"
import { toastManager } from "@/components/ui/base-ui/toast"
import { ANALYTICS_SURFACE } from "@/types/analytics"
import { classifyFailureReason } from "@/utils/analytics-failure-reason"
import { configFieldsAtomMap } from "@/utils/atoms/config"
import { authClient } from "@/utils/auth/auth-client"
import { findSelectionToolbarAction, patchSelectionToolbarAction } from "@/utils/custom-actions"
import {
  canUseGuideDictionaryNotebaseTracking,
  getActiveGuideDictionaryNotebaseTrackingForAction,
} from "@/utils/guide/dictionary-notebase"
import { formatUiList, i18n } from "@/utils/i18n"
import { layoutQueries } from "@/utils/layout-calls/queries"
import { sendMessage } from "@/utils/message"
import { buildCustomActionOptionsRoute } from "@/utils/navigation"
import { trackNoteSaveCompleted, trackNoteSaveRequested } from "@/utils/note-save/analytics"
import {
  createNotebaseConnectedAccountSnapshot,
  sanitizeCustomActionNotebaseConnection,
} from "@/utils/notebase/connection"
import { createNotesOnce } from "@/utils/notebase/create-notes"
import {
  isORPCForbiddenError,
  isORPCNoteLimitExceededError,
  isORPCNotFoundError,
  isORPCUnauthorizedError,
  isORPCValidationError,
} from "@/utils/notebase/errors"
import { openLinkedNotebase } from "@/utils/notebase/linked-notebase"
import {
  buildNotebaseRowCells,
  getUndecidedOutputFields,
  skipNotebaseFields,
} from "@/utils/notebase/mapping"
import {
  createPendingConnectedNotebaseSave,
  createPendingNotebaseSave,
  getNotebaseDetailUrl,
} from "@/utils/notebase/pending-save"
import { orpc, orpcClient } from "@/utils/orpc/client"
import {
  showNotebaseConnectionInvalidToast,
  showNotebaseLimitExceededToast,
} from "./notebase-toasts"
import {
  saveToNotebaseDialogAtom,
  unsettledCreateKey,
  unsettledCreates,
} from "./save-to-notebase-dialog-atom"

export type SaveToNotebaseOutcome = "saved" | "dialog_opened" | "failed"

export interface SaveToNotebaseRequest {
  action: SelectionToolbarCustomAction
  /** One record per note, keyed by output-field name. */
  results: Array<Record<string, unknown>>
  /** How many of `results` the reader edited before saving. */
  editedNoteCount?: number
  analyticsSource?: SaveToNotebaseAnalyticsSource
  surface?: SurfaceByFeature["note_save"]
  /**
   * Where the notes came from, put on every note this save creates. Read by the
   * caller when the save starts: a save that waits for a sign-in or a dialog
   * finishes in the background, away from the page.
   */
  origin?: NoteOriginInput | null
  /**
   * No toast for a save that went in: the caller shows that itself (a card's
   * trigger turns to "Saved"), and a toast would cover the triggers beside it.
   * What the reader has to act on is still told.
   */
  quiet?: boolean
  /**
   * The notes' ids, one per result, from a caller that fixed them when the
   * save was first asked for: a note that is there already then counts as
   * saved, so a save tried again is not made twice.
   */
  rowIds?: readonly string[]
}

/** One direct save, as reported to the server (request header) and to analytics. */
interface DirectNoteSaveAttempt {
  surface: SurfaceByFeature["note_save"]
  saveSource: NoteSaveSurface
  isGuide: boolean
  noteCount: number
  startedAt: number
}

/** The fields a save left out without the reader having chosen to. */
interface UndecidedFields {
  actionId: string
  notebaseId: string
  fieldIds: string[]
  fieldNames: string[]
}

/**
 * One direct save and all that its outcome needs. It travels with the save:
 * one card may save for two actions at once, each with its own Notebase.
 */
interface DirectNoteSave {
  notebaseId: string
  notebaseName: string | undefined
  notes: Array<NotebaseRowCreateInput["data"]>
  rowIds: readonly string[]
  attempt: DirectNoteSaveAttempt
  quiet: boolean
  guideTracking: GuideDictionaryNotebaseTracking | null
  undecided: UndecidedFields | null
}

function toNoteSaveContext(attempt: DirectNoteSaveAttempt) {
  return { analytics: { surface: attempt.saveSource, isGuide: attempt.isGuide } }
}

/**
 * Shared save-to-notebase orchestration used by the custom action popover and
 * the note suggestion card. Behavior mirrors the original single-result flow;
 * multi-result requests batch rows through `notebaseRow.createMany`.
 */
export function useSaveToNotebase() {
  const setSelectionToolbarConfig = useSetAtom(configFieldsAtomMap.selectionToolbar)
  const setSaveToNotebaseDialog = useSetAtom(saveToNotebaseDialogAtom)
  const queryClient = useQueryClient()
  const { data: session } = authClient.useSession()
  const isAuthenticated = !!session?.user
  const currentAccount = createNotebaseConnectedAccountSnapshot(session?.user)
  const [isPreparingSave, setIsPreparingSave] = useState(false)
  const store = useStore()

  // Reads the config from the store when it runs: a save has just written the
  // refreshed connection, and a toast's button may run after other saves, so
  // the config this hook rendered with can already be stale. The field ids
  // were decided against the Notebase the save wrote to, so nothing changes
  // once the action is connected to another one.
  const updateSavedConnection = async (
    saved: { actionId: string; notebaseId: string },
    update: (
      connection: SelectionToolbarCustomActionNotebaseConnection,
    ) => SelectionToolbarCustomActionNotebaseConnection,
  ) => {
    const config = store.get(configFieldsAtomMap.selectionToolbar)
    const connection = findSelectionToolbarAction(config, saved.actionId)?.notebaseConnection
    if (connection?.notebaseId !== saved.notebaseId) {
      return
    }

    await setSelectionToolbarConfig({
      ...patchSelectionToolbarAction(config, saved.actionId, {
        notebaseConnection: update(connection),
      }),
    })
  }

  const completeGuideDictionaryNotebase = (
    tracking: GuideDictionaryNotebaseTracking,
    notebaseId: string,
  ) => {
    void sendMessage("completeGuideDictionaryNotebase", {
      trackingId: tracking.id,
      actionId: tracking.actionId,
      notebaseId,
      sourceUrl: tracking.sourceUrl,
    }).catch(() => {})
  }

  const handleSaveSuccess = ({
    notebaseId,
    notebaseName,
    rowIds,
    attempt,
    quiet,
    guideTracking,
    undecided,
  }: DirectNoteSave) => {
    trackNoteSaveCompleted({ ...attempt, path: "direct" })
    layoutQueries.noteSaved(notebaseId, rowIds)
    // The new note's cards join the combined review's count unless its
    // notebase is asleep. The count only covers the notebases in this page's
    // cached list, which can predate the connected one (made in another tab or
    // on the website), so the list refreshes too.
    void queryClient.invalidateQueries({ queryKey: orpc.notebase.list.key() })
    void queryClient.invalidateQueries({
      queryKey: orpc.srs.scheduleStatusStats.key(),
    })
    const notebaseUrl = getNotebaseDetailUrl(notebaseId)
    if (guideTracking) {
      completeGuideDictionaryNotebase(guideTracking, notebaseId)
    }
    if (undecided) {
      // Names the fields the note left out without the reader having chosen
      // to, on every save until each one is mapped or skipped: a connection
      // that lost its mappings shows on the first save rather than in a
      // Notebase of bare terms. Closing the toast decides nothing.
      const warningToastId = toastManager.add({
        type: "warning",
        title: i18n.t("action.saveToNotebaseUndecidedTitle"),
        description: formatUiList(undecided.fieldNames),
        actionProps: {
          children: i18n.t("action.saveToNotebaseSkipUndecided"),
          onClick: () => {
            toastManager.close(warningToastId)
            // A field mapped since the save is decided; skipping it would
            // drop the column the reader just picked.
            void updateSavedConnection(undecided, (connection) =>
              skipNotebaseFields(
                connection,
                undecided.fieldIds.filter(
                  (fieldId) =>
                    !connection.mappings.some((mapping) => mapping.localFieldId === fieldId),
                ),
              ),
            )
          },
        },
        data: {
          secondaryActions: [
            {
              children: i18n.t("action.saveToNotebaseGoConfigure"),
              onClick: () => {
                toastManager.close(warningToastId)
                void sendMessage("openOptionsPage", {
                  route: buildCustomActionOptionsRoute(undecided.actionId, {
                    tab: "save",
                    card: "notebase",
                  }),
                })
              },
            },
          ],
        },
      })
      return
    }
    if (quiet) return
    const toastId = toastManager.add({
      type: "success",
      title: i18n.t("action.saveToNotebaseSuccess"),
      description: notebaseName,
      actionProps: {
        children: i18n.t("action.openNotebase"),
        onClick: () => {
          toastManager.close(toastId)
          void sendMessage("openPage", {
            url: notebaseUrl,
            active: true,
          })
        },
      },
    })
  }

  const handleSaveError = (error: unknown, attempt: DirectNoteSaveAttempt) => {
    trackNoteSaveCompleted({
      ...attempt,
      path: "direct",
      failureReason: classifyFailureReason(error),
    })
    if (isORPCUnauthorizedError(error)) {
      toastManager.add({ type: "error", title: i18n.t("action.saveToNotebaseLoginRequired") })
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

    if (isORPCNotFoundError(error)) {
      toastManager.add({
        type: "error",
        title: i18n.t("action.saveToNotebaseTableUnavailable"),
      })
      return
    }

    // The mappings were checked against a fresh schema just before the write,
    // so a cell the server rejects holds a value the column cannot take: the
    // answer is at fault, not the connection.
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
  }

  // A plain mutation rather than the oRPC query utils: each call carries its
  // own save context, which the utils only accept once per mutation.
  const saveMutation = useMutation({
    meta: {
      suppressToast: true,
    },
    mutationFn: async ({ notebaseId, notes, rowIds, attempt }: DirectNoteSave) => {
      const context = toNoteSaveContext(attempt)
      const { saved, error } = await createNotesOnce(
        {
          create: (input) => orpcClient.notebaseRow.create(input, { context }),
          createMany: (input) => orpcClient.notebaseRow.createMany(input, { context }),
        },
        notebaseId,
        notes,
      )
      if (error === undefined) return
      // The save failed, with some of its notes in: a card shows those as saved.
      if (saved > 0) layoutQueries.noteSaved(notebaseId, rowIds.slice(0, saved))
      throw error
    },
    onSuccess: (_data, saved) => {
      handleSaveSuccess(saved)
    },
    onError: (error, failed) => {
      handleSaveError(error, failed.attempt)
    },
  })

  // Returns null synchronously when guide tracking does not apply, so dialog
  // opens on the common path stay synchronous within the click event.
  const getGuideDictionaryNotebaseTracking = (actionId: string) => {
    const currentUrl = window.location.href
    if (!canUseGuideDictionaryNotebaseTracking(actionId, currentUrl)) {
      return null
    }

    return getActiveGuideDictionaryNotebaseTrackingForAction(actionId, currentUrl)
  }

  const save = async (request: SaveToNotebaseRequest): Promise<SaveToNotebaseOutcome> => {
    const { action, results, analyticsSource, rowIds } = request
    const origin = request.origin ?? undefined
    const originField = origin ? { origin } : {}
    const surface = request.surface ?? ANALYTICS_SURFACE.SELECTION_TOOLBAR
    if (results.length === 0) {
      return "failed"
    }

    const startedAt = Date.now()
    const saveSource: NoteSaveSurface = analyticsSource ?? "custom_action"
    trackNoteSaveRequested({
      surface,
      saveSource,
      noteCount: results.length,
      editedNoteCount: request.editedNoteCount ?? 0,
    })

    // A failure before the row write ends the request here, so it reports a
    // completion too: a request without one should only mean an abandoned login.
    const trackFailedBeforeWrite = (failureReason: AnalyticsFailureReason) => {
      void (async () => {
        const trackingLookup = getGuideDictionaryNotebaseTracking(action.id)
        const tracking = trackingLookup ? await trackingLookup.catch(() => null) : null
        trackNoteSaveCompleted({
          surface,
          saveSource,
          isGuide: tracking !== null,
          noteCount: results.length,
          startedAt,
          path: "direct",
          failureReason,
        })
      })()
    }

    const unsettledCreate = currentAccount
      ? unsettledCreates.get(unsettledCreateKey(currentAccount.id, action.id))
      : undefined

    const openCreateOrConnectDialog = async () => {
      const trackingLookup = getGuideDictionaryNotebaseTracking(action.id)
      const guideDictionaryNotebaseTracking = trackingLookup ? await trackingLookup : null
      setSaveToNotebaseDialog({
        open: true,
        mode: "create_or_connect",
        pendingNotebaseSave: createPendingNotebaseSave(action, results, startedAt, {
          guideDictionaryNotebaseTracking: guideDictionaryNotebaseTracking ?? undefined,
          saveSource,
          analyticsSurface: surface,
          origin,
          rowIds,
          again: unsettledCreate,
        }),
      })
      return "dialog_opened" as const
    }

    const openForeignConnectionDialog = async (
      connectedAccount: SelectionToolbarCustomActionNotebaseAccount,
    ) => {
      const trackingLookup = getGuideDictionaryNotebaseTracking(action.id)
      const guideDictionaryNotebaseTracking = trackingLookup ? await trackingLookup : null
      setSaveToNotebaseDialog({
        open: true,
        mode: "foreign_connection",
        pendingNotebaseSave: createPendingNotebaseSave(action, results, startedAt, {
          guideDictionaryNotebaseTracking: guideDictionaryNotebaseTracking ?? undefined,
          saveSource,
          analyticsSurface: surface,
          origin,
          rowIds,
          again: unsettledCreate,
        }),
        connectedAccount,
      })
      return "dialog_opened" as const
    }

    const connection = sanitizeCustomActionNotebaseConnection(
      action.notebaseConnection,
      action.outputSchema,
    )

    if (!connection) {
      return openCreateOrConnectDialog()
    }

    // Every field set to "don't save" leaves nothing to write, signed in or
    // not, and the connection itself is fine: say so rather than ask the
    // reader to log in for it, or call the connection out of date.
    if (connection.mappings.length === 0) {
      trackFailedBeforeWrite("validation")
      showNotebaseConnectionInvalidToast(action.id, i18n.t("action.saveToNotebaseNoFieldSaved"))
      return "failed"
    }

    if (!isAuthenticated) {
      const trackingLookup = getGuideDictionaryNotebaseTracking(action.id)
      const guideDictionaryNotebaseTracking = trackingLookup ? await trackingLookup : null
      const pendingNotebaseSave = createPendingConnectedNotebaseSave(
        action,
        connection,
        results,
        startedAt,
        {
          guideDictionaryNotebaseTracking: guideDictionaryNotebaseTracking ?? undefined,
          saveSource,
          analyticsSurface: surface,
          origin,
          rowIds,
        },
      )
      setSaveToNotebaseDialog({
        open: true,
        mode: "connected_login_required",
        pendingNotebaseSave,
        connectedAccount: pendingNotebaseSave.connectionSnapshot.connectedAccount,
      })
      return "dialog_opened"
    }

    if (!currentAccount) {
      trackFailedBeforeWrite("auth_required")
      toastManager.add({ type: "error", title: i18n.t("action.saveToNotebaseLoginRequired") })
      return "failed"
    }

    setIsPreparingSave(true)
    try {
      const linked = await openLinkedNotebase(store, action, connection, currentAccount)

      if (linked.kind === "notebase_unavailable") {
        return await openCreateOrConnectDialog()
      }

      if (linked.kind === "foreign_account") {
        return await openForeignConnectionDialog(connection.connectedAccount)
      }

      if (linked.kind === "mappings_invalid") {
        trackFailedBeforeWrite("validation")
        showNotebaseConnectionInvalidToast(action.id)
        return "failed"
      }

      const { action: linkedAction, schema } = linked
      const { notebaseConnection } = linkedAction
      const cellsList = results.map(
        (result) => buildNotebaseRowCells(linkedAction, schema, result).cells,
      )
      const undecidedFields = getUndecidedOutputFields(linkedAction)
      const trackingLookup = getGuideDictionaryNotebaseTracking(action.id)
      const guideTracking = trackingLookup ? await trackingLookup : null

      // A row-save failure is toasted by the mutation's onError; the outer
      // catch below only handles pre-save failures (list/getSchema).
      try {
        await saveMutation.mutateAsync({
          notebaseId: notebaseConnection.notebaseId,
          notebaseName: notebaseConnection.notebaseNameSnapshot,
          notes: cellsList.map((cells, index) => ({
            ...(rowIds?.[index] ? { id: rowIds[index] } : {}),
            cells,
            ...originField,
          })),
          rowIds: rowIds ?? [],
          attempt: {
            surface,
            saveSource,
            isGuide: guideTracking !== null,
            noteCount: cellsList.length,
            startedAt,
          },
          quiet: request.quiet === true,
          guideTracking,
          undecided:
            undecidedFields.length > 0
              ? {
                  actionId: action.id,
                  notebaseId: notebaseConnection.notebaseId,
                  fieldIds: undecidedFields.map((field) => field.id),
                  fieldNames: undecidedFields.map((field) => field.name),
                }
              : null,
        })
      } catch {
        return "failed"
      }

      return "saved"
    } catch (error) {
      trackFailedBeforeWrite(classifyFailureReason(error))
      if (isORPCUnauthorizedError(error)) {
        toastManager.add({
          type: "error",
          title: i18n.t("action.saveToNotebaseLoginRequired"),
        })
        return "failed"
      }

      if (isORPCForbiddenError(error)) {
        toastManager.add({ type: "error", title: i18n.t("action.saveToNotebaseAccessDenied") })
        return "failed"
      }

      if (isORPCValidationError(error)) {
        showNotebaseConnectionInvalidToast(action.id)
        return "failed"
      }

      toastManager.add({
        type: "error",
        title: i18n.t("action.saveToNotebaseFailed"),
        description: error instanceof Error ? error.message : undefined,
      })
      return "failed"
    } finally {
      setIsPreparingSave(false)
    }
  }

  return {
    save,
    isSaving: isPreparingSave || saveMutation.isPending,
    isAuthenticated,
    hasCurrentAccount: !!currentAccount,
  }
}
