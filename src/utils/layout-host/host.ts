import type { LanguageTag } from "@read-frog/definitions"
import type { LAYOUT_FILTER_NAMES, LayoutStatus } from "@read-frog/layout-engine/contract"
import type { LayoutScope } from "@read-frog/layout-engine/core"
import type { SelectionToolbarCustomActionOutputField } from "@/types/config/selection-toolbar"
import { getLanguageDirection, LANGUAGE_ENGLISH_NAMES } from "@read-frog/definitions"
import { defineLayoutHost } from "@read-frog/layout-engine/contract"
import { buildLayoutScope } from "@read-frog/layout-engine/core"
import { MAX_CUSTOM_ACTION_LAYOUT_LENGTH } from "@/types/config/selection-toolbar"
import { getSelectionOutputValues } from "@/utils/constants/custom-action"
import { CUSTOM_ACTION_FUNCTIONS } from "./functions"
import { contentLocaleFor, getImproveWritingLabels, getSentenceAnalysisLabels } from "./labels"
import {
  IMPROVE_WRITING_LABELS_CTX_KEY,
  SENTENCE_ANALYSIS_LABELS_CTX_KEY,
  TARGET_DIR_CTX_KEY,
} from "./slots"

// What custom actions tell the layout engine about themselves: layouts read
// output fields by name (`{{ ["Term"] }}`, and renaming a field rewrites its
// references), and `ctx` carries the selected text, the target language, the
// sentence analysis and Improve Writing cards' words in that language, and
// which way it runs, next to the built-in `fields` and `status`. These ctx
// keys are part of every saved layout: add new ones, never rename or remove one.
// Its layouts may call CUSTOM_ACTION_FUNCTIONS.
export function createCustomActionLayoutHost(maxSourceLength = MAX_CUSTOM_ACTION_LAYOUT_LENGTH) {
  return defineLayoutHost({
    id: "extension.custom-action",
    ctxKeys: [
      "selection",
      "targetLanguage",
      SENTENCE_ANALYSIS_LABELS_CTX_KEY,
      IMPROVE_WRITING_LABELS_CTX_KEY,
      TARGET_DIR_CTX_KEY,
    ],
    ctxKeyKinds: {
      selection: "string",
      targetLanguage: "string",
      [SENTENCE_ANALYSIS_LABELS_CTX_KEY]: "object",
      [IMPROVE_WRITING_LABELS_CTX_KEY]: "object",
      [TARGET_DIR_CTX_KEY]: "string",
    },
    scopeKey: "name",
    maxSourceLength,
    functions: CUSTOM_ACTION_FUNCTIONS,
  })
}

export const CUSTOM_ACTION_LAYOUT_HOST = createCustomActionLayoutHost()

// Filters that do nothing in a custom action's layout: it draws no media
// (`media`, `strip_media_refs`) and takes no typed answers (`type_answer`,
// `type_compare`). The layout editor doesn't complete them and the AI config
// helper isn't told about them; the editor still flags a typed `type_answer`.
export const CUSTOM_ACTION_UNUSED_LAYOUT_FILTERS: ReadonlySet<
  (typeof LAYOUT_FILTER_NAMES)[number]
> = new Set(["media", "strip_media_refs", "type_answer", "type_compare"])

export interface CustomActionLayoutScopeInput {
  outputSchema: readonly SelectionToolbarCustomActionOutputField[]
  value: Readonly<Record<string, unknown>> | null
  selection: string
  // The language the answer was asked in (`language.targetCode` of the run):
  // `ctx.targetLanguage` names it as the prompt did, and the card's own words
  // follow it (see contentLocaleFor).
  targetCode: LanguageTag
  status: LayoutStatus
}

// The data a custom action's layout renders: the (possibly partial) answer
// keyed by field name, plus ctx. A field that holds the selection has it from
// the first frame, before the model has written anything.
export function buildCustomActionLayoutScope({
  outputSchema,
  value,
  selection,
  targetCode,
  status,
}: CustomActionLayoutScopeInput): LayoutScope {
  const selectionValues = getSelectionOutputValues(outputSchema, selection)
  return buildLayoutScope({
    host: CUSTOM_ACTION_LAYOUT_HOST,
    fields: outputSchema,
    values: value === null && status !== "streaming" ? null : { ...value, ...selectionValues },
    ctx: {
      selection,
      targetLanguage: LANGUAGE_ENGLISH_NAMES[targetCode],
      [SENTENCE_ANALYSIS_LABELS_CTX_KEY]: getSentenceAnalysisLabels(contentLocaleFor(targetCode)),
      [IMPROVE_WRITING_LABELS_CTX_KEY]: getImproveWritingLabels(contentLocaleFor(targetCode)),
      [TARGET_DIR_CTX_KEY]: getLanguageDirection(targetCode),
    },
    status,
  })
}
