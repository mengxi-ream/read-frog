import { describe, expect, it } from "vitest"
import { configSchema } from "@/types/config/config"
import { migrate } from "../../migration-scripts/v166-to-v167"
import { testSeries as v166TestSeries } from "../example/v166"

const ID = "default-sentence-analysis-with-words"

function toolbar(overrides: Record<string, unknown> = {}) {
  return {
    selectionToolbar: {
      builtInActions: {
        dictionary: { enabled: true, providerId: "deepseek-default", shortcut: "Alt+Shift+D" },
        sentenceAnalysis: { enabled: true, providerId: "read-frog-ai:gpt-6-luna" },
        improveWriting: { enabled: false, providerId: "deepseek-default" },
      },
      customActions: [{ id: "mine" }],
      order: [
        "translate",
        "speak",
        "default-dictionary",
        "default-sentence-analysis",
        "default-improve-writing",
        "mine",
      ],
      unpinned: ["default-improve-writing"],
      ...overrides,
    },
  }
}

describe("v166-to-v167 migration", () => {
  // As a new install has it, whatever the other actions run on: a value taken
  // from another field would differ from what the cloud reads as the action's
  // default, and go up as a change of the user's (SYNC.md).
  it("adds the action turned off, without a key, on Built-in AI's default model", () => {
    const migrated = migrate(toolbar())
    expect(migrated.selectionToolbar.builtInActions.sentenceAnalysisWords).toEqual({
      enabled: false,
      providerId: "read-frog-ai:claude-haiku-5-5",
    })
    // The others are as they were.
    expect(migrated.selectionToolbar.builtInActions).toMatchObject(
      toolbar().selectionToolbar.builtInActions,
    )
  })

  // The schema's parse gives the action its place, as for any order that
  // does not name it.
  it("leaves the toolbar's order and its menu to the parse", () => {
    const before = toolbar()
    const migrated = migrate(before)
    expect(migrated.selectionToolbar.order).toBe(before.selectionToolbar.order)
    expect(migrated.selectionToolbar.unpinned).toBe(before.selectionToolbar.unpinned)
  })

  // A UI context that loaded ahead of the migration stored what the schema
  // fills in, with the config still marked v166.
  it("keeps a state that is there", () => {
    const stored = toolbar({
      builtInActions: {
        ...toolbar().selectionToolbar.builtInActions,
        sentenceAnalysisWords: { enabled: true, providerId: "deepseek-default" },
      },
    })
    expect(migrate(stored)).toBe(stored)
  })

  it("is the same config again on a second run, and leaves what is no config alone", () => {
    const once = migrate(toolbar())
    expect(migrate(once)).toBe(once)
    expect(migrate(null)).toBeNull()
    expect(migrate({ language: {} })).toEqual({ language: {} })
    const noToolbar = { selectionToolbar: "broken" }
    expect(migrate(noToolbar)).toBe(noToolbar)
    const noActions = { selectionToolbar: { order: ["translate"] } }
    expect(migrate(noActions)).toBe(noActions)
  })

  it.each(Object.entries(v166TestSeries))(
    "turns the %s example into a config the schema takes, with the action off and in its place",
    (_name, { config }) => {
      const parsed = configSchema.parse(migrate(config))
      expect(parsed.selectionToolbar.builtInActions.sentenceAnalysisWords.enabled).toBe(false)
      const { order } = parsed.selectionToolbar
      expect(order[order.indexOf("default-sentence-analysis") + 1]).toBe(ID)
    },
  )
})
