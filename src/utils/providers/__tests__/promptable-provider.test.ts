import type { LLMProviderConfig } from "@read-frog/providers"
import { DEFAULT_PROVIDER_CONFIG } from "@read-frog/providers"
import { describe, expect, it } from "vitest"
import { isPromptableProviderConfig, isQwenMtProviderConfig } from "../promptable-provider"
import { canProviderRefGenerateText, canResolvedProviderRefGenerateText } from "../provider-ref"
import { getProviderIdsForCapability } from "../provider-registry"

function withCustomModel(
  provider: "alibaba" | "openai-compatible" | "openrouter",
  customModel: string,
): LLMProviderConfig {
  const base = DEFAULT_PROVIDER_CONFIG[provider]
  return {
    ...base,
    model: { ...base.model, isCustomModel: true, customModel },
  } as LLMProviderConfig
}

describe("isQwenMtProviderConfig", () => {
  it.each(["qwen-mt-plus", "qwen-mt-flash", "qwen-mt-lite", "qwen-mt-turbo", " Qwen-MT-Plus "])(
    "recognizes %s on Alibaba Cloud and on a custom provider",
    (model) => {
      expect(isQwenMtProviderConfig(withCustomModel("alibaba", model))).toBe(true)
      expect(isQwenMtProviderConfig(withCustomModel("openai-compatible", model))).toBe(true)
    },
  )

  it("leaves the other Qwen models and other gateways alone", () => {
    expect(isQwenMtProviderConfig(DEFAULT_PROVIDER_CONFIG.alibaba)).toBe(false)
    expect(isQwenMtProviderConfig(withCustomModel("alibaba", "qwen3.8-max"))).toBe(false)
    expect(isQwenMtProviderConfig(withCustomModel("openrouter", "qwen-mt-plus"))).toBe(false)
    expect(isQwenMtProviderConfig(DEFAULT_PROVIDER_CONFIG["google-translate"])).toBe(false)
  })
})

describe("a Qwen-MT provider", () => {
  const qwenMt = { ...withCustomModel("alibaba", "qwen-mt-flash"), id: "qwen-mt" }
  const qwen = { ...DEFAULT_PROVIDER_CONFIG.alibaba, id: "qwen" }

  it("cannot be prompted, so no summary or segmentation is asked of it", () => {
    expect(isPromptableProviderConfig(qwen)).toBe(true)
    expect(isPromptableProviderConfig(qwenMt)).toBe(false)
    expect(canProviderRefGenerateText({ kind: "local", config: qwenMt })).toBe(false)
    expect(
      canResolvedProviderRefGenerateText({
        kind: "local",
        config: qwenMt,
        id: qwenMt.id,
        name: qwenMt.name,
      }),
    ).toBe(false)
  })

  it.each([
    "pageTranslation",
    "selectionTranslation",
    "inputTranslation",
    "videoSubtitles",
  ] as const)("is offered for %s", (capability) => {
    expect(getProviderIdsForCapability(capability, [qwenMt, qwen])).toEqual(
      expect.arrayContaining(["qwen-mt", "qwen"]),
    )
  })

  it.each(["chat", "customAction", "noteSuggestion", "languageDetection"] as const)(
    "is not offered for %s, which needs a prompt",
    (capability) => {
      const ids = getProviderIdsForCapability(capability, [qwenMt, qwen])
      expect(ids).toContain("qwen")
      expect(ids).not.toContain("qwen-mt")
    },
  )
})
