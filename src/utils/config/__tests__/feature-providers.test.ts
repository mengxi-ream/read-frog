import type { ProviderConfig, ProvidersConfig } from "@read-frog/providers"
import type { HostedAiStatus, HostedAiTierStatus } from "@/utils/hosted-ai/types"
import {
  DEFAULT_BUILT_IN_AI_PROVIDER_ID,
  DEFAULT_PROVIDER_CONFIG,
  isAPIProviderConfig,
  sanitizeHostedAiModels,
} from "@read-frog/providers"
import { afterEach, describe, expect, it, vi } from "vitest"
import { buildFreshDefaultConfig, DEFAULT_CONFIG } from "@/utils/constants/config"
import {
  buildFeatureProviderPatch,
  getAvailableFeatureKeys,
  getShownFeatureKeys,
} from "@/utils/constants/feature-providers"
import {
  DEPRECATED_STATUS_FIELDS,
  LUNA_PROVIDER_ID,
  SOL_PROVIDER_ID,
  testHostedAiModels,
} from "@/utils/hosted-ai/__tests__/test-models"
import { isSystemProviderSelectorItem } from "@/utils/providers/provider-display"
import {
  BUILT_IN_AI_PROVIDER_LOGO,
  getSelectableProvidersForCapability,
} from "@/utils/providers/provider-registry"
import {
  computeLanguageDetectionFallbackAfterDeletion,
  computeProviderFallbacksAfterDeletion,
  computeSelectionToolbarCustomActionFallbacksAfterDeletion,
  findFeatureMissingProvider,
  getActionsMovedByProviderDeletion,
  resolveLanguageDetectionConfigForModeChange,
} from "../helpers"

// The default providers, each set up with a key: a preset with none is no
// provider a feature falls back to (`lacksItsKey`).
const SET_UP_PROVIDERS: ProvidersConfig = DEFAULT_CONFIG.providersConfig.map((provider) =>
  isAPIProviderConfig(provider) ? { ...provider, apiKey: "sk-test" } : provider,
)

function getProviderById(id: string): ProviderConfig {
  const provider = SET_UP_PROVIDERS.find((item) => item.id === id)
  if (!provider) throw new Error(`Provider "${id}" not found in DEFAULT_CONFIG.providersConfig`)
  return provider
}

/** Every hosted feature reporting the same verdict on both tiers. */
function statusWithAllTiers(tier: HostedAiTierStatus): HostedAiStatus {
  const entry = { normal: tier, advance: tier }
  return {
    ...DEPRECATED_STATUS_FIELDS,
    creditPools: [],
    models: testHostedAiModels(),
    featureStatus: {
      pageTranslation: entry,
      customAction: entry,
      noteSuggestion: entry,
      selectionTranslation: entry,
      videoSubtitles: entry,
      inputTranslation: entry,
      languageDetection: entry,
    },
  }
}

describe("feature providers", () => {
  describe("buildFeatureProviderPatch", () => {
    it("builds patch for a single feature assignment", () => {
      const patch = buildFeatureProviderPatch({
        pageTranslation: "openai-default",
      })

      expect(patch).toEqual({
        pageTranslation: {
          providerId: "openai-default",
        },
      })
    })

    it("builds patch for the note suggestion feature", () => {
      const patch = buildFeatureProviderPatch({
        noteSuggestion: LUNA_PROVIDER_ID,
      })

      expect(patch).toEqual({
        selectionToolbar: {
          noteSuggestion: {
            providerId: LUNA_PROVIDER_ID,
          },
        },
      })
    })

    it("builds patch for multiple feature assignments", () => {
      const patch = buildFeatureProviderPatch({
        pageTranslation: "google-translate-default",
        selectionTranslation: "openai-default",
      })

      expect(patch).toEqual({
        pageTranslation: {
          providerId: "google-translate-default",
        },
        selectionToolbar: {
          features: {
            translate: {
              providerId: "openai-default",
            },
          },
        },
      })
    })
  })

  describe("the features a provider can be assigned to", () => {
    afterEach(() => {
      vi.unstubAllEnvs()
      vi.unstubAllGlobals()
    })

    const sidePanelOn = DEFAULT_CONFIG
    const sidePanelOff = {
      ...DEFAULT_CONFIG,
      sidePanel: { ...DEFAULT_CONFIG.sidePanel, enabled: false },
    }

    it("has Chat only while the side panel is on", () => {
      expect(getAvailableFeatureKeys(sidePanelOff)).not.toContain("chat")
      expect(getShownFeatureKeys(sidePanelOff)).not.toContain("chat")
      expect(getAvailableFeatureKeys(sidePanelOn)).toContain("chat")
      expect(getShownFeatureKeys(sidePanelOn)).toContain("chat")
    })

    it("has no Chat on a phone, which has no side panel, whatever the switch says", () => {
      vi.stubGlobal("navigator", {
        userAgent: "Mozilla/5.0 (Linux; Android 15; Pixel 9) Chrome/146.0.0.0 Mobile Safari/537.36",
      })
      expect(getAvailableFeatureKeys(sidePanelOn)).not.toContain("chat")
    })

    it("keeps a feature that is switched off, which only the shown list drops", () => {
      const subtitlesOff = {
        ...sidePanelOn,
        videoSubtitles: { ...sidePanelOn.videoSubtitles, enabled: false },
      }
      expect(getAvailableFeatureKeys(subtitlesOff)).toContain("videoSubtitles")
      expect(getShownFeatureKeys(subtitlesOff)).not.toContain("videoSubtitles")
      expect(getShownFeatureKeys(subtitlesOff)).toContain("chat")
    })

    it("writes Chat's provider where the message box's model menu reads it", () => {
      expect(buildFeatureProviderPatch({ chat: LUNA_PROVIDER_ID })).toEqual({
        chat: { providerId: LUNA_PROVIDER_ID },
      })
    })
  })

  describe("getSelectableProvidersForCapability", () => {
    it("marks registry-backed system providers for selector grouping", () => {
      const providers = getSelectableProvidersForCapability(
        "customAction",
        [],
        sanitizeHostedAiModels(testHostedAiModels()),
      )

      expect(providers).toHaveLength(5)
      expect(providers).toContainEqual(
        expect.objectContaining({
          kind: "system",
          id: LUNA_PROVIDER_ID,
          name: "GPT-6 Luna",
          logo: expect.any(Function),
        }),
      )

      const builtInAiProvider = providers[0]
      expect(builtInAiProvider && isSystemProviderSelectorItem(builtInAiProvider)).toBe(true)
      if (!builtInAiProvider || !isSystemProviderSelectorItem(builtInAiProvider)) {
        throw new Error("Built-in AI provider selector item was not returned")
      }
      expect(builtInAiProvider.logo("light")).toBe(BUILT_IN_AI_PROVIDER_LOGO)
    })
  })

  describe("computeProviderFallbacksAfterDeletion", () => {
    it("returns fallback assignments for every affected feature when candidates exist", () => {
      const config = {
        ...DEFAULT_CONFIG,
        pageTranslation: {
          ...DEFAULT_CONFIG.pageTranslation,
          providerId: "deleted-provider",
        },
        videoSubtitles: {
          ...DEFAULT_CONFIG.videoSubtitles,
          providerId: "deleted-provider",
        },
        selectionToolbar: {
          ...DEFAULT_CONFIG.selectionToolbar,
          features: {
            ...DEFAULT_CONFIG.selectionToolbar.features,
            translate: { enabled: true, providerId: "deleted-provider", shortcut: "Alt+T" },
          },
        },
        inputTranslation: {
          ...DEFAULT_CONFIG.inputTranslation,
          providerId: "deleted-provider",
        },
      }

      const remainingProviders = [
        getProviderById("google-translate-default"),
        getProviderById("openai-default"),
      ]

      const fallbacks = computeProviderFallbacksAfterDeletion(
        "deleted-provider",
        config,
        remainingProviders,
      )

      expect(fallbacks).toEqual({
        pageTranslation: "google-translate-default",
        videoSubtitles: "google-translate-default",
        selectionTranslation: "google-translate-default",
        inputTranslation: "google-translate-default",
      })
    })

    it("keeps a fresh profile off Microsoft when it deletes its provider in translationOnly mode", () => {
      // Microsoft cannot run translationOnly page mode (translation-only-gate.ts), and the
      // provider pickers hide it while that mode is active — falling back onto it leaves the
      // page-translate slot pointing at an option missing from its own list, which is what the
      // selector then crashes on. Nothing in the fallback consults the gate, so the guarantee
      // rests entirely on Google leading DEFAULT_PROVIDER_CONFIG_LIST.
      const config = {
        ...DEFAULT_CONFIG,
        pageTranslation: {
          ...DEFAULT_CONFIG.pageTranslation,
          mode: "translationOnly" as const,
          providerId: "deleted-provider",
        },
      }

      const fallbacks = computeProviderFallbacksAfterDeletion(
        "deleted-provider",
        config,
        SET_UP_PROVIDERS,
      )

      expect(fallbacks.pageTranslation).toBe("google-translate-default")
    })

    it("uses the system Normal tier when page translation has no local fallback", () => {
      const config = {
        ...DEFAULT_CONFIG,
        pageTranslation: {
          ...DEFAULT_CONFIG.pageTranslation,
          providerId: "deleted-provider",
        },
      }

      const remainingProviders: ProviderConfig[] = []

      const fallbacks = computeProviderFallbacksAfterDeletion(
        "deleted-provider",
        config,
        remainingProviders,
      )

      expect(fallbacks.pageTranslation).toBe(DEFAULT_BUILT_IN_AI_PROVIDER_ID)
    })

    it("skips disabled local providers before using the system Normal tier", () => {
      const config = {
        ...DEFAULT_CONFIG,
        pageTranslation: {
          ...DEFAULT_CONFIG.pageTranslation,
          providerId: "deleted-provider",
        },
      }

      const remainingProviders = [
        {
          ...getProviderById("openai-default"),
          enabled: false,
        },
      ]

      const fallbacks = computeProviderFallbacksAfterDeletion(
        "deleted-provider",
        config,
        remainingProviders,
      )

      expect(fallbacks.pageTranslation).toBe(DEFAULT_BUILT_IN_AI_PROVIDER_ID)
    })

    it("falls back to the system Normal tier for selection toolbar translation when no local provider is available", () => {
      const config = {
        ...DEFAULT_CONFIG,
        selectionToolbar: {
          ...DEFAULT_CONFIG.selectionToolbar,
          features: {
            ...DEFAULT_CONFIG.selectionToolbar.features,
            translate: { enabled: true, providerId: "deleted-provider", shortcut: "Alt+T" },
          },
        },
      }

      const fallbacks = computeProviderFallbacksAfterDeletion("deleted-provider", config, [])

      expect(fallbacks).toEqual({ selectionTranslation: DEFAULT_BUILT_IN_AI_PROVIDER_ID })
    })

    it("falls back to the system Normal tier for note suggestion when no local llm provider remains", () => {
      const config = {
        ...DEFAULT_CONFIG,
        selectionToolbar: {
          ...DEFAULT_CONFIG.selectionToolbar,
          noteSuggestion: {
            ...DEFAULT_CONFIG.selectionToolbar.noteSuggestion,
            providerId: "deleted-provider",
          },
        },
      }

      const fallbacks = computeProviderFallbacksAfterDeletion("deleted-provider", config, [
        getProviderById("google-translate-default"),
      ])

      expect(fallbacks).toEqual({ noteSuggestion: DEFAULT_BUILT_IN_AI_PROVIDER_ID })
    })

    it("moves Chat off a deleted provider, to another of the user's LLM providers first", () => {
      const config = {
        ...DEFAULT_CONFIG,
        chat: { ...DEFAULT_CONFIG.chat, providerId: "deleted-provider" },
      }

      expect(
        computeProviderFallbacksAfterDeletion("deleted-provider", config, [
          getProviderById("google-translate-default"),
          getProviderById("openai-default"),
        ]),
      ).toEqual({ chat: "openai-default" })
      // A translator cannot chat: with no LLM provider left, Chat goes back to
      // Built-in AI, on the model Chat starts with, which is not the other features'.
      expect(
        computeProviderFallbacksAfterDeletion("deleted-provider", config, [
          getProviderById("google-translate-default"),
        ]),
      ).toEqual({ chat: LUNA_PROVIDER_ID })
      expect(DEFAULT_CONFIG.chat.providerId).toBe(LUNA_PROVIDER_ID)
    })
  })

  describe("findFeatureMissingProvider", () => {
    // Built-in AI declares every FEATURE_KEYS capability and is synthesized by
    // the registry rather than stored in providersConfig. With no status to
    // judge them by, they count as usable — so deleting local providers cannot
    // report a feature missing. These cases used to report videoSubtitles
    // missing; that was only true while the built-ins lacked the capability.
    // The status-aware cases below cover when they do not count.
    it("returns null even with no local providers left", () => {
      const remainingProviders: ProviderConfig[] = []

      expect(findFeatureMissingProvider(remainingProviders)).toBeNull()
    })

    it("returns null when all features have at least one compatible provider", () => {
      const remainingProviders = [getProviderById("google-translate-default")]

      expect(findFeatureMissingProvider(remainingProviders)).toBeNull()
    })

    it("does not report a feature missing just because every local provider is disabled", () => {
      const remainingProviders = [
        {
          ...getProviderById("openai-default"),
          enabled: false,
        },
      ]

      expect(findFeatureMissingProvider(remainingProviders)).toBeNull()
    })

    it("keeps llm language detection available on Built-in AI alone", () => {
      // Deleting the last BYOK LLM used to force detection back to basic. It
      // no longer does: the built-ins declare the languageDetection capability,
      // so a hosted provider is always a legal target.
      const config = {
        ...DEFAULT_CONFIG,
        languageDetection: {
          mode: "llm" as const,
          providerId: "deleted-provider",
        },
      }
      const remainingProviders = [getProviderById("google-translate-default")]

      expect(findFeatureMissingProvider(remainingProviders, config)).toBeNull()
    })

    // The built-ins are in every capability list, so "a provider exists" is
    // always true and cannot gate anything. Judged against a status that walls
    // them off, the guard becomes able to fire again.
    describe("when the account cannot run Built-in AI", () => {
      const walledOffTier: HostedAiTierStatus = {
        accessAllowed: true,
        available: false,
        unavailableReason: "ultra_required",
        upgradeTo: "ultra",
        modelRevision: "r1",
      }
      const walledOff = statusWithAllTiers(walledOffTier)

      it("reports the first feature left with nothing that can run it", () => {
        expect(findFeatureMissingProvider([], DEFAULT_CONFIG, walledOff)).toBe("pageTranslation")
      })

      it("stays null while a local provider still covers every feature", () => {
        // Keyless translate providers cover the translation features, so a free
        // account deleting its last LLM key is not left with nothing.
        const remainingProviders = [
          getProviderById("google-translate-default"),
          getProviderById("openai-default"),
        ]

        expect(findFeatureMissingProvider(remainingProviders, DEFAULT_CONFIG, walledOff)).toBeNull()
      })

      it("reports the LLM-only feature when only keyless translate providers remain", () => {
        // Google/Microsoft cover the four translate features; note suggestion
        // needs an LLM, so it is what the guard trips on.
        const remainingProviders = [
          getProviderById("google-translate-default"),
          getProviderById("microsoft-translate-default"),
        ]

        expect(findFeatureMissingProvider(remainingProviders, DEFAULT_CONFIG, walledOff)).toBe(
          "noteSuggestion",
        )
      })

      it("guards a feature the user has switched off, because its providerId is still stored", () => {
        // computeProviderFallbacksAfterDeletion can only reassign a slot when a
        // replacement exists. Letting this through would leave
        // noteSuggestion.providerId pointing at a provider that no longer
        // exists, which resolves to null the moment it is switched back on.
        const config = {
          ...DEFAULT_CONFIG,
          selectionToolbar: {
            ...DEFAULT_CONFIG.selectionToolbar,
            noteSuggestion: { ...DEFAULT_CONFIG.selectionToolbar.noteSuggestion, enabled: false },
          },
        }
        const remainingProviders = [
          getProviderById("google-translate-default"),
          getProviderById("microsoft-translate-default"),
        ]

        expect(findFeatureMissingProvider(remainingProviders, config, walledOff)).toBe(
          "noteSuggestion",
        )
      })

      it("reports languageDetection when only its own tier is walled off", () => {
        // Reachable only because funding is per feature: an LLM provider covers
        // note suggestion, and the built-ins cover it too, while hosted
        // languageDetection is the one tier this account cannot run.
        const languageDetectionWalledOff = statusWithAllTiers({
          accessAllowed: true,
          available: true,
          unavailableReason: null,
          upgradeTo: null,
          modelRevision: "r1",
        })
        languageDetectionWalledOff.featureStatus.languageDetection = {
          normal: walledOffTier,
          advance: walledOffTier,
        }
        const config = {
          ...DEFAULT_CONFIG,
          languageDetection: { mode: "llm" as const, providerId: "deleted-provider" },
        }

        expect(findFeatureMissingProvider([], config, languageDetectionWalledOff)).toBe(
          "languageDetection",
        )
      })

      it("does not fire on a merely exhausted quota", () => {
        // Transient: the account can run Built-in AI, just not this minute.
        const exhausted = statusWithAllTiers({
          accessAllowed: true,
          available: false,
          unavailableReason: "quota_exhausted",
          upgradeTo: null,
          modelRevision: "r1",
        })

        expect(findFeatureMissingProvider([], DEFAULT_CONFIG, exhausted)).toBeNull()
      })
    })
  })

  describe("computeSelectionToolbarCustomActionFallbacksAfterDeletion", () => {
    it("reassigns the built-in Dictionary provider without changing custom actions", () => {
      const config = {
        ...DEFAULT_CONFIG,
        selectionToolbar: {
          ...DEFAULT_CONFIG.selectionToolbar,
          builtInActions: {
            ...DEFAULT_CONFIG.selectionToolbar.builtInActions,
            dictionary: {
              ...DEFAULT_CONFIG.selectionToolbar.builtInActions.dictionary,
              providerId: "deleted-provider",
            },
          },
        },
      }

      const result = computeSelectionToolbarCustomActionFallbacksAfterDeletion(
        "deleted-provider",
        config,
        [getProviderById("jalapenocloud-default")],
      )

      expect(result?.builtInActions.dictionary.providerId).toBe("jalapenocloud-default")
      expect(result?.customActions).toEqual([])
    })

    it("reassigns the built-in Sentence Analysis provider and leaves the Dictionary's", () => {
      const config = {
        ...DEFAULT_CONFIG,
        selectionToolbar: {
          ...DEFAULT_CONFIG.selectionToolbar,
          builtInActions: {
            ...DEFAULT_CONFIG.selectionToolbar.builtInActions,
            sentenceAnalysis: { enabled: false, providerId: "deleted-provider" },
          },
        },
      }

      const result = computeSelectionToolbarCustomActionFallbacksAfterDeletion(
        "deleted-provider",
        config,
        [getProviderById("jalapenocloud-default")],
      )

      expect(result?.builtInActions).toEqual({
        dictionary: DEFAULT_CONFIG.selectionToolbar.builtInActions.dictionary,
        sentenceAnalysis: {
          enabled: false,
          providerId: "jalapenocloud-default",
          notebaseConnection: undefined,
        },
        sentenceAnalysisWords: DEFAULT_CONFIG.selectionToolbar.builtInActions.sentenceAnalysisWords,
        improveWriting: DEFAULT_CONFIG.selectionToolbar.builtInActions.improveWriting,
      })
    })

    it("reassigns affected custom actions to the first enabled llm provider", () => {
      const config = {
        ...DEFAULT_CONFIG,
        selectionToolbar: {
          ...DEFAULT_CONFIG.selectionToolbar,
          customActions: [
            {
              id: "action-a",
              name: "Action A",
              enabled: true,
              icon: "tabler:sparkles",
              providerId: "deleted-provider",
              systemPrompt: "",
              prompt: "{{selection}}",
              outputSchema: [
                {
                  id: "field-a",
                  name: "summary",
                  type: "string" as const,
                  description: "",
                },
              ],
            },
          ],
        },
      }

      const remainingProviders = [
        {
          ...getProviderById("openai-default"),
          enabled: false,
        },
        getProviderById("jalapenocloud-default"),
      ]

      const result = computeSelectionToolbarCustomActionFallbacksAfterDeletion(
        "deleted-provider",
        config,
        remainingProviders,
      )

      expect(result?.customActions).toEqual([
        expect.objectContaining({
          id: "action-a",
          providerId: "jalapenocloud-default",
        }),
      ])
    })

    // A newer build changed it: this build does not change it (`locked.ts`). It asks for a
    // new provider where it runs, as on a device the delete reaches by sync.
    it("leaves an action that needs an update on the deleted provider", () => {
      const action = (id: string) => ({
        id,
        name: id,
        enabled: true,
        icon: "tabler:sparkles",
        providerId: "deleted-provider",
        systemPrompt: "",
        prompt: "{{selection}}",
        outputSchema: [],
      })
      const config = {
        ...DEFAULT_CONFIG,
        selectionToolbar: {
          ...DEFAULT_CONFIG.selectionToolbar,
          customActions: [action("open"), action("locked")],
        },
      }
      const locked = new Set(["ai_action/locked"])

      const result = computeSelectionToolbarCustomActionFallbacksAfterDeletion(
        "deleted-provider",
        config,
        [getProviderById("jalapenocloud-default")],
        undefined,
        locked,
      )

      expect(result?.customActions).toEqual([
        expect.objectContaining({ id: "open", providerId: "jalapenocloud-default" }),
        expect.objectContaining({ id: "locked", providerId: "deleted-provider" }),
      ])
      expect(
        getActionsMovedByProviderDeletion("deleted-provider", config, locked).map(({ id }) => id),
      ).toEqual(["open"])
      // With only it on the provider, nothing moves, and nothing stops the delete.
      const onlyLocked = {
        ...config,
        selectionToolbar: { ...config.selectionToolbar, customActions: [action("locked")] },
      }
      expect(getActionsMovedByProviderDeletion("deleted-provider", onlyLocked, locked)).toEqual([])
    })

    it("falls back to built-in AI when no enabled llm provider is available", () => {
      const config = {
        ...DEFAULT_CONFIG,
        selectionToolbar: {
          ...DEFAULT_CONFIG.selectionToolbar,
          customActions: [
            {
              id: "action-a",
              name: "Action A",
              enabled: true,
              icon: "tabler:sparkles",
              providerId: "deleted-provider",
              systemPrompt: "",
              prompt: "{{selection}}",
              outputSchema: [
                {
                  id: "field-a",
                  name: "summary",
                  type: "string" as const,
                  description: "",
                },
              ],
            },
          ],
        },
      }

      const remainingProviders = [
        {
          ...getProviderById("openai-default"),
          enabled: false,
        },
      ]

      const result = computeSelectionToolbarCustomActionFallbacksAfterDeletion(
        "deleted-provider",
        config,
        remainingProviders,
      )

      expect(result?.customActions).toEqual([
        expect.objectContaining({
          id: "action-a",
          providerId: DEFAULT_BUILT_IN_AI_PROVIDER_ID,
        }),
      ])
    })
  })

  describe("resolveLanguageDetectionConfigForModeChange", () => {
    it("assigns the first enabled llm provider when switching from basic to llm", () => {
      const result = resolveLanguageDetectionConfigForModeChange(
        DEFAULT_CONFIG.languageDetection,
        "llm",
        SET_UP_PROVIDERS,
      )

      expect(result).toEqual({
        mode: "llm",
        providerId: "openai-default",
      })
    })

    it("keeps the current provider when it is already an enabled llm provider", () => {
      const result = resolveLanguageDetectionConfigForModeChange(
        {
          mode: "basic",
          providerId: "jalapenocloud-default",
        },
        "llm",
        SET_UP_PROVIDERS,
      )

      expect(result).toEqual({
        mode: "llm",
        providerId: "jalapenocloud-default",
      })
    })

    // IF API sends a request without a key rather than fail: a user who added it
    // and has not set its key yet detects on Built-in AI instead of handing the
    // text to a service never set up.
    it("passes over a preset provider with no key", () => {
      const fresh = buildFreshDefaultConfig()
      const ifapi = { ...DEFAULT_PROVIDER_CONFIG.ifapi, id: "ifapi-1" }
      const result = resolveLanguageDetectionConfigForModeChange(fresh.languageDetection, "llm", [
        ...fresh.providersConfig,
        ifapi,
      ])

      expect(result).toEqual({ mode: "llm", providerId: DEFAULT_BUILT_IN_AI_PROVIDER_ID })
      expect(
        resolveLanguageDetectionConfigForModeChange(fresh.languageDetection, "llm", [
          ...fresh.providersConfig,
          { ...ifapi, apiKey: "sk-test" },
        ]),
      ).toEqual({ mode: "llm", providerId: "ifapi-1" })
    })

    it("falls back to Built-in AI when no enabled local llm provider remains", () => {
      const result = resolveLanguageDetectionConfigForModeChange(
        DEFAULT_CONFIG.languageDetection,
        "llm",
        [
          {
            ...getProviderById("openai-default"),
            enabled: false,
          },
          {
            ...getProviderById("jalapenocloud-default"),
            enabled: false,
          },
        ],
      )

      // Switching to llm mode used to be impossible without a BYOK LLM. Built-in
      // AI is always capability-compatible, so the mode is now always reachable
      // and seeds itself with the hosted provider.
      expect(result).toEqual({ mode: "llm", providerId: DEFAULT_BUILT_IN_AI_PROVIDER_ID })
    })

    describe("with a Built-in AI model stored", () => {
      const allowedTier: HostedAiTierStatus = {
        accessAllowed: true,
        available: true,
        unavailableReason: null,
        upgradeTo: null,
        modelRevision: "r1",
      }
      const walledOffTier: HostedAiTierStatus = {
        accessAllowed: true,
        available: false,
        unavailableReason: "ultra_required",
        upgradeTo: "ultra",
        modelRevision: "r1",
      }

      it("keeps the model while status is loading or could not be fetched", () => {
        // With no status the usable ids name the default model alone.
        const result = resolveLanguageDetectionConfigForModeChange(
          { mode: "basic", providerId: SOL_PROVIDER_ID },
          "llm",
          SET_UP_PROVIDERS,
          undefined,
        )

        expect(result).toEqual({ mode: "llm", providerId: SOL_PROVIDER_ID })
      })

      it("keeps a model the status list does not name", () => {
        const result = resolveLanguageDetectionConfigForModeChange(
          { mode: "basic", providerId: "read-frog-ai:retired-model" },
          "llm",
          SET_UP_PROVIDERS,
          statusWithAllTiers(allowedTier),
        )

        expect(result).toEqual({ mode: "llm", providerId: "read-frog-ai:retired-model" })
      })

      it("replaces a model whose tier the account cannot run", () => {
        const status = statusWithAllTiers(allowedTier)
        status.featureStatus.languageDetection = { normal: allowedTier, advance: walledOffTier }

        const result = resolveLanguageDetectionConfigForModeChange(
          { mode: "basic", providerId: SOL_PROVIDER_ID },
          "llm",
          SET_UP_PROVIDERS,
          status,
        )

        expect(result).toEqual({ mode: "llm", providerId: "openai-default" })
      })
    })
  })

  describe("computeLanguageDetectionFallbackAfterDeletion", () => {
    it("reassigns language detection to the first enabled llm provider", () => {
      const config = {
        ...DEFAULT_CONFIG,
        languageDetection: {
          mode: "llm" as const,
          providerId: "deleted-provider",
        },
      }

      const result = computeLanguageDetectionFallbackAfterDeletion("deleted-provider", config, [
        {
          ...getProviderById("openai-default"),
          enabled: false,
        },
        getProviderById("jalapenocloud-default"),
      ])

      expect(result).toBe("jalapenocloud-default")
    })
  })
})
