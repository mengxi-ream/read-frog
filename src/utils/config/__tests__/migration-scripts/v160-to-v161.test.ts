import { describe, expect, it } from "vitest"
import { configSchema } from "@/types/config/config"
import { migrateConfig } from "../../migration"
import { migrate } from "../../migration-scripts/v160-to-v161"
import { testSeries as v160TestSeries } from "../example/v160"

const OLD = "read-frog-ai:claude-sonnet-5-5"
const NEW = "read-frog-ai:claude-sonnet-5-6"
const HAIKU = "read-frog-ai:claude-haiku-5-5"
const SOL = "read-frog-ai:gpt-6.2-sol"

/** Every place a config names a provider, each on `providerId`. */
function configOn(providerId: string) {
  return {
    pageTranslation: { enabled: true, providerId, mode: "bilingual" },
    videoSubtitles: { providerId, aiSegmentation: true },
    inputTranslation: { enabled: true, providerId },
    languageDetection: { mode: "llm", providerId },
    chat: { providerId, webAccess: true },
    selectionToolbar: {
      features: { translate: { enabled: true, providerId }, speak: { enabled: true } },
      builtInActions: {
        dictionary: { enabled: true, providerId },
        sentenceAnalysis: { enabled: false, providerId },
        improveWriting: { enabled: true, providerId },
      },
      customActions: [
        { id: "a", providerId },
        { id: "b", providerId: "anthropic-mine" },
      ],
      noteSuggestion: { enabled: true, actionId: "a", providerId },
    },
    translationHub: { selectedProviderIds: ["google-translate-default", providerId] },
  }
}

describe("v160-to-v161 migration", () => {
  it("moves Claude Sonnet 5.5 to 5.6 everywhere the config names a provider", () => {
    const oldConfig = configOn(OLD)

    const migrated = migrate(oldConfig)

    expect(migrated).toEqual(configOn(NEW))
    expect(oldConfig).toEqual(configOn(OLD))
    expect(migrate(migrated)).toBe(migrated)
  })

  it("moves the providers of a stored config of the version before", async () => {
    const config = structuredClone(v160TestSeries["complex-config-from-v020"]!.config)
    config.chat.providerId = OLD
    config.selectionToolbar.builtInActions.dictionary.providerId = OLD

    const migrated = await migrateConfig(config, 160)

    expect(configSchema.safeParse(migrated).success).toBe(true)
    expect(migrated.chat.providerId).toBe(NEW)
    expect(migrated.selectionToolbar.builtInActions.dictionary.providerId).toBe(NEW)
  })

  it.each([
    { selected: [HAIKU, OLD, SOL, NEW], kept: [HAIKU, NEW, SOL] },
    { selected: [NEW, SOL, OLD], kept: [NEW, SOL] },
  ])("keeps one hub card, where the first of the two was", ({ selected, kept }) => {
    const migrated = migrate({ translationHub: { selectedProviderIds: selected } })

    expect(migrated.translationHub.selectedProviderIds).toEqual(kept)
  })

  it("leaves other models, the user's own providers and the reasoning levels", () => {
    const config = {
      ...configOn(SOL),
      providersConfig: [
        {
          id: "anthropic-mine",
          provider: "anthropic",
          model: { model: "claude-sonnet-5-5", isCustomModel: false, customModel: null },
        },
      ],
      builtInAi: { models: { "claude-sonnet-5-5": { reasoning: { chat: "high" } } } },
    }

    expect(migrate(config)).toBe(config)

    const moved = migrate({ ...config, chat: { providerId: OLD } })
    expect(moved.chat.providerId).toBe(NEW)
    expect(moved.providersConfig).toBe(config.providersConfig)
    expect(moved.builtInAi).toBe(config.builtInAi)
  })

  it("leaves malformed shapes for the schema parse", () => {
    const malformed = {
      pageTranslation: null,
      videoSubtitles: [OLD],
      inputTranslation: { providerId: 1 },
      selectionToolbar: { features: null, customActions: "x", builtInActions: [] },
      translationHub: { selectedProviderIds: OLD },
    }

    expect(migrate(malformed)).toBe(malformed)
    expect(migrate(null)).toBeNull()
    expect(
      migrate({ selectionToolbar: { customActions: [null, { id: "a", providerId: OLD }] } }),
    ).toEqual({ selectionToolbar: { customActions: [null, { id: "a", providerId: NEW }] } })
  })
})
