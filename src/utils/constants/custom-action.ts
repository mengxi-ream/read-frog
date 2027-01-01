import type {
  SelectionToolbarCustomActionOutputField,
  SelectionToolbarCustomActionOutputType,
} from "@/types/config/selection-toolbar"
import { getRandomUUID } from "@/utils/crypto-polyfill"
import { getUniqueName } from "@/utils/name"

export const ICON_PATTERN = /^[^:\s]+:[^:\s]+$/
export const DEFAULT_ACTION_NAME = "Custom AI Action"

// The icons the picker shows. Any Tabler icon name works; these are the ones
// offered, and the ones Chat may give an action.
export const CURATED_ICON_OPTIONS = [
  "tabler:book-2",
  "tabler:bookmark",
  "tabler:pencil",
  "tabler:sparkles",
  "tabler:language-hiragana",
  "tabler:search",
  "tabler:settings",
  "tabler:bulb",
  "tabler:brain",
  "tabler:star",
  "tabler:heart",
  "tabler:message-circle",
  "tabler:notes",
  "tabler:file-text",
  "tabler:flag",
  "tabler:clock",
  "tabler:calendar",
  "tabler:bolt",
  "tabler:compass",
  "tabler:palette",
  "tabler:feather",
  "tabler:device-laptop",
  "tabler:school",
  "tabler:microscope",
  "tabler:atom-2",
  "tabler:target-arrow",
  "tabler:world",
  "tabler:link",
  "tabler:tags",
  "tabler:wand",
] as const
export const BUILT_IN_DICTIONARY_ACTION_ID = "default-dictionary"
export const BUILT_IN_SENTENCE_ANALYSIS_ACTION_ID = "default-sentence-analysis"
// Not `default-sentence-analysis-words`: that is the id of its words field.
export const BUILT_IN_SENTENCE_ANALYSIS_WORDS_ACTION_ID = "default-sentence-analysis-with-words"
export const BUILT_IN_IMPROVE_WRITING_ACTION_ID = "default-improve-writing"

// The code-owned actions, by id → their key in `selectionToolbar.builtInActions`,
// which persists only the reader's settings for them
// (`selectionToolbarBuiltInActionStateSchema`). Listed in the order they appear
// in, ahead of the user's own actions.
export const BUILT_IN_ACTION_KEYS = {
  [BUILT_IN_DICTIONARY_ACTION_ID]: "dictionary",
  [BUILT_IN_SENTENCE_ANALYSIS_ACTION_ID]: "sentenceAnalysis",
  [BUILT_IN_SENTENCE_ANALYSIS_WORDS_ACTION_ID]: "sentenceAnalysisWords",
  [BUILT_IN_IMPROVE_WRITING_ACTION_ID]: "improveWriting",
} as const

export type BuiltInActionId = keyof typeof BUILT_IN_ACTION_KEYS
export type BuiltInActionKey = (typeof BUILT_IN_ACTION_KEYS)[BuiltInActionId]

export const BUILT_IN_ACTION_IDS = Object.keys(BUILT_IN_ACTION_KEYS) as BuiltInActionId[]

export function isBuiltInActionId(id: string): id is BuiltInActionId {
  return Object.hasOwn(BUILT_IN_ACTION_KEYS, id)
}

// The built-in actions that wait to be turned on: off for a new install, for
// one that gets the action with an update, and as what sync takes for
// untouched. The others start on.
const BUILT_IN_ACTIONS_STARTING_OFF: ReadonlySet<string> = new Set([
  BUILT_IN_SENTENCE_ANALYSIS_WORDS_ACTION_ID,
])

export function isBuiltInActionOnByDefault(id: string): boolean {
  return !BUILT_IN_ACTIONS_STARTING_OFF.has(id)
}

// The keys the built-in actions start with; a custom action starts with none,
// but for a copy Chat made of a built-in one, which takes over its key.
// Alt+Shift because a bare Alt+<letter> is what the reading shortcuts use, and
// these letters because Chrome, Edge and ChromeOS keep Alt+Shift+A, B, I, L,
// M, N, S and T for themselves, and the translation mode and the Translation
// Hub already have M and H. One not listed starts without a key.
export const BUILT_IN_ACTION_DEFAULT_SHORTCUTS: Partial<Record<BuiltInActionId, string>> = {
  [BUILT_IN_DICTIONARY_ACTION_ID]: "Alt+Shift+D",
  [BUILT_IN_SENTENCE_ANALYSIS_ACTION_ID]: "Alt+Shift+G",
  [BUILT_IN_IMPROVE_WRITING_ACTION_ID]: "Alt+Shift+W",
}

export function createOutputSchemaField(
  name: string,
  type: SelectionToolbarCustomActionOutputType = "string",
  description = "",
  id?: string,
): SelectionToolbarCustomActionOutputField {
  return {
    id: id ?? getRandomUUID(),
    name,
    type,
    description,
  }
}

// A field holding the text the reader selected (see the schema's `source`).
export function createSelectionOutputField(
  name: string,
  id?: string,
): SelectionToolbarCustomActionOutputField {
  return { ...createOutputSchemaField(name, "string", "", id), source: "selection" }
}

export function isSelectionOutputField(field: SelectionToolbarCustomActionOutputField) {
  return field.source === "selection"
}

// The fields the model writes: the request's output schema and contract.
export function getModelOutputFields(outputSchema: SelectionToolbarCustomActionOutputField[]) {
  return outputSchema.filter((field) => !isSelectionOutputField(field))
}

// Each selection field's value, by field name, as an answer is keyed.
export function getSelectionOutputValues(
  outputSchema: readonly SelectionToolbarCustomActionOutputField[],
  selection: string,
): Record<string, string> {
  return Object.fromEntries(
    outputSchema.filter(isSelectionOutputField).map((field) => [field.name, selection]),
  )
}

// An answer with its selection fields filled in. Nothing (no answer yet, or
// a failed run) stays nothing: an answer is what shows a result and lets it
// be saved.
export function withSelectionOutputValues(
  value: Record<string, unknown> | null,
  selectionValues: Readonly<Record<string, string>>,
): Record<string, unknown> | null {
  return value === null ? null : { ...value, ...selectionValues }
}

export function getNextOutputFieldName(
  fields: SelectionToolbarCustomActionOutputField[],
  prefix: string,
): string {
  const existingNames = new Set(fields.map((f) => f.name))
  existingNames.add(prefix)
  return getUniqueName(prefix, existingNames, "")
}

export function normalizeOutputSchemaFieldName(name: string) {
  return name.trim()
}

export function isOutputSchemaFieldNameBlank(name: string) {
  return normalizeOutputSchemaFieldName(name).length === 0
}

export function isDuplicateOutputSchemaFieldName(
  name: string,
  fields: SelectionToolbarCustomActionOutputField[],
  currentFieldId?: string,
) {
  const normalizedName = normalizeOutputSchemaFieldName(name)
  return fields.some(
    (field) =>
      field.id !== currentFieldId && normalizeOutputSchemaFieldName(field.name) === normalizedName,
  )
}

export function getOutputSchemaFieldNameError(
  name: string,
  fields: SelectionToolbarCustomActionOutputField[],
  currentFieldId?: string,
): "blank" | "duplicate" | undefined {
  if (isOutputSchemaFieldNameBlank(name)) {
    return "blank"
  }

  if (isDuplicateOutputSchemaFieldName(name, fields, currentFieldId)) {
    return "duplicate"
  }

  return undefined
}

export const SELECTION_TOOLBAR_CUSTOM_ACTION_TOKENS = [
  "selection",
  "paragraphs",
  "targetLanguage",
  "webTitle",
  "webUrl",
  "webContent",
] as const

export type SelectionToolbarCustomActionToken =
  (typeof SELECTION_TOOLBAR_CUSTOM_ACTION_TOKENS)[number]

export function getSelectionToolbarCustomActionTokenCellText(
  token: SelectionToolbarCustomActionToken,
) {
  return `{{${token}}}`
}
