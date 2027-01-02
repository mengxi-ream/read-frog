import { beforeEach, describe, expect, it, vi } from "vitest"

const generateTextForProviderRefMock = vi.fn<(...args: any[]) => any>()
const cacheGetMock = vi.fn<(...args: any[]) => any>()
const cachePutMock = vi.fn<(...args: any[]) => any>()

vi.mock("../background-stream", () => ({
  generateTextForProviderRef: generateTextForProviderRefMock,
}))

vi.mock("@/utils/db/dexie/db", () => ({
  db: { aiSegmentationCache: { get: cacheGetMock, put: cachePutMock } },
}))

// The trust-boundary guard is real here, so the fixture must name a provider
// that actually has a model to prompt.
const providerRef = {
  kind: "local" as const,
  config: { id: "openai-default", provider: "openai" } as never,
}
const words = ["so ", "we ", "asked ", "and ", "they ", "said ", "no"]
const answer = "So we asked.\nAnd they / said no."
const cuts = [
  { text: "So ", endsSentence: false, isPause: false },
  { text: "we ", endsSentence: false, isPause: false },
  { text: "asked. ", endsSentence: true, isPause: false },
  { text: "And ", endsSentence: false, isPause: false },
  { text: "they ", endsSentence: false, isPause: true },
  { text: "said ", endsSentence: false, isPause: false },
  { text: "no.", endsSentence: true, isPause: false },
]
const refusal = "Sorry, I cannot do this."

describe("runAiSegmentSubtitles", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    cacheGetMock.mockResolvedValue(undefined)
  })

  it("reads the cuts out of the answer, and keeps the answer", async () => {
    generateTextForProviderRefMock.mockResolvedValue(`<think>Hm.</think>\n${answer}`)
    const { runAiSegmentSubtitles } = await import("../ai-segmentation")

    await expect(runAiSegmentSubtitles({ words, providerRef })).resolves.toEqual(cuts)

    expect(cachePutMock).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ result: answer }),
    )
    expect(generateTextForProviderRefMock).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        hostedFeature: "videoSubtitlesSegmentation",
        prompt: expect.stringContaining("so we asked and they said no"),
        builtInAiDiagnostics: expect.objectContaining({
          meta: { v: 1, task: "segmentation", cues: 7 },
        }),
      }),
    )
  })

  it("asks once more when the answer is not the captions, and gives up after that", async () => {
    generateTextForProviderRefMock.mockResolvedValueOnce(refusal).mockResolvedValueOnce(answer)
    const { runAiSegmentSubtitles } = await import("../ai-segmentation")

    await expect(runAiSegmentSubtitles({ words, providerRef })).resolves.toEqual(cuts)

    cachePutMock.mockClear()
    generateTextForProviderRefMock.mockClear().mockResolvedValue(refusal)
    await expect(runAiSegmentSubtitles({ words, providerRef })).rejects.toThrow(/in sentences/)
    expect(generateTextForProviderRefMock).toHaveBeenCalledTimes(2)
    expect(cachePutMock).not.toHaveBeenCalled()
  })

  it("does not ask again about what it has an answer for", async () => {
    cacheGetMock.mockResolvedValue({ result: answer })
    const { runAiSegmentSubtitles } = await import("../ai-segmentation")

    await expect(runAiSegmentSubtitles({ words, providerRef })).resolves.toEqual(cuts)

    expect(generateTextForProviderRefMock).not.toHaveBeenCalled()
  })

  it("refuses a provider that only translates, before it looks anywhere", async () => {
    const { runAiSegmentSubtitles } = await import("../ai-segmentation")

    await expect(
      runAiSegmentSubtitles({
        words,
        providerRef: {
          kind: "local",
          config: { id: "microsoft-translate-default", provider: "microsoft-translate" },
        } as never,
      }),
    ).rejects.toThrow(/cannot generate text/)

    expect(cacheGetMock).not.toHaveBeenCalled()
  })
})
