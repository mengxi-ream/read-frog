import { describe, expect, it } from "vitest"
import { testSeries } from "@/utils/config/__tests__/example/v126"
import { migrate as migrateToV127 } from "@/utils/config/migration-scripts/v126-to-v127"
import { migrate as migrateToV131 } from "@/utils/config/migration-scripts/v130-to-v131"
import { migrate as moveOffDroppedModels } from "@/utils/config/migration-scripts/v132-to-v133"
import { migrate as moveIfapiOffLuna } from "@/utils/config/migration-scripts/v147-to-v148"
import { migrate as migrateV159ToV160 } from "@/utils/config/migration-scripts/v159-to-v160"
import { configSchema } from "../config"

const HAIKU = "read-frog-ai:claude-haiku-5-5"

// The v126 fixtures use gemini-2.5-pro and deepseek-v4-flash, which v132-to-v133 moves off and
// the model lists dropped in v138, IF API on gpt-6-luna, which v147-to-v148 moves off and
// @read-frog/providers 0.2.0 dropped, and gpt-4o-mini, which v159-to-v160 moves off. Model ids
// are not what this file tests, so every fixture starts on the models those migrations write.
function fixture(id: string) {
  return migrateV159ToV160(
    moveIfapiOffLuna(moveOffDroppedModels(structuredClone(testSeries[id]!.config))),
  )
}

/** What the migrations that move Built-in AI ids write: v127 tiers to Luna, then v131 Luna to Haiku. */
function migrateBuiltInAiIds(config: unknown) {
  return migrateToV131(migrateToV127(config))
}

// A UI context can read storage before the background's v126 → v127 migration
// runs. A tier id (`read-frog-free-ai`, `read-frog-advance-ai`) parses either
// way; read there as the model the migrations end on for it (v127, then
// v131), it runs on that model, and a write from there stores it, rather
// than an id that names no provider, which features take for no choice
// (`isUsableProviderRef`).
describe("configSchema on a config from before Built-in AI models", () => {
  it.each(Object.keys(testSeries))("reads %s as the migrations write it", (id) => {
    const config = fixture(id)
    const parsed = configSchema.safeParse(config)

    expect(parsed.error).toBeUndefined()
    expect(parsed.data).toEqual(configSchema.parse(migrateBuiltInAiIds(config)))
  })

  it("reads every field that holds a provider id", () => {
    const config = fixture("complex-config-from-v020")
    config.pageTranslation.providerId = "read-frog-advance-ai"
    config.videoSubtitles.providerId = "read-frog-free-ai"
    config.inputTranslation.providerId = "read-frog-advance-ai"
    config.languageDetection = { mode: "llm", providerId: "read-frog-free-ai" }
    config.selectionToolbar.features.translate.providerId = "read-frog-advance-ai"
    config.selectionToolbar.builtInActions.dictionary.providerId = "read-frog-advance-ai"
    config.selectionToolbar.noteSuggestion.providerId = "read-frog-free-ai"
    config.translationHub = {
      ...config.translationHub,
      selectedProviderIds: [
        "read-frog-free-ai",
        "google-translate-default",
        "read-frog-advance-ai",
      ],
    }

    const parsed = configSchema.parse(config)

    expect(parsed).toEqual(configSchema.parse(migrateBuiltInAiIds(config)))
    expect(parsed.pageTranslation.providerId).toBe(HAIKU)
    expect(parsed.videoSubtitles.providerId).toBe(HAIKU)
    expect(parsed.inputTranslation.providerId).toBe(HAIKU)
    expect(parsed.languageDetection.providerId).toBe(HAIKU)
    expect(parsed.selectionToolbar.features.translate.providerId).toBe(HAIKU)
    expect(parsed.selectionToolbar.builtInActions.dictionary.providerId).toBe(HAIKU)
    expect(parsed.selectionToolbar.noteSuggestion.providerId).toBe(HAIKU)
    expect(parsed.translationHub.selectedProviderIds).toEqual([HAIKU, "google-translate-default"])
  })

  it("fills the built-in actions a config from before v104 lacks with the model the migrations end on", () => {
    const config = fixture("complex-config-from-v020")
    delete config.selectionToolbar.builtInActions.sentenceAnalysis
    delete config.selectionToolbar.builtInActions.improveWriting

    const parsed = configSchema.parse(config)

    expect(parsed.selectionToolbar.builtInActions.sentenceAnalysis.providerId).toBe(HAIKU)
    expect(parsed.selectionToolbar.builtInActions.improveWriting.providerId).toBe(HAIKU)
  })

  it("keeps a provider id nothing knows, which the feature asks to choose again when it runs", () => {
    const config = fixture("complex-config-from-v020")
    config.pageTranslation.providerId = "read-frog-pro-ai"

    const parsed = configSchema.safeParse(config)

    expect(parsed.error).toBeUndefined()
    expect(parsed.data?.pageTranslation.providerId).toBe("read-frog-pro-ai")
  })
})
