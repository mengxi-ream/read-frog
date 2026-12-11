import type {
  SelectionToolbarCustomAction,
  SelectionToolbarCustomActionOutputType,
} from "@/types/config/selection-toolbar"
import { sanitizeCustomActionNotebaseConnection } from "./connection"

/** A note as a save takes it: its values keyed by output-field name. */
export type NoteValues = Record<string, unknown>

/** What the reader typed over a note's values, by output-field name. */
export type NoteEdits = Readonly<Record<string, string>>

export interface NoteEditField {
  /** The output field's name, which keys the note's value. */
  name: string
  /** The column the value is saved to, by the name it had when the action was connected. */
  label: string
  type: SelectionToolbarCustomActionOutputType
  /** "selection" for a field holding the text the run was made from. */
  source?: "selection"
}

/**
 * The fields a save of `action`'s notes writes, in the action's order: the
 * ones mapped to a column of the connected Notebase, or every field when there
 * is no connection, since the save then creates a Notebase with a column for
 * each (createPendingNotebaseSave).
 */
export function getSavedNoteFields(action: SelectionToolbarCustomAction): NoteEditField[] {
  const connection = sanitizeCustomActionNotebaseConnection(
    action.notebaseConnection,
    action.outputSchema,
  )
  if (!connection) {
    return action.outputSchema.map((field) => ({
      name: field.name,
      label: field.name,
      type: field.type,
      source: field.source,
    }))
  }

  const columnNames = new Map(
    connection.mappings.map((mapping) => [
      mapping.localFieldId,
      mapping.notebaseColumnNameSnapshot,
    ]),
  )
  return action.outputSchema.flatMap((field) => {
    const label = columnNames.get(field.id)
    return label === undefined
      ? []
      : [{ name: field.name, label, type: field.type, source: field.source }]
  })
}

/**
 * Whether a value is data the card reads rather than text: a JSON array or
 * object written into a string field, such as where the term stands in the
 * sentence or a sentence's annotations. Edited by hand it would break the card,
 * so it is saved as it is and not offered for editing.
 */
export function isCardDataValue(value: unknown): boolean {
  if (typeof value !== "string") {
    return false
  }

  const text = value.trim()
  if (!text.startsWith("[") && !text.startsWith("{")) {
    return false
  }

  try {
    const parsed: unknown = JSON.parse(text)
    return typeof parsed === "object" && parsed !== null
  } catch {
    return false
  }
}

/**
 * The saved fields of `note` a reader can edit: all but its card data and the
 * fields holding the selection. Those come from the run, and the card shows
 * them from it; the selection is fixed above the card and run again with
 * Regenerate, which also redoes what the answer says about it.
 */
export function getEditableNoteFields(
  fields: readonly NoteEditField[],
  note: NoteValues,
): NoteEditField[] {
  return fields.filter(
    (field) => field.source !== "selection" && !isCardDataValue(note[field.name]),
  )
}

/** A value as the editor shows it. */
export function noteValueToText(value: unknown): string {
  if (typeof value === "string") {
    return value
  }
  if (typeof value === "number" || typeof value === "boolean") {
    return String(value)
  }

  return value === null || value === undefined ? "" : (JSON.stringify(value) ?? "")
}

function parseNumberText(text: string): number | null | undefined {
  const trimmed = text.trim()
  if (trimmed === "") {
    return null
  }

  const value = Number(trimmed)
  return Number.isFinite(value) ? value : undefined
}

export interface EditedNote {
  values: NoteValues
  /** Whether any value differs from the one the note came with. */
  edited: boolean
  /** Number fields whose text is not a number: the note cannot be saved until they are fixed. */
  invalidFieldNames: string[]
}

/**
 * `note` with the reader's edits put in. A field's text replaces its value only
 * when it reads differently from it, so opening the editor changes nothing by
 * itself. A number field takes its text as a number, and an empty one as no
 * value.
 */
export function applyNoteEdits(
  note: NoteValues,
  edits: NoteEdits | undefined,
  fields: readonly NoteEditField[],
): EditedNote {
  const values: NoteValues = { ...note }
  const invalidFieldNames: string[] = []
  let edited = false

  for (const field of fields) {
    const text = edits?.[field.name]
    if (text === undefined || text === noteValueToText(note[field.name])) {
      continue
    }

    if (field.type === "number") {
      const value = parseNumberText(text)
      if (value === undefined) {
        invalidFieldNames.push(field.name)
        continue
      }
      if (value === note[field.name]) {
        continue
      }
      values[field.name] = value
    } else {
      values[field.name] = text
    }
    edited = true
  }

  return { values, edited, invalidFieldNames }
}
