import type { Config } from "@/types/config/config"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { DEFAULT_CONFIG } from "@/utils/constants/config"
import { askAiForSentences, canAskAiForSentences, getAiSegmentationUse } from "../ai-segmentation"

const mocks = vi.hoisted(() => ({
  sendMessage: vi.fn<(...args: any[]) => any>(),
  getLocalConfig: vi.fn<(...args: any[]) => any>(),
}))

vi.mock("@/utils/message", () => ({ sendMessage: mocks.sendMessage }))
vi.mock("@/utils/config/storage", () => ({ getLocalConfig: mocks.getLocalConfig }))

const AI = DEFAULT_CONFIG.providersConfig.find(({ provider }) => provider === "openai")!.id

function configWith(videoSubtitles: Partial<Config["videoSubtitles"]>): Config {
  return {
    ...DEFAULT_CONFIG,
    videoSubtitles: { ...DEFAULT_CONFIG.videoSubtitles, ...videoSubtitles },
  }
}

describe("AI segmentation", () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it.each([
    { providerId: AI, aiSegmentation: "short", use: "short", asks: true },
    { providerId: AI, aiSegmentation: "whole", use: "whole", asks: true },
    { providerId: AI, aiSegmentation: "off", use: "off", asks: false },
    {
      providerId: "microsoft-translate-default",
      aiSegmentation: "whole",
      use: "no_ai",
      asks: false,
    },
    { providerId: "microsoft-translate-default", aiSegmentation: "off", use: "no_ai", asks: false },
  ] as const)("is $use with $providerId, set to $aiSegmentation", ({ use, asks, ...settings }) => {
    const config = configWith(settings)

    expect(getAiSegmentationUse(config)).toBe(use)
    expect(canAskAiForSentences(config)).toBe(asks)
  })

  it("asks nothing where there is no AI to ask", async () => {
    mocks.getLocalConfig.mockResolvedValue(
      configWith({ providerId: "microsoft-translate-default" }),
    )

    await expect(askAiForSentences(["hello"])).rejects.toThrow(/no AI/)

    expect(mocks.sendMessage).not.toHaveBeenCalled()
  })
})
