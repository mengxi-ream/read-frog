import { readFile } from "node:fs/promises"
import { HostedAiStreamStructuredObjectInputSchema } from "@read-frog/api-contract"
import { compileLayout, renderLayoutHtml } from "@read-frog/layout-engine/core"
import { lintLayout } from "@read-frog/layout-engine/editor"
import { DEFAULT_LAYOUT } from "@read-frog/layout-engine/presets"
import { DEFAULT_BUILT_IN_AI_PROVIDER_ID } from "@read-frog/providers"
import { describe, expect, it } from "vitest"
import { selectionToolbarCustomActionsSchema } from "@/types/config/selection-toolbar"
import {
  buildSelectionToolbarCustomActionSystemPrompt,
  replaceSelectionToolbarCustomActionPromptTokens,
} from "@/utils/custom-action-prompt"
import { SUPPORTED_UI_LOCALES } from "@/utils/i18n/locales"
import { buildCustomActionLayoutScope, CUSTOM_ACTION_LAYOUT_HOST } from "@/utils/layout-host/host"
import {
  buildDictionaryActionLayout,
  buildImproveWritingActionLayout,
  buildSentenceAnalysisActionLayout,
} from "@/utils/layout-host/slots"
import { buildWordListLayout } from "@/utils/layout-host/words-layout"
import { createDefaultDictionaryAction, createDefaultSentenceAnalysisAction } from "../config"
import { getSelectionToolbarCustomActionTokenCellText } from "../custom-action"
import { CUSTOM_ACTION_TEMPLATES } from "../custom-action-templates"

function createFromTemplate(id: string) {
  const template = CUSTOM_ACTION_TEMPLATES.find((candidate) => candidate.id === id)
  if (!template) throw new Error(`missing template ${id}`)
  return template.createAction("openai-default")
}

// A locale's `blank.prompt` block, its indentation removed. i18n is mocked in
// tests, so the text is read from the locale file.
async function readBlankPrompt(locale: string): Promise<string | undefined> {
  const text = await readFile(new URL(`../../../locales/${locale}.yml`, import.meta.url), "utf8")
  const block = /^ {8}blank:\n(?: {10}.*\n)*? {10}prompt: \|-\n((?: {12}.*\n)+)/m.exec(text)?.[1]
  return block?.replace(/^ {12}/gm, "").trimEnd()
}

// A locale's dictionary preset as text: the system prompt (indentation
// removed) and the Memory Tips field's name.
async function readDictionaryMemoryTips(locale: string) {
  const text = await readFile(new URL(`../../../locales/${locale}.yml`, import.meta.url), "utf8")
  const block = /^ {8}dictionary:\n((?: {10}.*\n|\n)+)/m.exec(text)?.[1] ?? ""
  const systemPrompt = /^ {10}systemPrompt: \|-\n((?: {12}.*\n|\n)+)/m
    .exec(block)?.[1]
    ?.replace(/^ {12}/gm, "")
  const name = /^ {10}fieldMemoryTips: "(.*)"$/m.exec(block)?.[1]
  return { systemPrompt, name }
}

describe("dictionary template memory tips prompt", () => {
  // The prompt names the field the model must fill, so a field renamed in one
  // locale without its prompt would leave the model guessing.
  it.each(SUPPORTED_UI_LOCALES)("shows the field by its own name in %s", async (locale) => {
    const { systemPrompt, name } = await readDictionaryMemoryTips(locale)

    expect(name).toEqual(expect.any(String))
    expect(systemPrompt).toMatch(/^12\. /m)
    // Both worked examples end with a two-tip answer: the field's label, then
    // one tip per line. A literal "\n" in an example gets copied into answers,
    // where it is no line break.
    const lines = systemPrompt?.split("\n") ?? []
    const labels = lines.flatMap((line, i) => (/^- (.*)[:：]$/.exec(line)?.[1] === name ? [i] : []))
    expect(labels).toHaveLength(2)
    for (const i of labels) {
      expect(lines.slice(i + 1, i + 3)).toEqual([
        expect.stringMatching(/^ {2}\S/),
        expect.stringMatching(/^ {2}\S/),
      ])
    }
    expect(systemPrompt).not.toContain("\\n")
  })
})

describe("blank custom action template prompt", () => {
  // New actions default to the Built-in AI, whose contract requires a prompt:
  // an empty one fails the request before it is sent.
  it("gives a new Blank action a request the Built-in AI accepts", () => {
    const action = createFromTemplate("blank")
    const tokens = {
      selection: "serendipity",
      paragraphs: "Finding it was pure serendipity.",
      targetLanguage: "Japanese",
      webTitle: "",
      webUrl: "https://example.com/",
      webContent: "",
    }

    const input = HostedAiStreamStructuredObjectInputSchema.safeParse({
      instructions: buildSelectionToolbarCustomActionSystemPrompt(
        action.systemPrompt,
        tokens,
        action.outputSchema,
      ),
      prompt: replaceSelectionToolbarCustomActionPromptTokens(action.prompt, tokens),
      outputSchema: action.outputSchema.map(({ name, type }) => ({ name, type })),
    })

    expect(input.success).toBe(true)
  })

  it.each(SUPPORTED_UI_LOCALES)(
    "hands the model the selection and its context in %s",
    async (locale) => {
      const prompt = await readBlankPrompt(locale)

      for (const token of ["selection", "paragraphs", "targetLanguage"] as const) {
        expect(prompt).toContain(getSelectionToolbarCustomActionTokenCellText(token))
      }
    },
  )
})

describe("custom action template layouts", () => {
  it("gives the blank template the default field list", () => {
    expect(createFromTemplate("blank").layout).toBe(DEFAULT_LAYOUT)
  })

  it("gives the improve writing preset its card, built for its stable fields", () => {
    const action = createFromTemplate("improve-writing")

    expect(action.icon).toBe("streamline-color:ai-edit-spark-flat")
    expect(action.outputSchema.map((field) => [field.id, field.type])).toEqual([
      ["improve-writing-original", "string"],
      ["improve-writing-setting", "string"],
      ["improve-writing-annotations", "string"],
      ["improve-writing-improved", "string"],
      ["improve-writing-summary", "string"],
    ])
    // i18n is mocked to return the key, so this checks the wiring, not the text.
    const prefix = "options.selectionToolbar.customActions.templates.improveWriting"
    // The writer's own text is the selection, kept for the notebase; the model
    // writes the rest.
    expect(action.outputSchema[0]).toMatchObject({
      name: `${prefix}.fieldOriginal`,
      source: "selection",
    })
    expect(action.outputSchema[2]).toMatchObject({
      name: `${prefix}.fieldAnnotations`,
      description: `${prefix}.fieldAnnotationsDescription`,
    })
    expect(action.outputSchema.slice(1).every((field) => field.source === undefined)).toBe(true)
    expect(action.systemPrompt).toBe(`${prefix}.systemPrompt`)
    expect(action.prompt).toBe(`${prefix}.prompt`)
    expect(action.layout).toBe(buildImproveWritingActionLayout(action.outputSchema))
    expect(action.layout).not.toBe(DEFAULT_LAYOUT)

    const layout = action.layout ?? ""
    expect(compileLayout(layout).ok).toBe(true)
    const diagnostics = lintLayout(layout, CUSTOM_ACTION_LAYOUT_HOST, action.outputSchema)
    expect(diagnostics.filter((diagnostic) => diagnostic.severity === "error")).toEqual([])
  })

  it("gives the dictionary preset the card built for its own fields", () => {
    const action = createFromTemplate("dictionary")

    expect(action.layout).toEqual(expect.any(String))
    expect(action.layout).toBe(buildDictionaryActionLayout(action.outputSchema))
    expect(action.layout).not.toBe(DEFAULT_LAYOUT)
  })

  it("gives the sentence analysis preset its card, built for its stable fields", () => {
    const action = createFromTemplate("sentence-analysis")

    expect(action.icon).toBe("streamline-color:search-visual-flat")
    expect(action.outputSchema.map((field) => [field.id, field.type])).toEqual([
      ["sentence-analysis-sentence", "string"],
      ["sentence-analysis-annotations", "string"],
      ["sentence-analysis-translation", "string"],
    ])
    // i18n is mocked to return the key, so this checks the wiring, not the text.
    const prefix = "options.selectionToolbar.customActions.templates.sentenceAnalysis"
    // The sentence is the selection, kept for the notebase; the model writes
    // the rest.
    expect(action.outputSchema[0]).toMatchObject({
      name: `${prefix}.fieldSentence`,
      source: "selection",
    })
    expect(action.outputSchema[1]).toMatchObject({
      name: `${prefix}.fieldAnnotations`,
      description: `${prefix}.fieldAnnotationsDescription`,
    })
    expect(action.systemPrompt).toBe(`${prefix}.systemPrompt`)
    expect(action.layout).toBe(buildSentenceAnalysisActionLayout(action.outputSchema))
    expect(action.layout).not.toBe(DEFAULT_LAYOUT)

    const layout = action.layout ?? ""
    expect(compileLayout(layout).ok).toBe(true)
    const diagnostics = lintLayout(layout, CUSTOM_ACTION_LAYOUT_HOST, action.outputSchema)
    expect(diagnostics.filter((diagnostic) => diagnostic.severity === "error")).toEqual([])
  })

  it("gives the sentence analysis + words preset the analysis card, then its word list", () => {
    const analysis = createFromTemplate("sentence-analysis")
    const action = createFromTemplate("sentence-analysis-words")
    const prefix = "options.selectionToolbar.customActions.templates.sentenceAnalysisWords"
    const words = action.outputSchema.at(-1)!

    // An icon of its own: the two stand side by side on the toolbar.
    expect(action.icon).toBe("streamline-color:definition-search-book-flat")
    expect(analysis.icon).toBe("streamline-color:search-visual-flat")
    expect(action.name).toBe(`${prefix}.name`)
    expect(action.prompt).toBe(analysis.prompt)
    // The analysis as it is, and one more field for the model to write.
    expect(action.outputSchema.slice(0, -1)).toEqual(analysis.outputSchema)
    expect(words).toEqual({
      id: "sentence-analysis-words",
      name: `${prefix}.fieldWords`,
      type: "string",
      description: `${prefix}.fieldWordsDescription`,
    })
    expect(action.systemPrompt).toBe(`${analysis.systemPrompt}\n\n${prefix}.systemPromptWords`)

    const layout = action.layout ?? ""
    const card = buildSentenceAnalysisActionLayout(action.outputSchema, [words.id]) ?? ""
    expect(layout).toBe(`${card}${buildWordListLayout(words.name, words.name)}`)
    expect(lintLayout(layout, CUSTOM_ACTION_LAYOUT_HOST, action.outputSchema)).toEqual([])

    // The words are drawn once, by the list: not as text among the card's own
    // rows too, where the card alone would put a field it does not know.
    const value = Object.fromEntries(
      action.outputSchema.map((field) => [
        field.name,
        field.id === words.id ? '[{"word":"plane","pos":"n.","meaning":"aircraft"}]' : "",
      ]),
    )
    const render = (source: string) => {
      const compiled = compileLayout(source)
      if (!compiled.ok) throw compiled.error
      return renderLayoutHtml(
        compiled.compiled,
        buildCustomActionLayoutScope({
          outputSchema: action.outputSchema,
          value,
          selection: "The plane took off.",
          targetCode: "en",
          status: "done",
        }),
        { calls: { query: () => undefined, mutation: () => "save-1" } },
      )
    }
    const fieldRow = '<section class="rf-field" data-rf-key="sentence-analysis-words">'
    expect(render(buildSentenceAnalysisActionLayout(action.outputSchema) ?? "")).toContain(fieldRow)
    expect(render(layout)).not.toContain(fieldRow)
  })

  it("creates schema-valid actions", () => {
    const actions = CUSTOM_ACTION_TEMPLATES.map((template) =>
      template.createAction("openai-default"),
    )

    expect(selectionToolbarCustomActionsSchema.safeParse(actions).success).toBe(true)
  })

  it.each([
    ["dictionary", createDefaultDictionaryAction, "default-dictionary"],
    ["sentence-analysis", createDefaultSentenceAnalysisAction, "default-sentence-analysis"],
  ] as const)(
    "builds the built-in %s from its preset, with default- field ids and a card for them",
    (templateId, createBuiltIn, actionId) => {
      const preset = createFromTemplate(templateId)
      const builtIn = createBuiltIn()

      expect(builtIn.id).toBe(actionId)
      expect(builtIn.providerId).toBe(DEFAULT_BUILT_IN_AI_PROVIDER_ID)
      expect(builtIn.systemPrompt).toBe(preset.systemPrompt)
      expect(builtIn.outputSchema.map((field) => field.id)).toEqual(
        preset.outputSchema.map((field) => `default-${field.id}`),
      )
      expect(builtIn.layout).not.toBe(preset.layout)
      expect(builtIn.layout).toBe(
        templateId === "dictionary"
          ? buildDictionaryActionLayout(builtIn.outputSchema)
          : buildSentenceAnalysisActionLayout(builtIn.outputSchema),
      )
      // Built once per field set: every read gets the same string.
      expect(createBuiltIn().layout).toBe(builtIn.layout)
    },
  )
})
