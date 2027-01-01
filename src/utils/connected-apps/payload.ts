import type { NoteOriginInput } from "@read-frog/definitions"
import type { AnkiSavePayload, MaimemoSavePayload } from "./types"
import type { ActionAnkiSettings, ActionMaimemoSettings } from "@/types/config/connected-apps"
import type { SelectionToolbarCustomAction } from "@/types/config/selection-toolbar"
import { ANKI_ORIGIN_FIELD_ID } from "@/types/config/connected-apps"
import {
  getAnkiSourceFieldIds,
  getValidAnkiMappings,
  resolveMaimemoWordField,
} from "./action-settings"
import { originToAnkiHtml, textToAnkiHtml } from "./anki/note-type"

// What a save sends to the background, built where the save is pressed (a
// content script, or an extension page such as the translation hub) from the
// action's result (keyed by output field name, the reader's edits in it), the
// action's settings for the app, and where the note came from.

type Result = Record<string, unknown>
type Action = Pick<SelectionToolbarCustomAction, "outputSchema">

function valueText(value: unknown): string {
  if (typeof value === "string") return value.trim()
  if (typeof value === "number" || typeof value === "boolean") return String(value)
  return ""
}

/**
 * One note per result. Each Anki field gets the values mapped into it, in the
 * action's field order and then where the note came from, one per line; a
 * field nothing is mapped into is left out of the note.
 */
export function buildAnkiSavePayload(
  action: Action,
  settings: ActionAnkiSettings,
  results: readonly Result[],
  origin: NoteOriginInput | null | undefined,
): AnkiSavePayload {
  const order = getAnkiSourceFieldIds(action)
  const mappings = getValidAnkiMappings(action, settings).toSorted(
    (a, b) => order.indexOf(a.fieldId) - order.indexOf(b.fieldId),
  )
  const fieldNameById = new Map(action.outputSchema.map((field) => [field.id, field.name]))
  const requiredFields = [...new Set(mappings.map((mapping) => mapping.ankiField))]

  const notes = results.map((result) => {
    const parts = new Map<string, string[]>(requiredFields.map((field) => [field, []]))
    for (const mapping of mappings) {
      const html =
        mapping.fieldId === ANKI_ORIGIN_FIELD_ID
          ? originToAnkiHtml(origin)
          : textToAnkiHtml(valueText(result[fieldNameById.get(mapping.fieldId) ?? ""]))
      if (html) parts.get(mapping.ankiField)?.push(html)
    }
    return {
      fields: Object.fromEntries([...parts].map(([field, values]) => [field, values.join("<br>")])),
    }
  })

  return {
    app: "anki",
    deckName: settings.deckName,
    modelName: settings.modelName,
    ...(settings.createdModelFields && { createModelFields: settings.createdModelFields }),
    requiredFields,
    notes,
  }
}

/**
 * The word of each result that has one, from the action's word field, for its
 * notepad: each word once. `resultIndexes` says which results a word came
 * from, by the word's place in `words`.
 */
export function buildMaimemoSavePayload(
  action: Action,
  settings: ActionMaimemoSettings,
  notepadId: string,
  results: readonly Result[],
): { payload: MaimemoSavePayload; resultIndexes: number[][] } {
  const field = resolveMaimemoWordField(action, settings)
  const indexesByWord = new Map<string, number[]>()
  results.forEach((result, index) => {
    const word = field ? valueText(result[field.name]) : ""
    if (word === "") return
    const indexes = indexesByWord.get(word)
    if (indexes) indexes.push(index)
    else indexesByWord.set(word, [index])
  })
  return {
    payload: { app: "maimemo", notepadId, words: [...indexesByWord.keys()] },
    resultIndexes: [...indexesByWord.values()],
  }
}
