import type { ProviderCapability } from "@/utils/providers/provider-registry"
import { describe, expect, it } from "vitest"
import { createDefaultDictionaryAction, DEFAULT_CONFIG } from "@/utils/constants/config"
import {
  isUsableProviderRef,
  resolveProviderRefForCapability,
} from "@/utils/providers/provider-registry"
import { configSchema } from "../config"

/**
 * A feature's provider is checked where the feature runs, not by the config
 * schema: a provider deleted or turned off (here, or on a device that synced)
 * leaves the choice pointing nowhere, and the feature asks for a new one. The
 * schema accepts every such reference; nothing else in the config is touched.
 */
function parses(input: unknown) {
  const result = configSchema.safeParse(input)
  expect(result.error).toBeUndefined()
  return result.data!
}

function canRun(capability: ProviderCapability, config: typeof DEFAULT_CONFIG, providerId: string) {
  return isUsableProviderRef(
    resolveProviderRefForCapability(capability, config.providersConfig, providerId),
  )
}

function withDisabled(providerId: string) {
  return DEFAULT_CONFIG.providersConfig.map((provider) =>
    provider.id === providerId ? { ...provider, enabled: false } : provider,
  )
}

describe("provider references in the config", () => {
  it("keeps a built-in feature on a disabled provider, which cannot run it", () => {
    const config = parses({
      ...DEFAULT_CONFIG,
      providersConfig: withDisabled("microsoft-translate-default"),
      pageTranslation: {
        ...DEFAULT_CONFIG.pageTranslation,
        providerId: "microsoft-translate-default",
      },
    })

    expect(config.pageTranslation.providerId).toBe("microsoft-translate-default")
    expect(canRun("pageTranslation", config, config.pageTranslation.providerId)).toBe(false)
  })

  it("keeps a custom action on a disabled provider, which cannot run it", () => {
    const action = createDefaultDictionaryAction()
    if (!action) {
      throw new Error("Dictionary definition missing")
    }
    const config = parses({
      ...DEFAULT_CONFIG,
      providersConfig: withDisabled("openai-default"),
      selectionToolbar: {
        ...DEFAULT_CONFIG.selectionToolbar,
        customActions: [{ ...action, id: "custom-action", providerId: "openai-default" }],
      },
    })

    expect(config.selectionToolbar.customActions[0]?.providerId).toBe("openai-default")
    expect(canRun("customAction", config, "openai-default")).toBe(false)
  })

  it("keeps the built-in Dictionary on a disabled provider", () => {
    const config = parses({
      ...DEFAULT_CONFIG,
      providersConfig: withDisabled("openai-default"),
      selectionToolbar: {
        ...DEFAULT_CONFIG.selectionToolbar,
        builtInActions: {
          dictionary: {
            ...DEFAULT_CONFIG.selectionToolbar.builtInActions.dictionary,
            providerId: "openai-default",
          },
        },
      },
    })

    expect(config.selectionToolbar.builtInActions.dictionary.providerId).toBe("openai-default")
  })

  it("allows built-in AI for custom actions", () => {
    const action = createDefaultDictionaryAction()
    if (!action) {
      throw new Error("Dictionary definition missing")
    }
    const config = parses({
      ...DEFAULT_CONFIG,
      selectionToolbar: {
        ...DEFAULT_CONFIG.selectionToolbar,
        customActions: [{ ...action, id: "custom-action", providerId: "read-frog-ai:gpt-6-luna" }],
      },
    })

    expect(canRun("customAction", config, "read-frog-ai:gpt-6-luna")).toBe(true)
  })

  it("keeps an unknown or disabled provider for selection toolbar translation, which cannot run it", () => {
    for (const [providerId, providersConfig] of [
      ["nonexistent-provider", DEFAULT_CONFIG.providersConfig],
      ["google-translate-default", withDisabled("google-translate-default")],
    ] as const) {
      const config = parses({
        ...DEFAULT_CONFIG,
        providersConfig,
        selectionToolbar: {
          ...DEFAULT_CONFIG.selectionToolbar,
          features: {
            ...DEFAULT_CONFIG.selectionToolbar.features,
            translate: { ...DEFAULT_CONFIG.selectionToolbar.features.translate, providerId },
          },
        },
      })

      expect(config.selectionToolbar.features.translate.providerId).toBe(providerId)
      expect(canRun("selectionTranslation", config, providerId)).toBe(false)
    }
  })

  it("allows built-in AI for every feature that declares the capability", () => {
    // Subtitles and input translation gained hosted routes, so the built-in
    // providers declare those capabilities and the features can run on them.
    for (const providerId of ["read-frog-ai:gpt-6-luna", "read-frog-ai:gpt-6.2-sol"]) {
      for (const capability of [
        "pageTranslation",
        "selectionTranslation",
        "inputTranslation",
        "videoSubtitles",
        "languageDetection",
      ] as const) {
        expect(canRun(capability, DEFAULT_CONFIG, providerId)).toBe(true)
      }
    }
  })

  it("keeps a provider id no capability covers, which no feature can run", () => {
    // The capability gate is what keeps this honest — not a hardcoded list.
    const config = parses({
      ...DEFAULT_CONFIG,
      inputTranslation: { ...DEFAULT_CONFIG.inputTranslation, providerId: "does-not-exist" },
      languageDetection: { mode: "llm" as const, providerId: "google-translate-default" },
    })

    expect(canRun("inputTranslation", config, "does-not-exist")).toBe(false)
    // Pure translate providers cannot run language detection: it needs an LLM.
    expect(canRun("languageDetection", config, "google-translate-default")).toBe(false)
  })
})
