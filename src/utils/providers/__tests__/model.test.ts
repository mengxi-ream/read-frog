import { ProviderSetupError } from "@read-frog/providers"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { storage } from "#imports"
import { env } from "@/env"

const getLanguageModelForConfigMock = vi.fn<(...args: any[]) => any>()

vi.mock("@read-frog/providers/ai-sdk", () => ({
  getLanguageModelForConfig: getLanguageModelForConfigMock,
}))

const { getModelById } = await import("../model")

const openRouterConfig = {
  id: "openrouter-default",
  name: "OpenRouter",
  enabled: true,
  provider: "openrouter",
  apiKey: "test-key",
  baseURL: "https://openrouter.ai/api/v1",
  model: {
    model: "x-ai/grok-4-fast:free",
    isCustomModel: false,
    customModel: null,
  },
}

describe("getModelById", () => {
  let getStorageItemMock: ReturnType<typeof vi.fn>

  beforeEach(() => {
    vi.clearAllMocks()
    getLanguageModelForConfigMock.mockReturnValue("model")
    getStorageItemMock = vi.fn<(...args: any[]) => any>()
    ;(storage.getItem as unknown as ReturnType<typeof vi.fn>) = getStorageItemMock
  })

  it("builds the stored provider's model with the extension's website as attribution", async () => {
    getStorageItemMock.mockResolvedValue({ providersConfig: [openRouterConfig] })

    await expect(getModelById("openrouter-default")).resolves.toBe("model")
    expect(getLanguageModelForConfigMock).toHaveBeenCalledWith(openRouterConfig, {
      websiteUrl: env.WXT_WEBSITE_URL,
    })
  })

  it("throws a setup error when no config is stored", async () => {
    getStorageItemMock.mockResolvedValue(null)

    await expect(getModelById("openrouter-default")).rejects.toBeInstanceOf(ProviderSetupError)
  })

  it("throws a setup error when the provider is not stored", async () => {
    getStorageItemMock.mockResolvedValue({ providersConfig: [openRouterConfig] })

    await expect(getModelById("missing")).rejects.toThrow("Provider missing not found")
  })
})
