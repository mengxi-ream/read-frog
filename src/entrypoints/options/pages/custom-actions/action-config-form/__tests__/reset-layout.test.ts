import type { SelectionToolbarCustomAction } from "@/types/config/selection-toolbar"
import { compileLayout, renderLayoutHtml } from "@read-frog/layout-engine/core"
import { DEFAULT_LAYOUT } from "@read-frog/layout-engine/presets"
import { describe, expect, it } from "vitest"
import {
  createDefaultDictionaryAction,
  createDefaultImproveWritingAction,
  createDefaultSentenceAnalysisAction,
  createDefaultSentenceAnalysisWordsAction,
} from "@/utils/constants/config"
import {
  buildSentenceAnalysisWordsActionLayout,
  CUSTOM_ACTION_TEMPLATES,
} from "@/utils/constants/custom-action-templates"
import { buildCustomActionLayoutScope } from "@/utils/layout-host/host"
import {
  buildDictionaryActionLayout,
  buildImproveWritingActionLayout,
  buildSentenceAnalysisActionLayout,
  isWordListField,
} from "@/utils/layout-host/slots"
import { getResetLayout } from "../reset-layout"

type Action = Pick<SelectionToolbarCustomAction, "outputSchema">

function fromTemplate(id: string): SelectionToolbarCustomAction {
  const template = CUSTOM_ACTION_TEMPLATES.find((candidate) => candidate.id === id)
  if (!template) throw new Error(`missing template ${id}`)
  return template.createAction("openai-default")
}

const WORDS = '[{"word":"plane","pos":"n.","meaning":"aircraft"}]'

// The card as a reader sees it, with a list of words in the answer.
function render(source: string, { outputSchema }: Action): string {
  const compiled = compileLayout(source)
  if (!compiled.ok) throw compiled.error
  return renderLayoutHtml(
    compiled.compiled,
    buildCustomActionLayoutScope({
      outputSchema,
      value: Object.fromEntries(
        outputSchema.map((field) => [field.name, isWordListField(field) ? WORDS : ""]),
      ),
      selection: "The plane took off.",
      targetCode: "en",
      status: "done",
    }),
    { calls: { query: () => undefined, mutation: () => "save-1" } },
  )
}

describe("the layout Restore default puts back", () => {
  // A copy of the built-in action keeps its field ids, the template has its own.
  it.each([
    ["made from the template", () => fromTemplate("sentence-analysis-words")],
    ["copied from the built-in action", createDefaultSentenceAnalysisWordsAction],
  ])("keeps the list of words of an action %s", (_, create) => {
    const action = create()
    const words = action.outputSchema.find(isWordListField)!

    const restored = getResetLayout("sentenceAnalysis", action.outputSchema)

    expect(restored).toBe(buildSentenceAnalysisWordsActionLayout(action.outputSchema))
    expect(restored).toBe(action.layout)
    // The words in their list, not as JSON in a row of the card's own.
    const html = render(restored, action)
    expect(html).toContain('<b dir="auto">plane</b>')
    expect(html).not.toContain(`<section class="rf-field" data-rf-key="${words.id}">`)
    expect(html).not.toContain("&#34;word&#34;")
    // The card alone, which this gave before, shows them so.
    const alone = render(buildSentenceAnalysisActionLayout(action.outputSchema) ?? "", action)
    expect(alone).toContain("&#34;word&#34;")
  })

  it.each([
    ["made from the template", () => fromTemplate("sentence-analysis")],
    ["copied from the built-in action", createDefaultSentenceAnalysisAction],
  ])("is the Sentence Analysis card as before for an action %s", (_, create) => {
    const action = create()

    expect(getResetLayout("sentenceAnalysis", action.outputSchema)).toBe(
      buildSentenceAnalysisActionLayout(action.outputSchema),
    )
    expect(getResetLayout("sentenceAnalysis", action.outputSchema)).toBe(action.layout)
  })

  it("is the field list for an action without the fields a card is made for", () => {
    const { outputSchema } = fromTemplate("sentence-analysis-words")
    const withoutAnnotations = outputSchema.filter((field) => !field.id.endsWith("-annotations"))

    // A list of words alone has no card: the Sentence Analysis card marks a sentence up.
    expect(getResetLayout("sentenceAnalysis", withoutAnnotations)).toBe(DEFAULT_LAYOUT)
    expect(getResetLayout("dictionary", outputSchema)).toBe(DEFAULT_LAYOUT)
    expect(getResetLayout("improveWriting", outputSchema)).toBe(DEFAULT_LAYOUT)
    expect(getResetLayout("fieldList", outputSchema)).toBe(DEFAULT_LAYOUT)
  })

  it("is each other card as before", () => {
    const dictionary = createDefaultDictionaryAction()
    const improveWriting = createDefaultImproveWritingAction()

    expect(getResetLayout("dictionary", dictionary.outputSchema)).toBe(
      buildDictionaryActionLayout(dictionary.outputSchema),
    )
    expect(getResetLayout("improveWriting", improveWriting.outputSchema)).toBe(
      buildImproveWritingActionLayout(improveWriting.outputSchema),
    )
    expect(getResetLayout("fieldList", dictionary.outputSchema)).toBe(DEFAULT_LAYOUT)
  })
})
