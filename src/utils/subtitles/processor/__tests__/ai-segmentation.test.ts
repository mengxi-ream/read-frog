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
    { providerId: AI, aiSegmentation: true, use: "on" },
    { providerId: AI, aiSegmentation: false, use: "off" },
    { providerId: "microsoft-translate-default", aiSegmentation: true, use: "no_ai" },
    { providerId: "microsoft-translate-default", aiSegmentation: false, use: "no_ai" },
  ])("is $use with $providerId and the switch $aiSegmentation", ({ use, ...settings }) => {
    const config = configWith(settings)

    expect(getAiSegmentationUse(config)).toBe(use)
    expect(canAskAiForSentences(config)).toBe(use === "on")
  })

  it("asks nothing where there is no AI to ask", async () => {
    mocks.getLocalConfig.mockResolvedValue(
      configWith({ providerId: "microsoft-translate-default" }),
    )

    await expect(askAiForSentences(["hello"])).rejects.toThrow(/no AI/)

    expect(mocks.sendMessage).not.toHaveBeenCalled()
  })
})
