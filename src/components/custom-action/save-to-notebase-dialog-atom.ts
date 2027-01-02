import type { SelectionToolbarCustomActionNotebaseAccount } from "@/types/config/selection-toolbar"
import type {
  PendingConnectedNotebaseSave,
  PendingCreateNotebaseSave,
} from "@/utils/notebase/pending-save"
import { atom } from "jotai"

export type SaveToNotebaseAnalyticsSource = "note_suggestion"

export type SaveToNotebaseDialogState =
  | { open: false }
  | {
      open: true
      mode: "create_or_connect"
      pendingNotebaseSave: PendingCreateNotebaseSave
    }
  | {
      open: true
      mode: "connected_login_required"
      pendingNotebaseSave: PendingConnectedNotebaseSave
      connectedAccount: SelectionToolbarCustomActionNotebaseAccount
    }
  | {
      open: true
      mode: "foreign_connection"
      pendingNotebaseSave: PendingCreateNotebaseSave
      connectedAccount: SelectionToolbarCustomActionNotebaseAccount
    }

export const saveToNotebaseDialogAtom = atom<SaveToNotebaseDialogState>({ open: false })

/**
 * By account and action (`unsettledCreateKey`): the create the action's dialog
 * last asked the server for without learning what became of it. The answer
 * may have been lost with the Notebase made, so the next dialog asks for the
 * same Notebase, columns and notes (`again` of `createPendingNotebaseSave`)
 * and finds them there, where a new one would be a second Notebase, or be
 * refused for the notes the first one holds. Forgotten once a create goes
 * through, or the server turns out to have no such Notebase: kept then, it
 * would fail every later create.
 */
export const unsettledCreates = new Map<string, PendingCreateNotebaseSave>()

/** Another account's Notebase is nothing this one can ask for again. */
export const unsettledCreateKey = (accountId: string, actionId: string) =>
  `${accountId}\n${actionId}`

export const isSaveToNotebaseDialogOpenAtom = atom((get) => get(saveToNotebaseDialogAtom).open)
