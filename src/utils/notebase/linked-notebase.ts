import type { NotebaseGetSchemaOutput } from "@read-frog/api-contract"
import type { useStore } from "jotai"
import type {
  SelectionToolbarCustomAction,
  SelectionToolbarCustomActionNotebaseAccount,
  SelectionToolbarCustomActionNotebaseConnection,
} from "@/types/config/selection-toolbar"
import { configFieldsAtomMap } from "@/utils/atoms/config"
import { patchSelectionToolbarAction } from "@/utils/custom-actions"
import { orpcClient } from "@/utils/orpc/client"
import {
  classifyConnectedNotebaseOwnership,
  isConnectedNotebaseInList,
  refreshNotebaseConnectionAccountSnapshot,
} from "./connection"
import { isORPCNotFoundError } from "./errors"
import { validateNotebaseMappings } from "./mapping"

/** The Notebase an action is linked to, as the server has it now. */
export type LinkedNotebase =
  | {
      kind: "ready"
      /** The action with its link's names brought up to date, as the config has it now. */
      action: SelectionToolbarCustomAction & {
        notebaseConnection: SelectionToolbarCustomActionNotebaseConnection
      }
      schema: NotebaseGetSchemaOutput
    }
  /** Deleted, or out of this account's reach. */
  | { kind: "notebase_unavailable" }
  | { kind: "foreign_account" }
  | { kind: "mappings_invalid" }

/** Reads it, and keeps its name and the account in the link. Rejects when the server can't be asked. */
export async function openLinkedNotebase(
  store: ReturnType<typeof useStore>,
  action: SelectionToolbarCustomAction,
  connection: SelectionToolbarCustomActionNotebaseConnection,
  currentAccount: SelectionToolbarCustomActionNotebaseAccount,
): Promise<LinkedNotebase> {
  let schema: NotebaseGetSchemaOutput
  try {
    const notebases = await orpcClient.notebase.list({})
    const ownership = classifyConnectedNotebaseOwnership({
      connection,
      currentAccount,
      isOwned: isConnectedNotebaseInList(connection, notebases),
    })
    if (ownership.kind !== "owned") return { kind: ownership.kind }
    schema = await orpcClient.notebase.getSchema({ id: connection.notebaseId })
  } catch (error) {
    if (isORPCNotFoundError(error)) return { kind: "notebase_unavailable" }
    throw error
  }

  const notebaseConnection = refreshNotebaseConnectionAccountSnapshot(
    connection,
    currentAccount,
    schema.name,
  )
  // From the store, not the caller's render: a toast's "Save to Notebase instead"
  // saves after the reader may have changed other settings.
  await store.set(configFieldsAtomMap.selectionToolbar, {
    ...patchSelectionToolbarAction(store.get(configFieldsAtomMap.selectionToolbar), action.id, {
      notebaseConnection,
    }),
  })
  const linked = { ...action, notebaseConnection }
  return validateNotebaseMappings(linked, schema).kind === "valid"
    ? { kind: "ready", action: linked, schema }
    : { kind: "mappings_invalid" }
}
