import type { Config } from "@/types/config/config"
import type { SubtitlesAiSegmentation } from "@/types/config/subtitles"
import type { SubtitlesFragment } from "@/utils/subtitles/types"
import { afterEach, describe, expect, it, vi } from "vitest"
import { storage } from "#imports"
import { CONFIG_STORAGE_KEY, DEFAULT_CONFIG } from "@/utils/constants/config"
import { askAiForSentences } from "@/utils/subtitles/processor/ai-segmentation"
import { SourceSubtitlesCache } from "../source-subtitles-cache"

vi.mock("@/utils/subtitles/processor/ai-segmentation", () => ({
  askAiForSentences: vi.fn<typeof askAiForSentences>(),
}))

// One sentence of 24 words: two short lines, or a whole one.
const LONG_SENTENCE: SubtitlesFragment[] = [
  {
    text: "As much as we use LRO data to study areas we can't see from Earth,",
    start: 0,
    end: 5000,
  },
  { text: "we also probe familiar ground on the near side.", start: 5000, end: 9000 },
]

async function setAiSegmentation(aiSegmentation: SubtitlesAiSegmentation) {
  await storage.setItem<Config>(`local:${CONFIG_STORAGE_KEY}`, {
    ...DEFAULT_CONFIG,
    videoSubtitles: { ...DEFAULT_CONFIG.videoSubtitles, aiSegmentation },
  })
}

function setUp({ fragments = LONG_SENTENCE, preSegmented = false } = {}) {
  const fetch = vi.fn<() => Promise<SubtitlesFragment[]>>(async () => fragments)
  const fetcher = {
    fetch,
    cleanup: () => {},
    shouldUseSameTrack: async () => true,
    getSourceLanguage: () => "en",
    hasAvailableSubtitles: async () => true,
    isPreSegmented: () => preSegmented,
  }
  const cache = new SourceSubtitlesCache({
    config: { getVideoId: () => "video" } as any,
    getFetcher: () => fetcher,
  })
  const onLinesChange = vi.fn<NonNullable<typeof cache.onLinesChange>>()
  cache.onLinesChange = onLinesChange
  return { cache, onLinesChange, fetch }
}

describe("SourceSubtitlesCache", () => {
  afterEach(async () => {
    vi.clearAllMocks()
    await storage.removeItem(`local:${CONFIG_STORAGE_KEY}`)
  })

  it("cuts the track the way the reader chose, and anew as they change it", async () => {
    await setAiSegmentation("whole")
    const { cache, onLinesChange } = setUp()
    await cache.getOrLoadSourceSubtitles()
    expect(cache.lines).toHaveLength(1)

    await setAiSegmentation("short")
    await vi.waitFor(() => expect(onLinesChange).toHaveBeenCalledExactlyOnceWith({ isAsked: true }))
    expect(cache.lines).toHaveLength(2)

    cache.clearSourceCache()
    await setAiSegmentation("whole")
    expect(onLinesChange).toHaveBeenCalledOnce()
  })

  it("gives the summary the same lines whichever cut is on", async () => {
    await setAiSegmentation("whole")
    const { cache } = setUp()
    await cache.getOrLoadSourceSubtitles()
    const before = cache.linesByRules

    await setAiSegmentation("short")
    await vi.waitFor(() => expect(cache.lines).toHaveLength(2))

    expect(cache.linesByRules).toEqual(before)
  })

  it("shows nothing of an answer that comes once its track is gone", async () => {
    const words = "no marks at all in this one and it goes on".split(" ")
    const { cache, onLinesChange } = setUp({
      fragments: words.map((text, i) => ({ text, start: i * 500, end: i * 500 + 500 })),
    })
    const answer = Promise.withResolvers<Awaited<ReturnType<typeof askAiForSentences>>>()
    vi.mocked(askAiForSentences).mockReturnValue(answer.promise)
    await cache.getOrLoadSourceSubtitles()
    const { cutter } = cache
    cutter!.askAbout(0, 1000)

    cache.clearSourceCache()
    answer.resolve(
      vi.mocked(askAiForSentences).mock.lastCall![0].map((text) => ({
        text,
        endsSentence: text.startsWith("one"),
        isPause: false,
      })),
    )

    await vi.waitFor(() => expect(cutter!.lines).toHaveLength(2))
    expect(onLinesChange).not.toHaveBeenCalled()
  })

  it("keeps the cut the AI is being asked for when the same captions load twice at once", async () => {
    const words = "no marks at all in this one and it goes on".split(" ")
    const { cache, onLinesChange, fetch } = setUp()
    const fragments = () => words.map((text, i) => ({ text, start: i * 500, end: i * 500 + 500 }))
    const second = Promise.withResolvers<SubtitlesFragment[]>()
    fetch.mockResolvedValueOnce(fragments()).mockReturnValueOnce(second.promise)
    vi.mocked(askAiForSentences).mockImplementation(async (texts) =>
      texts.map((text) => ({ text, endsSentence: text.startsWith("one"), isPause: false })),
    )

    // The video, and the transcript next to it.
    const loads = [cache.getOrLoadSourceSubtitles(), cache.getOrLoadSourceSubtitles()]
    await loads[0]
    cache.cutter!.askAbout(0, 1000)
    second.resolve(fragments())
    await loads[1]

    await vi.waitFor(() => expect(cache.lines).toHaveLength(2))
    expect(onLinesChange).toHaveBeenCalledExactlyOnceWith({ isAsked: false })
    expect(askAiForSentences).toHaveBeenCalledOnce()
  })

  it("leaves a track that comes cut as it is", async () => {
    const { cache } = setUp({ preSegmented: true })
    await cache.getOrLoadSourceSubtitles()

    expect(cache.cutter).toBeNull()
    expect(cache.lines).toEqual(LONG_SENTENCE)
  })
})
