import type { HostedAiModelStatus } from "@/utils/hosted-ai/types"
import {
  getBuiltInAiModelId,
  getBuiltInAiProviderId,
  isBuiltInAiProviderId,
  sanitizeHostedAiModels,
} from "@read-frog/providers"
import { describe, expect, it } from "vitest"
import { DEFAULT_CONFIG } from "@/utils/constants/config"
import {
  HAIKU_PROVIDER_ID,
  LUNA_PROVIDER_ID,
  testHostedAiModels,
} from "@/utils/hosted-ai/__tests__/test-models"
import {
  doesProviderSupportsCapability,
  getBuiltInAiSelectorItems,
  getProviderIdsForCapability,
  getSelectableProvidersForCapability,
  resolveProviderRefForCapability,
} from "../provider-registry"

const MODELS = sanitizeHostedAiModels(testHostedAiModels())!

describe("Built-in AI provider ids", () => {
  it("names one provider per model", () => {
    expect(getBuiltInAiProviderId("gpt-6.2-sol")).toBe("read-frog-ai:gpt-6.2-sol")
    expect(getBuiltInAiModelId("read-frog-ai:gpt-6.2-sol")).toBe("gpt-6.2-sol")
    expect(isBuiltInAiProviderId(LUNA_PROVIDER_ID)).toBe(true)
  })

  it("rejects the old tier ids and malformed model ids", () => {
    expect(isBuiltInAiProviderId("read-frog-free-ai")).toBe(false)
    expect(isBuiltInAiProviderId("read-frog-advance-ai")).toBe(false)
    expect(isBuiltInAiProviderId("read-frog-ai:")).toBe(false)
    expect(isBuiltInAiProviderId("read-frog-ai: gpt-6-luna")).toBe(false)
    expect(isBuiltInAiProviderId(`read-frog-ai:${"x".repeat(65)}`)).toBe(false)
    expect(getBuiltInAiModelId("openai-default")).toBeNull()
  })

  it("reads no model from a missing id, which stored configs can hold", () => {
    expect(getBuiltInAiModelId(null)).toBeNull()
    expect(isBuiltInAiProviderId(undefined)).toBe(false)
    expect(
      resolveProviderRefForCapability(
        "videoSubtitles",
        DEFAULT_CONFIG.providersConfig,
        null as unknown as string,
      ),
    ).toBeNull()
  })
})

describe("getBuiltInAiSelectorItems", () => {
  it("offers every model in the server's order", () => {
    const items = getBuiltInAiSelectorItems(MODELS)

    expect(items.map((item) => [item.name, item.tier, item.available])).toEqual([
      ["Claude Haiku 5.5", "normal", true],
      ["GPT-6 Luna", "normal", true],
      ["DeepSeek V4.1 Flash", "normal", true],
      ["GPT-6.2 Sol", "advance", true],
      ["Claude Sonnet 5.5", "advance", true],
    ])
  })

  it("keeps a selected model the list dropped, marked unavailable", () => {
    const items = getBuiltInAiSelectorItems(MODELS, [
      "read-frog-ai:gpt-5-mini",
      "openai-default",
      LUNA_PROVIDER_ID,
    ])

    expect(items).toHaveLength(6)
    expect(items.at(-1)).toMatchObject({
      id: "read-frog-ai:gpt-5-mini",
      name: "gpt-5-mini",
      available: false,
    })
  })

  it("offers the default model and the selected ones, availability unknown, with no list", () => {
    const items = getBuiltInAiSelectorItems(null, ["read-frog-ai:gpt-6.2-sol"])

    expect(items.map((item) => [item.id, item.available])).toEqual([
      [HAIKU_PROVIDER_ID, undefined],
      ["read-frog-ai:gpt-6.2-sol", undefined],
    ])
  })
})

describe("a model listed beside the one that took its place", () => {
  const SONNET_5_5 = "read-frog-ai:claude-sonnet-5-5"
  const sonnet = MODELS.find((model) => model.id === "claude-sonnet-5-5")!
  // As the server lists them while extensions from before v161 are still in use.
  const BOTH = [
    ...MODELS.filter((model) => model !== sonnet),
    { ...sonnet, id: "claude-sonnet-5-6", name: "Claude Sonnet 5.6" },
    { ...sonnet, name: "Claude Sonnet 5.5 → 5.6" },
  ]
  const sonnets = (...args: Parameters<typeof getBuiltInAiSelectorItems>) =>
    getBuiltInAiSelectorItems(...args).flatMap((item) =>
      item.name.includes("Sonnet") ? [[item.name, item.available]] : [],
    )

  it("is not offered", () => {
    expect(sonnets(BOTH, [HAIKU_PROVIDER_ID])).toEqual([["Claude Sonnet 5.6", true]])
  })

  it("keeps its name and availability while it is selected", () => {
    expect(sonnets(BOTH, [SONNET_5_5])).toEqual([
      ["Claude Sonnet 5.6", true],
      ["Claude Sonnet 5.5 → 5.6", true],
    ])
  })

  it("is offered while the list does not have the new one", () => {
    expect(sonnets(MODELS)).toEqual([["Claude Sonnet 5.5", true]])
  })
})

describe("Built-in AI credit rates", () => {
  function getRates(models: unknown) {
    return getBuiltInAiSelectorItems(sanitizeHostedAiModels(models)).map((item) => [
      item.model,
      item.creditRate,
    ])
  }

  it("carries each model's rate, naming the model it is compared with from the list", () => {
    expect(getRates(testHostedAiModels())).toEqual([
      ["claude-haiku-5-5", { multiple: 1, baselineName: "Claude Haiku 5.5" }],
      ["gpt-6-luna", { multiple: 1, baselineName: "Claude Haiku 5.5" }],
      ["deepseek-v4.1-flash", { multiple: 3, baselineName: "Claude Haiku 5.5" }],
      ["gpt-6.2-sol", { multiple: 20, baselineName: "Claude Haiku 5.5" }],
      ["claude-sonnet-5-5", { multiple: 20, baselineName: "Claude Haiku 5.5" }],
    ])
  })

  it("gives no rate where the list has none, as a list from before rates", () => {
    const models = testHostedAiModels().map((model) => {
      const before: Partial<HostedAiModelStatus> = { ...model }
      delete before.creditRate
      return before
    })

    for (const [, creditRate] of getRates(models)) {
      expect(creditRate).toBeUndefined()
    }
  })

  it("gives no rate when the model it is compared with is not in the list", () => {
    const models = testHostedAiModels({
      "gpt-6.2-sol": { creditRate: { multiple: 20, baseline: "gpt-5-mini" } },
    })

    expect(getRates(models)).toContainEqual(["gpt-6.2-sol", undefined])
    expect(getRates(models)).toContainEqual([
      "claude-sonnet-5-5",
      { multiple: 20, baselineName: "Claude Haiku 5.5" },
    ])
  })

  it("gives no rate to every model once the baseline model leaves the list", () => {
    const models = testHostedAiModels().filter((model) => model.id !== "claude-haiku-5-5")

    for (const [, creditRate] of getRates(models)) {
      expect(creditRate).toBeUndefined()
    }
  })

  it("gives no rate to a selected model the list does not name", () => {
    const items = getBuiltInAiSelectorItems(MODELS, ["read-frog-ai:gpt-5-mini"])

    expect(items.find((item) => item.model === "gpt-5-mini")?.creditRate).toBeUndefined()
  })
})

describe("capabilities and resolution", () => {
  const providersConfig = DEFAULT_CONFIG.providersConfig

  it("accepts any well-formed model id, listed or not, so a choice outlasts the model list", () => {
    expect(
      doesProviderSupportsCapability("pageTranslation", providersConfig, "read-frog-ai:gpt-5-mini"),
    ).toBe(true)
    expect(
      doesProviderSupportsCapability("customAction", providersConfig, "read-frog-free-ai"),
    ).toBe(false)
  })

  it("lists the models after the user's providers", () => {
    const ids = getProviderIdsForCapability("customAction", [], { builtInAiModels: MODELS })

    expect(ids).toEqual(MODELS.map((model) => getBuiltInAiProviderId(model.id)))
  })

  it("resolves a model with its display name when the list is at hand, by id otherwise", () => {
    expect(
      resolveProviderRefForCapability(
        "selectionTranslation",
        providersConfig,
        "read-frog-ai:gpt-6.2-sol",
        MODELS,
      ),
    ).toEqual({
      kind: "system",
      id: "read-frog-ai:gpt-6.2-sol",
      name: "GPT-6.2 Sol",
      model: "gpt-6.2-sol",
    })
    expect(
      resolveProviderRefForCapability("selectionTranslation", providersConfig, LUNA_PROVIDER_ID),
    ).toMatchObject({ name: "gpt-6-luna", model: "gpt-6-luna" })
  })

  it("puts the models in every menu that can run Built-in AI", () => {
    const options = getSelectableProvidersForCapability("pageTranslation", providersConfig, MODELS)

    expect(options.filter((option) => "kind" in option)).toHaveLength(5)
  })
})
