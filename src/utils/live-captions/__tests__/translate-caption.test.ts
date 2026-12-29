import type { TranslateCaptionOptions } from "../caption-pipeline"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { DEFAULT_CONFIG } from "@/utils/constants/config"
import { SubtitlesProviderNeedsReselectError } from "@/utils/subtitles/processor/translator"
import { translateCaption } from "../translate-caption"

const mocks = vi.hoisted(() => ({
  getLocalConfig: vi.fn<(...args: any[]) => any>(),
  sendMessage: vi.fn<(...args: any[]) => any>(),
  streamBackgroundText: vi.fn<(...args: any[]) => any>(),
}))

vi.mock("@/utils/config/storage", () => ({ getLocalConfig: mocks.getLocalConfig }))
vi.mock("@/utils/message", () => ({ sendMessage: mocks.sendMessage }))
vi.mock("@/utils/content-script/background-stream-client", () => ({
  streamBackgroundText: mocks.streamBackgroundText,
}))

function useProvider(providerId: string) {
  mocks.getLocalConfig.mockResolvedValue({
    ...DEFAULT_CONFIG,
    videoSubtitles: { ...DEFAULT_CONFIG.videoSubtitles, providerId },
  })
}

function createOptions(overrides?: Partial<TranslateCaptionOptions>): TranslateCaptionOptions {
  return {
    context: { previousSentences: [] },
    signal: new AbortController().signal,
    ...overrides,
  }
}

const source = { pageTitle: "News", language: "ja" } as const
const getEnqueued = () =>
  mocks.sendMessage.mock.calls.find(([type]) => type === "enqueueSubtitlesTranslateRequest")?.[1]

beforeEach(() => {
  vi.clearAllMocks()
  mocks.sendMessage.mockResolvedValue("机器译文")
})

describe("with an AI", () => {
  beforeEach(() => {
    useProvider("openai-default")
    mocks.streamBackgroundText.mockResolvedValue({ output: " 你好 " })
  })

  it("streams, with the earlier sentences in the instructions and the text in the prompt", async () => {
    mocks.streamBackgroundText.mockImplementation(async (_payload, { onChunk }) => {
      onChunk({ output: "你" })
      return { output: "你好 " }
    })
    const onPartial = vi.fn<(translation: string) => void>()
    const { signal } = new AbortController()
    const options = createOptions({
      context: { previousSentences: ["佐藤さんが話した。"] },
      signal,
      onPartial,
    })

    await expect(translateCaption("こんにちは", source, options)).resolves.toBe("你好")

    expect(onPartial).toHaveBeenCalledExactlyOnceWith("你")
    const [payload, streamOptions] = mocks.streamBackgroundText.mock.calls[0]!
    expect(payload.providerId).toBe("openai-default")
    expect(payload.instructions).toContain("佐藤さんが話した。")
    expect(payload.prompt).toContain("こんにちは")
    expect(payload.prompt).not.toContain("佐藤さんが話した。")
    expect(streamOptions.signal).toBe(signal)
    expect(getEnqueued()).toBeUndefined()
  })

  it("passes a failure on", async () => {
    mocks.streamBackgroundText.mockRejectedValue(new Error("down"))
    await expect(translateCaption("こんにちは", source, createOptions())).rejects.toThrow("down")
  })
})

describe("with a machine translator", () => {
  it.each([
    ["ja", "ja"],
    ["zh", "zh-Hans"],
    ["en", "en"],
  ] as const)("says that %s is spoken, whatever the settings say", async (language, tag) => {
    useProvider("microsoft-translate-default")
    const text = "hello"
    const result = await translateCaption(text, { ...source, language }, createOptions())
    expect(result).toBe("机器译文")
    expect(getEnqueued()).toMatchObject({ text, langConfig: { sourceCode: tag } })
    expect(mocks.streamBackgroundText).not.toHaveBeenCalled()
  })
})

it("rejects when the provider has been deleted", async () => {
  useProvider("deleted")
  await expect(translateCaption("hello", source, createOptions())).rejects.toThrow(
    SubtitlesProviderNeedsReselectError,
  )
})
