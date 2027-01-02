import type {
  DictionarySlot,
  DictionarySlotIds,
  ImproveWritingSlot,
  SentenceAnalysisSlot,
} from "@read-frog/layout-engine/presets"
import type { SelectionToolbarCustomActionOutputField } from "@/types/config/selection-toolbar"
import {
  buildDictionaryLayout,
  buildImproveWritingLayout,
  buildSentenceAnalysisLayout,
} from "@read-frog/layout-engine/presets"
import { SENTENCE_ANALYSIS_WORDS_ID_RE } from "./words-layout"

// Which output fields of a custom action fill the slots of a generated card.
// Slots are recognized by the field ids the presets create, which copies of
// an action keep; field names are localized and editable, so they never
// decide anything here.
//
// Bundled into every entrypoint through the config constants: only the
// dependency-free `contract` and `presets` subpaths may be imported here.

type Field = SelectionToolbarCustomActionOutputField

// `dictionary-*` (the Dictionary preset) and `default-dictionary-*` (the
// built-in Dictionary, and copies of it). Anchored at the end so `…-context`
// never claims `…-context-translation` or `…-context-term`.
const DICTIONARY_SLOT_ID_RE =
  /(?:^|-)dictionary-(term|phonetic|part-of-speech|definition|context-translation|context-term|context|difficulty|memory-tips)$/

const DICTIONARY_SLOT_BY_ID_SUFFIX: Record<string, DictionarySlot> = {
  term: "term",
  phonetic: "phonetic",
  "part-of-speech": "partOfSpeech",
  definition: "definition",
  context: "context",
  "context-term": "contextTerm",
  "context-translation": "contextTranslation",
  difficulty: "difficulty",
  "memory-tips": "memoryTips",
}

// `sentence-analysis-*` (the Sentence Analysis preset) and
// `default-sentence-analysis-*` (the built-in, and copies of it), anchored at
// the end like the dictionary's.
const SENTENCE_ANALYSIS_SLOT_ID_RE = /(?:^|-)sentence-analysis-(annotations|translation)$/

// `improve-writing-*` (the Improve Writing preset) and
// `default-improve-writing-*` (the built-in, and copies of it), anchored at
// the end like the others.
const IMPROVE_WRITING_SLOT_ID_RE = /(?:^|-)improve-writing-(setting|annotations|improved|summary)$/

export function getDictionarySlots(
  outputSchema: readonly Field[],
): Partial<Record<DictionarySlot, Field>> {
  const slots: Partial<Record<DictionarySlot, Field>> = {}
  for (const field of outputSchema) {
    const suffix = DICTIONARY_SLOT_ID_RE.exec(field.id)?.[1]
    const slot = suffix === undefined ? undefined : DICTIONARY_SLOT_BY_ID_SUFFIX[suffix]
    // First match wins; a second field claiming the same slot stays in the tail.
    if (slot && !slots[slot]) slots[slot] = field
  }
  return slots
}

export function isDictionaryShaped(outputSchema: readonly Field[]): boolean {
  const slots = getDictionarySlots(outputSchema)
  return Boolean(slots.term && slots.definition)
}

export function getSentenceAnalysisSlots(
  outputSchema: readonly Field[],
): Partial<Record<SentenceAnalysisSlot, Field>> {
  const slots: Partial<Record<SentenceAnalysisSlot, Field>> = {}
  for (const field of outputSchema) {
    const slot = SENTENCE_ANALYSIS_SLOT_ID_RE.exec(field.id)?.[1] as
      | SentenceAnalysisSlot
      | undefined
    // First match wins; a second field claiming the same slot stays in the tail.
    if (slot && !slots[slot]) slots[slot] = field
  }
  return slots
}

export function isSentenceAnalysisShaped(outputSchema: readonly Field[]): boolean {
  return getSentenceAnalysisSlots(outputSchema).annotations !== undefined
}

export function getImproveWritingSlots(
  outputSchema: readonly Field[],
): Partial<Record<ImproveWritingSlot, Field>> {
  const slots: Partial<Record<ImproveWritingSlot, Field>> = {}
  for (const field of outputSchema) {
    const slot = IMPROVE_WRITING_SLOT_ID_RE.exec(field.id)?.[1] as ImproveWritingSlot | undefined
    // First match wins; a second field claiming the same slot stays in the tail.
    if (slot && !slots[slot]) slots[slot] = field
  }
  return slots
}

export function isImproveWritingShaped(outputSchema: readonly Field[]): boolean {
  return getImproveWritingSlots(outputSchema).annotations !== undefined
}

function slotIds<S extends string>(slots: Partial<Record<S, Field>>): Partial<Record<S, string>> {
  const ids: Partial<Record<S, string>> = {}
  for (const [slot, field] of Object.entries(slots) as Array<[S, Field | undefined]>) {
    if (field) ids[slot] = field.id
  }
  return ids
}

// The ctx key that says which way the target language runs, as a `dir` value.
export const TARGET_DIR_CTX_KEY = "targetDir"
const targetDir = { ctxKey: TARGET_DIR_CTX_KEY }

// The dictionary card with these fields in its slots, or null when it has no
// term or no definition.
export function buildDictionaryCard(slots: DictionarySlotIds): string | null {
  return buildDictionaryLayout({ slots, targetDir })
}

// The dictionary card for this action's fields, or null when it has no term
// or no definition field.
export function buildDictionaryActionLayout(outputSchema: readonly Field[]): string | null {
  return buildDictionaryCard(slotIds(getDictionarySlots(outputSchema)))
}

// The ctx key the sentence analysis card reads its words from: the host puts
// them there when it renders, in the reader's language (see labels.ts), so the
// layout itself holds none.
export const SENTENCE_ANALYSIS_LABELS_CTX_KEY = "sentenceAnalysisLabels"

// The text a card marks up: the field that saves the selection with the
// answer (`…-sentence-analysis-sentence`, `…-improve-writing-original`), which
// the card then leaves out of the rows it appends; or, for a copy made before
// the presets had one, the selection in ctx.
const SENTENCE_ANALYSIS_SOURCE_ID_RE = /(?:^|-)sentence-analysis-sentence$/
const IMPROVE_WRITING_SOURCE_ID_RE = /(?:^|-)improve-writing-original$/

function cardSource(
  outputSchema: readonly Field[],
  idPattern: RegExp,
): { fieldId: string } | { ctxKey: "selection" } {
  const field = outputSchema.find(
    (candidate) => candidate.source === "selection" && idPattern.test(candidate.id),
  )
  return field ? { fieldId: field.id } : { ctxKey: "selection" }
}

// The sentence analysis card for this action's fields, annotating and
// speaking the selection; null when it has no annotations field.
// `placedFieldIds`: fields drawn after the card, which it then leaves out of
// the rows it appends.
export function buildSentenceAnalysisActionLayout(
  outputSchema: readonly Field[],
  placedFieldIds?: readonly string[],
): string | null {
  return buildSentenceAnalysisLayout({
    slots: slotIds(getSentenceAnalysisSlots(outputSchema)),
    labels: { ctxKey: SENTENCE_ANALYSIS_LABELS_CTX_KEY },
    source: cardSource(outputSchema, SENTENCE_ANALYSIS_SOURCE_ID_RE),
    targetDir,
    ...(placedFieldIds && { placedFieldIds }),
  })
}

// The ctx key the Improve Writing card reads its words from, like the
// sentence analysis card's.
export const IMPROVE_WRITING_LABELS_CTX_KEY = "improveWritingLabels"

// The Improve Writing card for this action's fields, marking the selection;
// null when it has no annotations field.
export function buildImproveWritingActionLayout(outputSchema: readonly Field[]): string | null {
  return buildImproveWritingLayout({
    slots: slotIds(getImproveWritingSlots(outputSchema)),
    labels: { ctxKey: IMPROVE_WRITING_LABELS_CTX_KEY },
    source: cardSource(outputSchema, IMPROVE_WRITING_SOURCE_ID_RE),
    targetDir,
  })
}

/**
 * Whether the field holds a card's annotations: a JSON list of quotes the
 * layout marks up, which reads as raw JSON anywhere else (an Anki card, say).
 */
export function isAnnotationField(field: Pick<Field, "id">): boolean {
  return (
    DICTIONARY_SLOT_ID_RE.exec(field.id)?.[1] === "context-term" ||
    SENTENCE_ANALYSIS_SLOT_ID_RE.exec(field.id)?.[1] === "annotations" ||
    IMPROVE_WRITING_SLOT_ID_RE.exec(field.id)?.[1] === "annotations"
  )
}

/**
 * Whether the field holds the words of Sentence Analysis (with Vocabulary): a
 * JSON list its card lists. No annotations: what checks their format as marks
 * (`isAnnotationField`) must not take it for them.
 */
export function isWordListField(field: Pick<Field, "id">): boolean {
  return SENTENCE_ANALYSIS_WORDS_ID_RE.test(field.id)
}

/** Whether the field holds JSON only its card draws, which reads as raw JSON anywhere else. */
export function isCardJsonField(field: Pick<Field, "id">): boolean {
  return isAnnotationField(field) || isWordListField(field)
}
