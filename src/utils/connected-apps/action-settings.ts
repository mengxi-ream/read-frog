import type {
  ActionAnkiSettings,
  ActionMaimemoSettings,
  ConnectedAppId,
  SaveDestination,
} from "@/types/config/connected-apps"
import type {
  SelectionToolbarCustomAction,
  SelectionToolbarCustomActionOutputField,
} from "@/types/config/selection-toolbar"
import { ANKI_ORIGIN_FIELD_ID } from "@/types/config/connected-apps"
import { isCardJsonField, isWordListField } from "@/utils/layout-host/slots"
import { sanitizeAnkiFieldNames } from "./anki/note-type"

// What an action's settings for each connected app mean: whether it can save
// there, where its save button saves, and what a newly turned-on app starts
// with.

type ActionSaveSettings = Pick<
  SelectionToolbarCustomAction,
  "outputSchema" | "saveDestination" | "anki" | "maimemo"
>

/**
 * Which apps are connected, as far as the caller knows: Anki from the
 * settings, Maimemo from the reader's Read Frog account, which keeps its
 * connection (see `useMaimemoConnected`).
 */
export type ConnectedAppStates = Record<ConnectedAppId, boolean>

/**
 * The field whose value is the word Maimemo saves: the one the reader picked,
 * or else a dictionary's term field. Null when the action has neither.
 */
export function resolveMaimemoWordField(
  action: Pick<SelectionToolbarCustomAction, "outputSchema">,
  settings: Pick<ActionMaimemoSettings, "wordFieldId"> | undefined,
): SelectionToolbarCustomActionOutputField | null {
  const picked = settings?.wordFieldId
    ? action.outputSchema.find((field) => field.id === settings.wordFieldId)
    : undefined
  return picked ?? action.outputSchema.find((field) => field.id.endsWith("dictionary-term")) ?? null
}

/**
 * The fields the reader can pick the word from. Not a list of words (Sentence
 * Analysis (with Vocabulary)'s), which is JSON and no word, unless it is the
 * pick already: a setting made before stays as it is.
 */
export function getMaimemoWordFieldChoices(
  action: Pick<SelectionToolbarCustomAction, "outputSchema">,
  pickedFieldId?: string,
): SelectionToolbarCustomActionOutputField[] {
  return action.outputSchema.filter(
    (field) => !isWordListField(field) || field.id === pickedFieldId,
  )
}

/**
 * Whether the action can save to the app: the app is connected and turned on
 * for the action, and for Maimemo the action has a notepad and a word field.
 */
export function canSaveToConnectedApp(
  connected: ConnectedAppStates,
  action: ActionSaveSettings,
  app: ConnectedAppId,
): boolean {
  if (!connected[app]) return false
  if (app === "anki") return action.anki?.enabled === true
  const maimemo = action.maimemo
  return (
    maimemo?.enabled === true &&
    maimemo.notepadId !== undefined &&
    resolveMaimemoWordField(action, maimemo) !== null
  )
}

/**
 * Where the action's save button saves. A destination it cannot save to,
 * which a sync or another device's change can leave, reads as the Notebase.
 */
export function getEffectiveSaveDestination(
  connected: ConnectedAppStates,
  action: ActionSaveSettings,
): SaveDestination {
  const destination = action.saveDestination ?? "notebase"
  if (destination === "notebase") return "notebase"
  return canSaveToConnectedApp(connected, action, destination) ? destination : "notebase"
}

export interface AnkiDefaultNames {
  /** The deck a new setup saves to: the app's name in the reader's language. */
  deckName: string
  /** The note type Read Frog makes for this action, named in the reader's language. */
  modelName: string
  /** The field that says where a note came from, in the reader's language. */
  originFieldName: string
}

/**
 * What Anki starts with when it is turned on for an action: a note type of
 * its own with one field per output field, and one for where the note came
 * from. A field that holds JSON only the action's card draws (its
 * annotations, a list of words) is left out (not saved): it reads as raw JSON
 * on an Anki card. The reader can still map it.
 */
export function createDefaultAnkiSettings(
  action: Pick<SelectionToolbarCustomAction, "outputSchema">,
  names: AnkiDefaultNames,
): ActionAnkiSettings {
  const saved = action.outputSchema.filter((field) => !isCardJsonField(field))
  const skipped = action.outputSchema.filter((field) => isCardJsonField(field))
  const fieldNames = sanitizeAnkiFieldNames([
    ...saved.map((field) => field.name),
    names.originFieldName,
  ])
  const ids = [...saved.map((field) => field.id), ANKI_ORIGIN_FIELD_ID]
  return {
    enabled: true,
    deckName: names.deckName,
    modelName: names.modelName,
    createdModelFields: fieldNames,
    mappings: ids.map((fieldId, index) => ({ fieldId, ankiField: fieldNames[index]! })),
    ...(skipped.length > 0 && { skippedFieldIds: skipped.map((field) => field.id) }),
  }
}

/**
 * The note type name for a new Anki setup: `baseName`, unless Anki already has
 * a note type of that name that lacks some of `fields` (made for the action
 * before it had them, or left by another setup). Then the first numbered name
 * that is free, or whose note type has every field. The first save makes a
 * free one and uses one that exists. A note type that exists is never changed,
 * so reusing one that falls short would fail every save.
 */
export async function pickNewAnkiModelName(
  baseName: string,
  fields: readonly string[],
  existingModels: readonly string[],
  getModelFields: (modelName: string) => Promise<readonly string[] | null>,
): Promise<string> {
  for (let n = 1; ; n++) {
    const name = n === 1 ? baseName : `${baseName} ${n}`
    if (!existingModels.includes(name)) return name
    const existingFields = await getModelFields(name)
    if (existingFields && fields.every((field) => existingFields.includes(field))) return name
  }
}

/** The output fields (and where the note came from) a mapping can place, as their ids. */
export function getAnkiSourceFieldIds(
  action: Pick<SelectionToolbarCustomAction, "outputSchema">,
): string[] {
  return [...action.outputSchema.map((field) => field.id), ANKI_ORIGIN_FIELD_ID]
}

/**
 * Mappings for a note type of the reader's own: each field into the Anki
 * field of the same name, ignoring case. A field with no namesake is left:
 * JSON only the action's card draws not saved, any other undecided.
 *
 * A list of words takes no namesake. Its name in the reader's language (単語,
 * 단어, Từ mới) is what note types there call the field for the word itself,
 * which would get the JSON. The reader can still map it.
 */
export function matchAnkiFieldsByName(
  action: Pick<SelectionToolbarCustomAction, "outputSchema">,
  originFieldName: string,
  modelFields: readonly string[],
): Pick<ActionAnkiSettings, "mappings" | "skippedFieldIds"> {
  const byLowerName = new Map(modelFields.map((field) => [field.toLowerCase(), field]))
  const mappings: ActionAnkiSettings["mappings"] = []
  const skipped: string[] = []
  for (const fieldId of getAnkiSourceFieldIds(action)) {
    const name = getAnkiSourceFieldName(action, fieldId, originFieldName)
    const match = isWordListField({ id: fieldId })
      ? undefined
      : byLowerName.get(name.trim().toLowerCase())
    if (match) mappings.push({ fieldId, ankiField: match })
    else if (isCardJsonField({ id: fieldId })) skipped.push(fieldId)
  }
  return { mappings, ...(skipped.length > 0 && { skippedFieldIds: skipped }) }
}

/** The mappings that still place one of the action's fields, into a field the note type has. */
export function getValidAnkiMappings(
  action: Pick<SelectionToolbarCustomAction, "outputSchema">,
  settings: ActionAnkiSettings,
  modelFields: readonly string[] | null = settings.createdModelFields ?? null,
) {
  const sourceIds = new Set(getAnkiSourceFieldIds(action))
  return settings.mappings.filter(
    (mapping) =>
      sourceIds.has(mapping.fieldId) &&
      (modelFields === null || modelFields.includes(mapping.ankiField)),
  )
}

/**
 * The fields neither placed nor left out: a field the action gained after
 * Anki was set up, say. They are not saved until the reader decides.
 */
export function getUndecidedAnkiFieldIds(
  action: Pick<SelectionToolbarCustomAction, "outputSchema">,
  settings: ActionAnkiSettings,
): string[] {
  const mapped = new Set(getValidAnkiMappings(action, settings).map((mapping) => mapping.fieldId))
  const skipped = new Set(settings.skippedFieldIds ?? [])
  return getAnkiSourceFieldIds(action).filter((id) => !mapped.has(id) && !skipped.has(id))
}

/** The settings with every undecided field left out (not saved), as the reader asked. */
export function withUndecidedAnkiFieldsSkipped(
  action: Pick<SelectionToolbarCustomAction, "outputSchema">,
  settings: ActionAnkiSettings,
): ActionAnkiSettings {
  const undecided = getUndecidedAnkiFieldIds(action, settings)
  if (undecided.length === 0) return settings
  return { ...settings, skippedFieldIds: [...(settings.skippedFieldIds ?? []), ...undecided] }
}

/**
 * What stops an action's Anki notes from coming out as the reader expects:
 * - `first_field_empty`: nothing goes into the note type's first field. Anki
 *   makes no note without it, so every save fails. `firstField` is null while
 *   the fields of a note type of the reader's own are unknown; until Anki
 *   answers, only an action that places nothing is known to fail.
 * - `field_missing`: a field is mapped into `ankiField`, which the reader's
 *   own note type no longer has (renamed or removed in Anki). Every save
 *   stops on it before adding a note.
 * - `undecided`: notes are saved without these fields.
 */
export type AnkiSetupProblem =
  | { kind: "first_field_empty"; firstField: string | null }
  | { kind: "field_missing"; ankiField: string }
  | { kind: "undecided"; fieldIds: string[] }

export function getAnkiSetupProblem(
  action: Pick<SelectionToolbarCustomAction, "outputSchema">,
  settings: ActionAnkiSettings,
  /** The note type's fields, in order, when Anki has told them. */
  modelFields: readonly string[] | null,
): AnkiSetupProblem | null {
  const fields = settings.createdModelFields ?? modelFields
  const mappings = getValidAnkiMappings(action, settings, fields)
  const firstField = fields?.[0] ?? null
  const firstFieldEmpty =
    firstField === null
      ? mappings.length === 0
      : !mappings.some((mapping) => mapping.ankiField === firstField)
  if (firstFieldEmpty) return { kind: "first_field_empty", firstField }
  // A note type Read Frog made has the fields it was made with, and a save
  // leaves out a mapping into any other (getValidAnkiMappings). One of the
  // reader's own is checked only when a save reads its fields from Anki.
  if (!settings.createdModelFields && fields) {
    const sourceIds = new Set(getAnkiSourceFieldIds(action))
    const missing = settings.mappings.find(
      (mapping) => sourceIds.has(mapping.fieldId) && !fields.includes(mapping.ankiField),
    )
    if (missing) return { kind: "field_missing", ankiField: missing.ankiField }
  }
  const undecided = getUndecidedAnkiFieldIds(action, settings)
  return undecided.length > 0 ? { kind: "undecided", fieldIds: undecided } : null
}

/** The name an Anki mapping shows for one of the action's fields, or for where the note came from. */
export function getAnkiSourceFieldName(
  action: Pick<SelectionToolbarCustomAction, "outputSchema">,
  fieldId: string,
  originFieldName: string,
): string {
  if (fieldId === ANKI_ORIGIN_FIELD_ID) return originFieldName
  return action.outputSchema.find((field) => field.id === fieldId)?.name ?? fieldId
}

/**
 * What Maimemo starts with when it is turned on for an action: the notepad
 * picked for it, or, with no id, none yet (Maimemo made no more).
 */
export function createDefaultMaimemoSettings(
  notepad: { id?: string; title: string },
  wordFieldId?: string,
): ActionMaimemoSettings {
  return {
    enabled: true,
    ...(notepad.id && { notepadId: notepad.id }),
    notepadTitle: notepad.title,
    ...(wordFieldId && { wordFieldId }),
  }
}

/**
 * The notepad an action newly turned on for Maimemo saves to: the one another
 * action saves to (`usedIds`, in the order of the actions), else the first
 * one titled `defaultTitle`. Null when none of the reader's notepads is
 * either: one is made. Another action's comes first so that a renamed notepad
 * isn't split in two by a new one under the old title.
 */
export function pickDefaultMaimemoNotepad<T extends { id: string; title: string }>(
  notepads: readonly T[],
  usedIds: readonly string[],
  defaultTitle: string,
): T | null {
  for (const id of usedIds) {
    const used = notepads.find((notepad) => notepad.id === id)
    if (used) return used
  }
  return notepads.find((notepad) => notepad.title === defaultTitle) ?? null
}

/**
 * The action with the app turned off: its settings stay for when it is turned
 * on again, and a default that pointed at it goes back to the Notebase.
 */
export function withConnectedAppTurnedOff<T extends ActionSaveSettings>(
  action: T,
  app: ConnectedAppId,
): T {
  const settings = action[app]
  return {
    ...action,
    ...(settings && { [app]: { ...settings, enabled: false } }),
    ...(action.saveDestination === app && { saveDestination: "notebase" }),
  }
}
