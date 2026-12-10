// @vitest-environment jsdom
import type { HostedAiStatusResult } from "@/components/llm-providers/use-hosted-ai-status"
import type { HostedAiFeature, HostedAiStatus, HostedAiTierStatus } from "@/utils/hosted-ai/types"
import type { ProviderSelectorOption } from "@/utils/providers/provider-display"
import { renderHook } from "@testing-library/react"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { useHostedAiProviderOptions } from "@/components/llm-providers/use-hosted-ai-provider-options"
import {
  DEPRECATED_STATUS_FIELDS,
  LUNA_PROVIDER_ID,
  testHostedAiModels,
} from "@/utils/hosted-ai/__tests__/test-models"
import { findHostedAiModel, sanitizeHostedAiModels } from "@/utils/hosted-ai/models"
import { createBuiltInAiSelectorItem } from "@/utils/providers/provider-registry"

const { hostedAiState } = vi.hoisted(() => {
  const state: { value: HostedAiStatusResult } = {
    value: { status: undefined, isSignedIn: true, isPending: true, isError: false },
  }
  return { hostedAiState: state }
})

vi.mock("@/components/llm-providers/use-hosted-ai-status", () => ({
  useHostedAiStatus: () => hostedAiState.value,
}))

const MODELS = sanitizeHostedAiModels(testHostedAiModels())

/** The menu option for a model in the test catalog. */
function modelOption(modelId: string): ProviderSelectorOption {
  const model = findHostedAiModel(MODELS, modelId)
  if (!model) throw new Error(`Model "${modelId}" is not in the test catalog`)
  return createBuiltInAiSelectorItem(model)
}

function tier(overrides: Partial<HostedAiTierStatus> = {}): HostedAiTierStatus {
  return {
    accessAllowed: true,
    available: true,
    unavailableReason: null,
    upgradeTo: null,
    modelRevision: "r1",
    ...overrides,
  }
}

/**
 * The tier pair the server sends for a feature this plan does not fund.
 *
 * `unavailableReason` carries it, not the absence of a pool: `createTierStatus`
 * maps an unfunded plan-gated tier to `pro_required` or `ultra_required` ("an
 * upgrade wall, not an outage"). An unfunded feature whose tiers still report
 * `unavailableReason: null` is not a state the server can produce.
 */
function unfundedTiers(): { normal: HostedAiTierStatus; advance: HostedAiTierStatus } {
  return {
    normal: tier({
      available: false,
      unavailableReason: "pro_required",
      upgradeTo: "pro",
    }),
    advance: tier({
      accessAllowed: false,
      available: false,
      unavailableReason: "ultra_required",
      upgradeTo: "ultra",
    }),
  }
}

/** Every hosted feature at fully-available tiers; override per case. */
function allFeatures(
  overrides: Partial<HostedAiStatus["featureStatus"]> = {},
): HostedAiStatus["featureStatus"] {
  return {
    pageTranslation: { normal: tier(), advance: tier() },
    customAction: { normal: tier(), advance: tier() },
    noteSuggestion: { normal: tier(), advance: tier() },
    selectionTranslation: { normal: tier(), advance: tier() },
    videoSubtitles: { normal: tier(), advance: tier() },
    inputTranslation: { normal: tier(), advance: tier() },
    languageDetection: { normal: tier(), advance: tier() },
    ...overrides,
  }
}

function dailyCredit(features: HostedAiFeature[], usedPercent = 0) {
  return {
    periodKind: "daily" as const,
    usedPercent,
    resetAt: null,
    features,
  }
}

function customActionDailyCredit(usedPercent = 0) {
  return dailyCredit(["customAction"], usedPercent)
}

/** A normal-tier model, then an advance-tier one. */
const PROVIDERS: ProviderSelectorOption[] = [modelOption("gpt-6-luna"), modelOption("gpt-6.2-sol")]

function getDisabled(providers: ProviderSelectorOption[]): Array<boolean | undefined> {
  return providers.map((provider) => ("disabled" in provider ? provider.disabled : undefined))
}

describe("useHostedAiProviderOptions", () => {
  beforeEach(() => {
    hostedAiState.value = { status: undefined, isSignedIn: true, isPending: true, isError: false }
  })

  it("grays out tiers the account has no access to, keeping funded ones selectable", () => {
    hostedAiState.value = {
      isSignedIn: true,
      isPending: false,
      isError: false,
      status: {
        ...DEPRECATED_STATUS_FIELDS,
        creditPools: [customActionDailyCredit()],
        models: testHostedAiModels(),
        featureStatus: allFeatures({
          customAction: {
            normal: tier(),
            advance: tier({
              accessAllowed: false,
              available: false,
              unavailableReason: "ultra_required",
            }),
          },
        }),
      },
    }

    const { result } = renderHook(() => useHostedAiProviderOptions("customAction", PROVIDERS))

    expect(getDisabled(result.current)).toEqual([false, true])
  })

  it("lets a guest pick what signing in unlocks, keeping plan-gated tiers grayed", () => {
    // As the server answers a guest: sign-in on both tiers, and the plan the
    // tier needs once signed in. The run asks a guest to log in; only a model
    // that would still need a plan stays locked, as it is for a free account.
    hostedAiState.value = {
      isSignedIn: false,
      isPending: false,
      isError: false,
      status: {
        ...DEPRECATED_STATUS_FIELDS,
        creditPools: [customActionDailyCredit()],
        models: testHostedAiModels(),
        featureStatus: allFeatures({
          pageTranslation: {
            normal: tier({
              accessAllowed: false,
              available: false,
              unavailableReason: "authentication_required",
            }),
            advance: tier({
              accessAllowed: false,
              available: false,
              unavailableReason: "authentication_required",
              upgradeTo: "ultra",
            }),
          },
        }),
      },
    }

    const { result } = renderHook(() => useHostedAiProviderOptions("pageTranslation", PROVIDERS))

    expect(getDisabled(result.current)).toEqual([false, true])
    expect(result.current.map((p) => ("upgradeTo" in p ? p.upgradeTo : "absent"))).toEqual([
      undefined,
      "ultra",
    ])
  })

  it("badges each option with the plan the server says this account lacks", () => {
    hostedAiState.value = {
      isSignedIn: true,
      isPending: false,
      isError: false,
      status: {
        ...DEPRECATED_STATUS_FIELDS,
        creditPools: [customActionDailyCredit()],
        models: testHostedAiModels(),
        featureStatus: allFeatures({
          customAction: {
            normal: tier({ upgradeTo: "pro" }),
            advance: tier({ upgradeTo: "ultra" }),
          },
        }),
      },
    }

    const { result } = renderHook(() => useHostedAiProviderOptions("customAction", PROVIDERS))

    const badges = result.current.map((p) => ("upgradeTo" in p ? p.upgradeTo : undefined))
    expect(badges).toEqual(["pro", "ultra"])
  })

  it("names no plan to buy for an option the account can already run", () => {
    // An Ultra account: the tier is Ultra-only as a product fact, but this
    // account lacks nothing, so the server reports no plan to buy. The menu
    // row still marks the advanced model with a plain Ultra badge; that comes
    // from its tier (`getProviderPlanBadge`), not from `upgradeTo`.
    hostedAiState.value = {
      isSignedIn: true,
      isPending: false,
      isError: false,
      status: {
        ...DEPRECATED_STATUS_FIELDS,
        creditPools: [customActionDailyCredit()],
        models: testHostedAiModels(),
        featureStatus: allFeatures(),
      },
    }

    const { result } = renderHook(() => useHostedAiProviderOptions("customAction", PROVIDERS))

    expect(result.current.map((p) => ("upgradeTo" in p ? p.upgradeTo : "absent"))).toEqual([
      undefined,
      undefined,
    ])
    expect(getDisabled(result.current)).toEqual([false, false])
  })

  it("grays out a feature no pool funds for this plan, even with access", () => {
    hostedAiState.value = {
      isSignedIn: true,
      isPending: false,
      isError: false,
      status: {
        // A free plan funds customAction only — pageTranslation has no pool.
        ...DEPRECATED_STATUS_FIELDS,
        creditPools: [customActionDailyCredit()],
        models: testHostedAiModels(),
        featureStatus: allFeatures({ pageTranslation: unfundedTiers() }),
      },
    }

    const { result } = renderHook(() => useHostedAiProviderOptions("pageTranslation", PROVIDERS))

    expect(getDisabled(result.current)).toEqual([true, true])
  })

  it("gates selection translation options on the tier's access verdict", () => {
    hostedAiState.value = {
      isSignedIn: true,
      isPending: false,
      isError: false,
      status: {
        ...DEPRECATED_STATUS_FIELDS,
        creditPools: [dailyCredit(["selectionTranslation"])],
        models: testHostedAiModels(),
        featureStatus: allFeatures({
          selectionTranslation: {
            normal: tier(),
            advance: tier({
              accessAllowed: false,
              available: false,
              unavailableReason: "ultra_required",
            }),
          },
        }),
      },
    }

    const { result } = renderHook(() =>
      useHostedAiProviderOptions("selectionTranslation", PROVIDERS),
    )

    expect(getDisabled(result.current)).toEqual([false, true])
  })

  it("grays out selection translation when no pool funds it for this plan", () => {
    hostedAiState.value = {
      isSignedIn: true,
      isPending: false,
      isError: false,
      status: {
        ...DEPRECATED_STATUS_FIELDS,
        creditPools: [customActionDailyCredit()],
        models: testHostedAiModels(),
        featureStatus: allFeatures({ selectionTranslation: unfundedTiers() }),
      },
    }

    const { result } = renderHook(() =>
      useHostedAiProviderOptions("selectionTranslation", PROVIDERS),
    )

    expect(getDisabled(result.current)).toEqual([true, true])
  })

  it("gates note suggestion options on access and surfaces the plan to buy", () => {
    hostedAiState.value = {
      isSignedIn: true,
      isPending: false,
      isError: false,
      status: {
        ...DEPRECATED_STATUS_FIELDS,
        creditPools: [dailyCredit(["noteSuggestion"])],
        models: testHostedAiModels(),
        featureStatus: allFeatures({
          noteSuggestion: {
            normal: tier(),
            advance: tier({
              accessAllowed: false,
              available: false,
              unavailableReason: "ultra_required",
              upgradeTo: "ultra",
            }),
          },
        }),
      },
    }

    const { result } = renderHook(() => useHostedAiProviderOptions("noteSuggestion", PROVIDERS))

    expect(getDisabled(result.current)).toEqual([false, true])
    const badges = result.current.map((p) => ("upgradeTo" in p ? p.upgradeTo : undefined))
    expect(badges).toEqual([undefined, "ultra"])
  })

  it("grays out note suggestion when no pool funds it for this plan", () => {
    hostedAiState.value = {
      isSignedIn: true,
      isPending: false,
      isError: false,
      status: {
        ...DEPRECATED_STATUS_FIELDS,
        creditPools: [customActionDailyCredit()],
        models: testHostedAiModels(),
        featureStatus: allFeatures({ noteSuggestion: unfundedTiers() }),
      },
    }

    const { result } = renderHook(() => useHostedAiProviderOptions("noteSuggestion", PROVIDERS))

    expect(getDisabled(result.current)).toEqual([true, true])
  })

  it("keeps transient outages selectable: exhausted quota or an open circuit never grays", () => {
    hostedAiState.value = {
      isSignedIn: true,
      isPending: false,
      isError: false,
      status: {
        ...DEPRECATED_STATUS_FIELDS,
        creditPools: [customActionDailyCredit(100)],
        models: testHostedAiModels(),
        featureStatus: allFeatures({
          customAction: {
            normal: tier({ available: false, unavailableReason: "quota_exhausted" }),
            advance: tier({ available: false, unavailableReason: "service_unavailable" }),
          },
        }),
      },
    }

    const { result } = renderHook(() => useHostedAiProviderOptions("customAction", PROVIDERS))

    expect(getDisabled(result.current)).toEqual([false, false])
  })

  it("fails open while the status is unknown, instead of latching everything disabled", () => {
    hostedAiState.value = { status: undefined, isSignedIn: true, isPending: false, isError: true }

    const { result } = renderHook(() => useHostedAiProviderOptions("customAction", PROVIDERS))

    expect(getDisabled(result.current)).toEqual([false, false])
  })

  it("gates every capability, including the ones that only just gained a route", () => {
    // videoSubtitles used to be the "no hosted feature" case and was returned
    // untouched. It now has a route, so it must be gated like the rest — the
    // point of the CAPABILITY_HOSTED_FEATURES map is that adding a capability
    // without a feature is a compile error rather than a silently ungated
    // dropdown.
    for (const capability of ["videoSubtitles", "inputTranslation", "languageDetection"] as const) {
      const { result } = renderHook(() => useHostedAiProviderOptions(capability, PROVIDERS))

      expect(result.current).not.toBe(PROVIDERS)
      expect(result.current[0]).toMatchObject({
        id: LUNA_PROVIDER_ID,
        disabled: expect.any(Boolean),
      })
    }
  })

  it("judges every model by its own tier", () => {
    hostedAiState.value = {
      isSignedIn: true,
      isPending: false,
      isError: false,
      status: {
        ...DEPRECATED_STATUS_FIELDS,
        creditPools: [customActionDailyCredit()],
        models: testHostedAiModels(),
        featureStatus: allFeatures({
          customAction: {
            normal: tier({ upgradeTo: null }),
            advance: tier({
              accessAllowed: false,
              available: false,
              unavailableReason: "ultra_required",
              upgradeTo: "ultra",
            }),
          },
        }),
      },
    }
    const options = MODELS!.map(createBuiltInAiSelectorItem)

    const { result } = renderHook(() => useHostedAiProviderOptions("customAction", options))

    expect(result.current.map((p) => [p.name, "upgradeTo" in p ? p.upgradeTo : null])).toEqual([
      ["Claude Haiku 5.5", undefined],
      ["GPT-6 Luna", undefined],
      ["DeepSeek V4.1 Flash", undefined],
      ["GPT-6.2 Sol", "ultra"],
      ["Claude Sonnet 5.5", "ultra"],
    ])
    expect(getDisabled(result.current)).toEqual([false, false, false, true, true])
  })

  it("leaves a model no list names to the server, since it has no tier to judge", () => {
    hostedAiState.value = {
      isSignedIn: true,
      isPending: false,
      isError: false,
      status: {
        ...DEPRECATED_STATUS_FIELDS,
        creditPools: [],
        models: testHostedAiModels(),
        featureStatus: allFeatures({ customAction: unfundedTiers() }),
      },
    }
    const unlisted: ProviderSelectorOption = {
      kind: "system",
      id: "read-frog-ai:gpt-5-mini",
      name: "gpt-5-mini",
      logo: () => "logo.png",
      model: "gpt-5-mini",
      available: false,
    }

    const { result } = renderHook(() => useHostedAiProviderOptions("customAction", [unlisted]))

    expect(result.current[0]).toBe(unlisted)
  })

  it("passes local provider configs through unchanged", () => {
    const localProvider = { id: "local-1", name: "Local" } as unknown as ProviderSelectorOption
    hostedAiState.value = { status: undefined, isSignedIn: true, isPending: false, isError: true }

    const { result } = renderHook(() => useHostedAiProviderOptions("customAction", [localProvider]))

    expect(result.current[0]).toBe(localProvider)
  })
})
