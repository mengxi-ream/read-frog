import { beforeEach, describe, expect, it, vi } from "vitest"
import { Sha256Hex } from "@/utils/hash"
import { getProviderCacheIdentity } from "@/utils/providers/provider-ref"

const generateTextForProviderRefMock = vi.fn<(...args: any[]) => any>()
const cacheGetMock = vi.fn<(...args: any[]) => any>()
const cachePutMock = vi.fn<(...args: any[]) => any>()
const cacheDeleteMock = vi.fn<(...args: any[]) => any>()

vi.mock("../background-stream", () => ({
  generateTextForProviderRef: generateTextForProviderRefMock,
}))

vi.mock("@/utils/db/dexie/db", () => ({
  db: {
    aiSegmentationCache: {
      get: cacheGetMock,
      put: cachePutMock,
      delete: cacheDeleteMock,
    },
  },
}))

// The trust-boundary guard is real here, so the fixture must name a provider
// that actually has a model to prompt.
const providerRef = {
  kind: "local" as const,
  config: { id: "openai-default", provider: "openai" } as never,
}
const jsonContent = JSON.stringify([{ s: 1000, e: 2000, t: "hello world" }])

const parseableVtt = "WEBVTT\n\n1000 --> 2000\nHello world."
// A refusal/garbage answer: cleaning prepends WEBVTT but it still has no cues.
const unparseableAnswer = "Sorry, I cannot segment this."

describe("runAiSegmentSubtitles result validation", () => {
  beforeEach(() => {
    vi.resetModules()
    vi.clearAllMocks()
    cacheGetMock.mockResolvedValue(undefined)
  })

  it("caches and returns a fresh result that parses to cues", async () => {
    generateTextForProviderRefMock.mockResolvedValue(`\`\`\`vtt\n${parseableVtt}\n\`\`\``)

    const { runAiSegmentSubtitles } = await import("../ai-segmentation")
    const result = await runAiSegmentSubtitles({ jsonContent, providerRef })

    expect(result).toBe(parseableVtt)
    expect(cachePutMock).toHaveBeenCalledWith(expect.objectContaining({ result: parseableVtt }))
  })

  it("throws without caching when the result yields no cues", async () => {
    generateTextForProviderRefMock.mockResolvedValue(unparseableAnswer)

    const { runAiSegmentSubtitles } = await import("../ai-segmentation")

    await expect(runAiSegmentSubtitles({ jsonContent, providerRef })).rejects.toThrow(/unparseable/)
    expect(cachePutMock).not.toHaveBeenCalled()
  })

  it("returns a parseable cached result without regenerating", async () => {
    cacheGetMock.mockResolvedValue({ result: parseableVtt })

    const { runAiSegmentSubtitles } = await import("../ai-segmentation")
    const result = await runAiSegmentSubtitles({ jsonContent, providerRef })

    expect(result).toBe(parseableVtt)
    expect(generateTextForProviderRefMock).not.toHaveBeenCalled()
    expect(cacheDeleteMock).not.toHaveBeenCalled()
  })

  it("drops an unparseable cached entry and regenerates", async () => {
    // An entry poisoned before results were parse-checked must not be served
    // forever; it is deleted and the chunk regenerated.
    cacheGetMock.mockResolvedValue({ result: `WEBVTT\n\n${unparseableAnswer}` })
    generateTextForProviderRefMock.mockResolvedValue(parseableVtt)

    const { runAiSegmentSubtitles } = await import("../ai-segmentation")
    const result = await runAiSegmentSubtitles({ jsonContent, providerRef })

    expect(cacheDeleteMock).toHaveBeenCalledTimes(1)
    expect(generateTextForProviderRefMock).toHaveBeenCalledTimes(1)
    expect(result).toBe(parseableVtt)
    expect(cachePutMock).toHaveBeenCalledWith(expect.objectContaining({ result: parseableVtt }))
  })

  it("describes the call by the cues it segments", async () => {
    generateTextForProviderRefMock.mockResolvedValue(parseableVtt)
    const twoCues = JSON.stringify([
      { s: 0, e: 1000, t: "hello" },
      { s: 1000, e: 2000, t: "world" },
    ])

    const { runAiSegmentSubtitles } = await import("../ai-segmentation")
    await runAiSegmentSubtitles({ jsonContent: twoCues, providerRef })

    expect(generateTextForProviderRefMock).toHaveBeenCalledWith(
      expect.objectContaining({
        hostedFeature: "videoSubtitlesSegmentation",
        builtInAiDiagnostics: {
          contextChars: 0,
          contentChars: twoCues.length,
          meta: { v: 1, task: "segmentation", cues: 2 },
        },
      }),
    )
  })

  it("asks for longer cues, cached apart, when the fragments are cues to recut", async () => {
    generateTextForProviderRefMock.mockResolvedValue(parseableVtt)
    const { runAiSegmentSubtitles } = await import("../ai-segmentation")

    const words = JSON.stringify([
      { s: 1000, e: 1500, t: "hello" },
      { s: 1500, e: 2000, t: "world" },
    ])

    await runAiSegmentSubtitles({ jsonContent: words, providerRef })
    await runAiSegmentSubtitles({ jsonContent: words, providerRef, recut: true })

    const [captions, recut] = generateTextForProviderRefMock.mock.calls.map(
      ([payload]) => payload.instructions[0],
    )
    expect(captions).toContain("at most 15 words")
    expect(recut).toContain("at most 24 words")
    const [captionsKey, recutKey] = cachePutMock.mock.calls.map(([entry]) => entry.key)
    expect(recutKey).not.toBe(captionsKey)
    // The key captions always had, so that what is already cached is still found.
    expect(captionsKey).toBe(Sha256Hex(Sha256Hex(words), getProviderCacheIdentity(providerRef)))
  })

  it("does not cache a recut in other words, which the page refuses", async () => {
    generateTextForProviderRefMock.mockResolvedValue("WEBVTT\n\n1000 --> 2000\n你好，世界。")
    const { runAiSegmentSubtitles } = await import("../ai-segmentation")

    await expect(runAiSegmentSubtitles({ jsonContent, providerRef, recut: true })).rejects.toThrow(
      /other words/,
    )

    expect(cachePutMock).not.toHaveBeenCalled()
  })

  it("leaves out a cue count it cannot read, and segments all the same", async () => {
    generateTextForProviderRefMock.mockResolvedValue(parseableVtt)

    const { runAiSegmentSubtitles } = await import("../ai-segmentation")
    await expect(
      runAiSegmentSubtitles({ jsonContent: "not a list of cues", providerRef }),
    ).resolves.toBe(parseableVtt)

    const [payload] = generateTextForProviderRefMock.mock.calls[0]!
    expect(payload.builtInAiDiagnostics.meta).toEqual({ v: 1, task: "segmentation" })
  })
})
