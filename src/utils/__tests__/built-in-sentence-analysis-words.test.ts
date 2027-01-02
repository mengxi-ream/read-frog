import { describe, expect, it } from "vitest"
import { configSchema } from "@/types/config/config"
import { buildFreshDefaultConfig, DEFAULT_CONFIG } from "@/utils/constants/config"
import {
  BUILT_IN_ACTION_DEFAULT_SHORTCUTS,
  BUILT_IN_ACTION_IDS,
  BUILT_IN_SENTENCE_ANALYSIS_WORDS_ACTION_ID,
  isBuiltInActionId,
} from "@/utils/constants/custom-action"
import { CUSTOM_ACTION_TEMPLATES } from "@/utils/constants/custom-action-templates"
import {
  findSelectionToolbarAction,
  getBuiltInActions,
  patchSelectionToolbarAction,
} from "@/utils/custom-actions"
import { normalizeSelectionToolbarLists } from "@/utils/selection-toolbar-order"

const ID = BUILT_IN_SENTENCE_ANALYSIS_WORDS_ACTION_ID

function toolbar() {
  return structuredClone(DEFAULT_CONFIG.selectionToolbar)
}

describe("the built-in Sentence Analysis (with Vocabulary)", () => {
  it("is a built-in action, listed between Sentence Analysis and Improve Writing", () => {
    expect(isBuiltInActionId(ID)).toBe(true)
    // Not the id of its words field, which the cards tell the field by.
    expect(ID).not.toBe("default-sentence-analysis-words")
    expect(BUILT_IN_ACTION_IDS).toEqual([
      "default-dictionary",
      "default-sentence-analysis",
      ID,
      "default-improve-writing",
    ])
    expect(getBuiltInActions(toolbar()).map((action) => action.id)).toEqual(BUILT_IN_ACTION_IDS)
  })

  it("is off for a new install, with no key and a place on the toolbar", () => {
    for (const config of [DEFAULT_CONFIG, buildFreshDefaultConfig()]) {
      const action = findSelectionToolbarAction(config.selectionToolbar, ID)!
      expect(action.enabled).toBe(false)
      expect(action.shortcut).toBeUndefined()
      expect(config.selectionToolbar.builtInActions.sentenceAnalysisWords).toEqual({
        enabled: false,
        providerId: config.selectionToolbar.builtInActions.sentenceAnalysis.providerId,
      })
      expect(configSchema.safeParse(config).success).toBe(true)
    }
    const { order, unpinned } = normalizeSelectionToolbarLists(toolbar())
    expect(order.slice(order.indexOf("default-sentence-analysis"))).toEqual([
      "default-sentence-analysis",
      ID,
      "default-improve-writing",
    ])
    // Turned on, it is on the toolbar itself, not in its menu.
    expect(unpinned).not.toContain(ID)
    expect(BUILT_IN_ACTION_DEFAULT_SHORTCUTS).not.toHaveProperty(ID)
  })

  it("is off in a config that has no state for it", () => {
    const { sentenceAnalysisWords: _, ...builtInActions } = toolbar().builtInActions
    // As the resolver reads it, and as the schema fills it in for a config
    // stored before the action came.
    const resolved = findSelectionToolbarAction(
      { ...toolbar(), builtInActions: builtInActions as never },
      ID,
    )!
    expect(resolved.enabled).toBe(false)

    const stored = structuredClone(DEFAULT_CONFIG) as Record<string, any>
    delete stored.selectionToolbar.builtInActions.sentenceAnalysisWords
    const parsed = configSchema.parse(stored)
    expect(parsed.selectionToolbar.builtInActions.sentenceAnalysisWords.enabled).toBe(false)
  })

  it("is the template's action: its name, what it asks the model and its fields", () => {
    const builtIn = findSelectionToolbarAction(toolbar(), ID)!
    const template = CUSTOM_ACTION_TEMPLATES.find(({ id }) => id === "sentence-analysis-words")!
    const made = template.createAction(builtIn.providerId)

    expect(builtIn.name).toBe(made.name)
    expect(builtIn.name).toBe(template.nameKey)
    expect(builtIn.systemPrompt).toBe(made.systemPrompt)
    expect(builtIn.prompt).toBe(made.prompt)
    // An icon of its own, the template's too: on the toolbar it stands next to
    // Sentence Analysis, whose icon it had.
    expect(builtIn.icon).toBe("streamline-color:definition-search-book-flat")
    expect(builtIn.icon).toBe(made.icon)
    expect(CUSTOM_ACTION_TEMPLATES.find(({ id }) => id === "sentence-analysis-words")?.icon).toBe(
      made.icon,
    )
    expect(findSelectionToolbarAction(toolbar(), "default-sentence-analysis")!.icon).toBe(
      "streamline-color:search-visual-flat",
    )
    expect(builtIn.outputSchema).toEqual(
      made.outputSchema.map((field) => ({ ...field, id: `default-${field.id}` })),
    )
    expect(builtIn.outputSchema.at(-1)!.id).toBe("default-sentence-analysis-words")
    // The same card and word list, for its own field ids.
    expect(builtIn.layout).toBe(
      made.layout!.replaceAll("sentence-analysis-", "default-sentence-analysis-"),
    )
    expect(builtIn.layout).toContain('data-call-all="rf-words"')
  })

  it("stores only the reader's settings, and a key once they give it one", () => {
    const on = patchSelectionToolbarAction(toolbar(), ID, { enabled: true })
    expect(on.builtInActions.sentenceAnalysisWords).toMatchObject({ enabled: true })
    expect(on.builtInActions.sentenceAnalysisWords).not.toHaveProperty("shortcut")
    expect(on.builtInActions.sentenceAnalysisWords).not.toHaveProperty("layout")
    expect(findSelectionToolbarAction(on, ID)!.enabled).toBe(true)

    const keyed = patchSelectionToolbarAction(on, ID, { shortcut: "Alt+Shift+V" })
    expect(keyed.builtInActions.sentenceAnalysisWords.shortcut).toBe("Alt+Shift+V")
    expect(findSelectionToolbarAction(keyed, ID)!.shortcut).toBe("Alt+Shift+V")
  })
})
