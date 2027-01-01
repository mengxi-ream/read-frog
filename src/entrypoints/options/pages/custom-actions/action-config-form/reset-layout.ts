import type { SelectionToolbarCustomActionOutputField } from "@/types/config/selection-toolbar"
import { DEFAULT_LAYOUT } from "@read-frog/layout-engine/presets"
import { buildSentenceAnalysisWordsActionLayout } from "@/utils/constants/custom-action-templates"
import {
  buildDictionaryActionLayout,
  buildImproveWritingActionLayout,
  buildSentenceAnalysisActionLayout,
} from "@/utils/layout-host/slots"

export type ResetTarget = "fieldList" | "dictionary" | "sentenceAnalysis" | "improveWriting"

/** The layout "Restore default" puts back: the card of that name, built for the action's fields. */
export function getResetLayout(
  target: ResetTarget,
  outputSchema: SelectionToolbarCustomActionOutputField[],
): string {
  switch (target) {
    case "dictionary":
      return buildDictionaryActionLayout(outputSchema) ?? DEFAULT_LAYOUT
    case "sentenceAnalysis":
      // With a list of words, the card that lists them: the card alone would
      // show them as JSON among its rows.
      return (
        buildSentenceAnalysisWordsActionLayout(outputSchema) ??
        buildSentenceAnalysisActionLayout(outputSchema) ??
        DEFAULT_LAYOUT
      )
    case "improveWriting":
      return buildImproveWritingActionLayout(outputSchema) ?? DEFAULT_LAYOUT
    default:
      return DEFAULT_LAYOUT
  }
}
