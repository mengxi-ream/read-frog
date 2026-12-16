import { describe, expect, it } from "vitest"
import { migrate } from "../../migration-scripts/v152-to-v153"

const EVERY_USE = {
  pageTranslation: "high",
  videoSubtitles: "high",
  selectionTranslation: "high",
  inputTranslation: "high",
  noteSuggestion: "high",
  chat: "high",
  "default-dictionary": "high",
  "default-sentence-analysis": "high",
  "default-improve-writing": "high",
}

describe("v152-to-v153 migration", () => {
  it("gives the level picked for a model to every use of it, and keeps everything else", () => {
    const config = {
      uiLanguage: "auto",
      builtInAi: {
        models: { "gpt-6.2-sol": { reasoning: "high" }, "gpt-6-luna": {} },
      },
    }

    expect(migrate(config)).toEqual({
      uiLanguage: "auto",
      builtInAi: {
        models: { "gpt-6.2-sol": { reasoning: EVERY_USE }, "gpt-6-luna": {} },
      },
    })
    // The stored config is not changed in place.
    expect(config.builtInAi.models["gpt-6.2-sol"].reasoning).toBe("high")
  })

  it("returns a config with no level to move, or that is not a config, as it is", () => {
    const none = { builtInAi: { models: { "gpt-6-luna": {} } } }
    const moved = { builtInAi: { models: { "gpt-6-luna": { reasoning: { chat: "low" } } } } }
    const noModels = { uiLanguage: "auto" }

    expect(migrate(none)).toBe(none)
    expect(migrate(moved)).toBe(moved)
    expect(migrate(noModels)).toBe(noModels)
    expect(migrate(null)).toBeNull()
  })

  it("leaves settings that are not an object to the schema", () => {
    const config = {
      builtInAi: { models: { broken: "high", "gpt-6.2-sol": { reasoning: "low" } } },
    }

    expect(migrate(config).builtInAi.models).toEqual({
      broken: "high",
      "gpt-6.2-sol": {
        reasoning: Object.fromEntries(Object.keys(EVERY_USE).map((use) => [use, "low"])),
      },
    })
  })

  it("keeps a model id that names an object property as a key of its own", () => {
    const models = JSON.parse('{"__proto__": {"reasoning": "low"}}')
    const migrated = migrate({ builtInAi: { models } }).builtInAi.models

    expect(Object.getPrototypeOf(migrated)).toBe(Object.prototype)
    expect(Object.hasOwn(migrated, "__proto__")).toBe(true)
  })
})
