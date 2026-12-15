import type { Config } from "@/types/config/config"
import { isLLMProviderConfig } from "@read-frog/providers"
import { describe, expect, it } from "vitest"
import { DEFAULT_CONFIG } from "@/utils/constants/config"
import {
  chatImageAllowance,
  chatReadsImages,
  imageFamilyOf,
  imagesFit,
  isKnownToReadImages,
  ownModelReadsImages,
} from "../image-input"
import { CHAT_STEP_IMAGE_BYTES } from "../images"

const OWN = "openai-default"

/** Chat on the user's own OpenAI provider, set to `modelId`. */
function onOwnModel(modelId: string, imageInput: Record<string, boolean> = {}): Config {
  const config = structuredClone(DEFAULT_CONFIG)
  config.chat = { ...config.chat, providerId: OWN, imageInput }
  const provider = config.providersConfig.find(({ id }) => id === OWN)
  if (!provider || !isLLMProviderConfig(provider)) throw new Error("No OpenAI provider")
  provider.model = { ...provider.model, isCustomModel: true, customModel: modelId }
  return config
}

describe("isKnownToReadImages", () => {
  const reads = [
    "claude-haiku-5-5",
    "claude-3-5-sonnet-latest",
    "anthropic/claude-sonnet-4.5",
    "gpt-4o-mini",
    "gpt-4.1",
    "gpt-6-luna",
    "openai/gpt-5",
    "gemini-3.8-flash",
    "grok-4",
    "deepseek-v4.1-flash",
    "meta-llama/llama-4-maverick",
    "pixtral-large-latest",
    "qwen2.5-vl-72b-instruct",
    "amazon.nova-pro-v1:0",
  ]
  const readsNone = [
    "gpt-oss-120b",
    "gpt-3.5-turbo",
    "deepseek-chat",
    "deepseek-reasoner",
    "grok-code-fast-1",
    "claude-2.1",
    "llama-3.3-70b-versatile",
    "my-own-model",
  ]

  for (const modelId of reads) {
    it(`takes ${modelId} to read images`, () => {
      expect(isKnownToReadImages(modelId)).toBe(true)
    })
  }
  for (const modelId of readsNone) {
    it(`takes ${modelId} to read none`, () => {
      expect(isKnownToReadImages(modelId)).toBe(false)
    })
  }

  it("takes a model of no id to read none", () => {
    expect(isKnownToReadImages(undefined)).toBe(false)
  })
})

describe("ownModelReadsImages", () => {
  it("is what the user set for the provider, either way, over what the model is known for", () => {
    expect(ownModelReadsImages(OWN, "my-own-model", { [OWN]: true })).toBe(true)
    expect(ownModelReadsImages(OWN, "gpt-5", { [OWN]: false })).toBe(false)
    expect(ownModelReadsImages(OWN, "gpt-5", { other: false })).toBe(true)
    expect(ownModelReadsImages(OWN, "my-own-model", undefined)).toBe(false)
  })
})

describe("chatReadsImages", () => {
  it("sends Built-in AI no images until its server takes them", () => {
    expect(chatReadsImages(DEFAULT_CONFIG)).toBe(false)
  })

  it("sends the user's own model images as it is known, or as the user set it", () => {
    expect(chatReadsImages(onOwnModel("gpt-5"))).toBe(true)
    expect(chatReadsImages(onOwnModel("my-own-model"))).toBe(false)
    expect(chatReadsImages(onOwnModel("my-own-model", { [OWN]: true }))).toBe(true)
  })

  it("sends none to a provider that is gone", () => {
    expect(chatReadsImages(onOwnModel("gpt-5"), "deleted-provider")).toBe(false)
  })
})

describe("chatImageAllowance", () => {
  it("gives a message the bytes a step may carry of images, and half its tokens", () => {
    expect(chatImageAllowance(onOwnModel("gpt-5"))).toEqual({
      bytes: CHAT_STEP_IMAGE_BYTES,
      tokens: 40_000,
      family: "openai",
    })
  })

  it("gives a model that reads no images none", () => {
    expect(chatImageAllowance(DEFAULT_CONFIG)).toBeNull()
    expect(chatImageAllowance(onOwnModel("my-own-model"))).toBeNull()
  })
})

describe("imagesFit", () => {
  const allowance = { bytes: CHAT_STEP_IMAGE_BYTES, tokens: 40_000, family: "claude" as const }
  const screenshot = { width: 1568, height: 882, bytes: 100_000 }

  it("holds a message to the tokens its images come to", () => {
    // 1,792 tokens each.
    expect(
      imagesFit(
        Array.from({ length: 22 }, () => screenshot),
        allowance,
      ),
    ).toBe(true)
    expect(
      imagesFit(
        Array.from({ length: 23 }, () => screenshot),
        allowance,
      ),
    ).toBe(false)
  })

  it("takes one screenshot a message for GPT-4o mini, which counts it at some 37,000 tokens", () => {
    const mini = chatImageAllowance(onOwnModel("gpt-4o-mini"))!
    expect(mini.family).toBe("gpt-4o-mini")
    expect(imagesFit([screenshot], mini)).toBe(true)
    expect(imagesFit([screenshot, screenshot], mini)).toBe(false)
  })

  it("holds a message to the bytes its images come to, as base64", () => {
    const bytes = Math.floor((CHAT_STEP_IMAGE_BYTES * 3) / 4)
    expect(imagesFit([{ width: 100, height: 100, bytes }], allowance)).toBe(true)
    expect(imagesFit([{ width: 100, height: 100, bytes: bytes + 3 }], allowance)).toBe(false)
  })
})

describe("imageFamilyOf", () => {
  it("counts a model of no known family as Claude counts", () => {
    expect(imageFamilyOf("gpt-6-luna")).toBe("openai")
    expect(imageFamilyOf("gemini-3.8-flash")).toBe("gemini")
    expect(imageFamilyOf("deepseek-v4.1-flash")).toBe("deepseek")
    expect(imageFamilyOf("claude-haiku-5-5")).toBe("claude")
    expect(imageFamilyOf("pixtral-large-latest")).toBe("claude")
    expect(imageFamilyOf(undefined)).toBe("claude")
  })

  it("tells OpenAI's minis, which count an image their own way, from other GPT models", () => {
    expect(imageFamilyOf("gpt-4o-mini")).toBe("gpt-4o-mini")
    expect(imageFamilyOf("openai/gpt-4o-mini-2024-07-18")).toBe("gpt-4o-mini")
    expect(imageFamilyOf("gpt-4.1-mini")).toBe("gpt-4.1-mini")
    expect(imageFamilyOf("gpt-4o")).toBe("openai")
    expect(imageFamilyOf("gpt-5.4-mini")).toBe("openai")
  })
})
