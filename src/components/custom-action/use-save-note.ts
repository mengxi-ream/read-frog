import type { NoteSaveSurface } from "@read-frog/definitions"
import type { SaveToNotebaseOutcome, SaveToNotebaseRequest } from "./use-save-to-notebase"
import type { ConnectedAppId, SaveDestination } from "@/types/config/connected-apps"
import type { ConnectedAppStates } from "@/utils/connected-apps/action-settings"
import type { ConnectedAppError } from "@/utils/connected-apps/types"
import { useStore } from "jotai"
import { useState } from "react"
import { ANALYTICS_SURFACE } from "@/types/analytics"
import { configFieldsAtomMap, writeConfigAtom } from "@/utils/atoms/config"
import {
  getAnkiSourceFieldName,
  getEffectiveSaveDestination,
  getUndecidedAnkiFieldIds,
  withUndecidedAnkiFieldsSkipped,
} from "@/utils/connected-apps/action-settings"
import { getConnectedAppPlace, saveResultsToConnectedApp } from "@/utils/connected-apps/save"
import {
  findSelectionToolbarAction,
  getSelectionToolbarActions,
  patchSelectionToolbarAction,
} from "@/utils/custom-actions"
import { i18n } from "@/utils/i18n"
import { trackNoteSaveCompleted, trackNoteSaveRequested } from "@/utils/note-save/analytics"
import {
  getConnectedAppFailureReason,
  openConnectedAppActionSettings,
  openConnectedAppErrorSettings,
  showAnkiSavedUndecidedToast,
  showConnectedAppFailedToast,
  showConnectedAppSavedToast,
  showPartlySavedToast,
} from "./connected-app-toasts"
import { useSaveToNotebase } from "./use-save-to-notebase"

export interface SaveNoteRequest extends SaveToNotebaseRequest {
  /** Where to save this once. Left out: the action's default destination. */
  destination?: SaveDestination
  /**
   * Told what became of a save the reader starts again from a failed save's
   * toast (Retry, or the Notebase instead), and where it went. By then this
   * request's own `save()` has returned "failed".
   */
  onRetried?: (outcome: SaveToNotebaseOutcome, destination: SaveDestination) => void
}

/** What became of a save, for a caller that shows each note's own outcome. */
export interface SaveNoteResult {
  outcome: SaveToNotebaseOutcome
  /** Where it went, or would have. */
  destination: SaveDestination
  /**
   * With "saved": the notes the app did not take though it took others, by
   * their place in the request's `results`, and why.
   */
  notSaved?: { noteIndexes: number[]; error: ConnectedAppError }
  /** With "failed": why, when it was an app that failed. */
  error?: ConnectedAppError
}

/**
 * Saves an action's result to one destination: the action's default, or the
 * one a request names. The Notebase goes through `useSaveToNotebase`, as it
 * always has; Anki and Maimemo go through the background, which calls them.
 * Anki needs no Read Frog account. Maimemo is connected through one, and the
 * background gets its token from it.
 */
export function useSaveNote() {
  const notebase = useSaveToNotebase()
  const store = useStore()
  const [savingApp, setSavingApp] = useState<ConnectedAppId | null>(null)

  /**
   * Read now, not from the render: the reader may have just connected Anki in
   * the options page. Maimemo's connection is the account's, which the
   * background asks when it saves.
   */
  const readConnected = (): ConnectedAppStates => ({
    anki: store.get(configFieldsAtomMap.connectedApps).anki.connected,
    maimemo: true,
  })

  /** Leaves out the fields still undecided when the reader asks, not when the toast came. */
  const skipUndecidedAnkiFields = (actionId: string) => {
    void store
      .set(writeConfigAtom, (current) => {
        const latest = findSelectionToolbarAction(current.selectionToolbar, actionId)
        if (!latest?.anki) return {}
        return {
          selectionToolbar: patchSelectionToolbarAction(current.selectionToolbar, actionId, {
            anki: withUndecidedAnkiFieldsSkipped(latest, latest.anki),
          }),
        }
      })
      .catch(() => {})
  }

  /**
   * After a save that found the notepad renamed in Maimemo: every action that
   * saves to it shows the new title. One switched to another notepad since
   * keeps its own.
   */
  const refreshMaimemoNotepadTitle = (notepadId: string, notepadTitle: string) => {
    void store
      .set(writeConfigAtom, (current) => {
        let selectionToolbar = current.selectionToolbar
        for (const each of getSelectionToolbarActions(selectionToolbar)) {
          if (each.maimemo?.notepadId !== notepadId || each.maimemo.notepadTitle === notepadTitle) {
            continue
          }
          selectionToolbar = patchSelectionToolbarAction(selectionToolbar, each.id, {
            maimemo: { ...each.maimemo, notepadTitle },
          })
        }
        return selectionToolbar === current.selectionToolbar ? {} : { selectionToolbar }
      })
      .catch(() => {})
  }

  const saveNotes = async (request: SaveNoteRequest): Promise<SaveNoteResult> => {
    const { destination: requested, onRetried: _onRetried, ...notebaseRequest } = request
    const destination = requested ?? getEffectiveSaveDestination(readConnected(), request.action)
    return destination === "notebase"
      ? { outcome: await notebase.save(notebaseRequest), destination }
      : saveToApp(destination, request)
  }

  const save = async (request: SaveNoteRequest): Promise<SaveToNotebaseOutcome> =>
    (await saveNotes(request)).outcome

  const saveToApp = async (
    app: ConnectedAppId,
    request: SaveNoteRequest,
  ): Promise<SaveNoteResult> => {
    const { results } = request
    if (results.length === 0) return { outcome: "failed", destination: app }
    const startedAt = Date.now()
    const surface = request.surface ?? ANALYTICS_SURFACE.SELECTION_TOOLBAR
    const saveSource: NoteSaveSurface = request.analyticsSource ?? "custom_action"
    const tracked = { surface, saveSource, noteCount: results.length, destination: app }
    trackNoteSaveRequested({ ...tracked, editedNoteCount: request.editedNoteCount ?? 0 })

    const connected = readConnected()
    const action =
      findSelectionToolbarAction(
        store.get(configFieldsAtomMap.selectionToolbar),
        request.action.id,
      ) ?? request.action

    const place = getConnectedAppPlace(action, app)
    setSavingApp(app)
    const result = await saveResultsToConnectedApp({
      action,
      app,
      connected,
      results,
      origin: request.origin,
    })
    setSavingApp(null)
    const openSettings = (error: ConnectedAppError) =>
      openConnectedAppErrorSettings(app, error, action.id, connected[app])

    if (result.ok) {
      trackNoteSaveCompleted({
        ...tracked,
        path: "direct",
        isGuide: false,
        startedAt,
        ...(result.saved === 0 && result.duplicates > 0 && { duplicate: true }),
      })
      const { notSaved } = result
      if (notSaved) {
        // Only the notes that didn't go in, so none is saved twice. What this
        // request's caller shows already says saved.
        const indexes = new Set(notSaved.noteIndexes)
        const saveRestTo = (destination: SaveDestination) => {
          void save({
            ...request,
            results: results.filter((_result, index) => indexes.has(index)),
            destination,
            onRetried: undefined,
          })
        }
        showPartlySavedToast(
          app,
          indexes.size,
          notSaved.error,
          {
            retry: () => saveRestTo(app),
            saveToNotebase: () => saveRestTo("notebase"),
            openSettings: () => openSettings(notSaved.error),
          },
          notSaved.words ?? [],
        )
        return { outcome: "saved", destination: app, notSaved }
      }
      const undecided =
        app === "anki" && action.anki && result.saved > 0
          ? getUndecidedAnkiFieldIds(action, action.anki)
          : []
      if (undecided.length > 0) {
        const originFieldName = i18n.t("connectedApps.anki.originField")
        showAnkiSavedUndecidedToast(
          undecided.map((fieldId) => getAnkiSourceFieldName(action, fieldId, originFieldName)),
          {
            skipUndecided: () => skipUndecidedAnkiFields(action.id),
            openSettings: () => openConnectedAppActionSettings("anki", action.id),
          },
        )
      } else if (!request.quiet) {
        showConnectedAppSavedToast(app, result, result.notepadTitle || place)
      }
      const notepadId = app === "maimemo" ? action.maimemo?.notepadId : undefined
      if (notepadId && result.notepadTitle?.trim() && result.notepadTitle !== place) {
        refreshMaimemoNotepadTitle(notepadId, result.notepadTitle)
      }
      return { outcome: "saved", destination: app }
    }

    const { error } = result
    trackNoteSaveCompleted({
      ...tracked,
      path: "direct",
      isGuide: false,
      startedAt,
      failureReason: getConnectedAppFailureReason(error),
    })
    const saveAgain = (destination: SaveDestination) => {
      void save({ ...request, destination }).then((outcome) =>
        request.onRetried?.(outcome, destination),
      )
    }
    const shown = error.reason === "notepad_missing" ? { ...error, notepadTitle: place } : error
    showConnectedAppFailedToast(app, shown, {
      retry: () => saveAgain(app),
      saveToNotebase: () => saveAgain("notebase"),
      openSettings: () => openSettings(error),
    })
    return { outcome: "failed", destination: app, error }
  }

  return {
    save,
    /** As `save`, and says which notes did not go in. */
    saveNotes,
    isSaving: notebase.isSaving || savingApp !== null,
    /** The app a save is on its way to, if any. */
    savingApp,
    /** Where a save is on its way to, if one is. */
    savingTo: savingApp ?? (notebase.isSaving ? ("notebase" as const) : null),
    isAuthenticated: notebase.isAuthenticated,
    hasCurrentAccount: notebase.hasCurrentAccount,
  }
}
