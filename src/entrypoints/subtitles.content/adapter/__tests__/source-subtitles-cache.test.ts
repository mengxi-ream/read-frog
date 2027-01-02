import type { Config } from "@/types/config/config"
import type { SubtitlesAiSegmentation } from "@/types/config/subtitles"
import type { SubtitlesFragment } from "@/utils/subtitles/types"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { storage } from "#imports"
import { CONFIG_STORAGE_KEY, DEFAULT_CONFIG } from "@/utils/constants/config"
import { askAiForSentences } from "@/utils/subtitles/processor/ai-segmentation"
import { downloadSubtitlesAsSrt } from "@/utils/subtitles/srt"
import { sourceTrackAtom, subtitlesStore } from "../../atoms"
import { AdapterLifecycle } from "../adapter-context"
import { SourceSubtitlesCache } from "../source-subtitles-cache"
import { SubtitlesSession } from "../subtitles-session"

vi.mock("@/utils/subtitles/processor/ai-segmentation", () => ({
  askAiForSentences: vi.fn<typeof askAiForSentences>(),
}))

vi.mock("@/utils/content/document-title", () => ({ getSourceDocumentTitle: () => "Title" }))
vi.mock("@/utils/subtitles/srt", () => ({
  downloadSubtitlesAsSrt: vi.fn<typeof downloadSubtitlesAsSrt>(async () => {}),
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
/** Two sentences without marks, which the AI tells apart (see `beforeEach`). */
const wordsWithoutMarks = (): SubtitlesFragment[] =>
  "no marks at all in this one and it goes on"
    .split(" ")
    .map((text, i) => ({ text, start: i * 500, end: i * 500 + 500 }))

async function setAiSegmentation(aiSegmentation: SubtitlesAiSegmentation) {
  await storage.setItem<Config>(`local:${CONFIG_STORAGE_KEY}`, {
    ...DEFAULT_CONFIG,
    videoSubtitles: { ...DEFAULT_CONFIG.videoSubtitles, aiSegmentation },
  })
}

function setUp({ fragments = LONG_SENTENCE, preSegmented = false } = {}) {
  const fetch = vi.fn<() => Promise<SubtitlesFragment[]>>(async () => fragments)
  const shouldUseSameTrack = vi.fn<(held?: SubtitlesFragment[]) => Promise<boolean>>(
    async () => true,
  )
  const fetcher = {
    fetch,
    cleanup: () => {},
    shouldUseSameTrack,
    getSourceLanguage: () => "en",
    hasAvailableSubtitles: async () => true,
    isPreSegmented: () => preSegmented,
  }
  const context = {
    config: { getVideoId: () => "video" } as any,
    lifecycle: new AdapterLifecycle(),
    getFetcher: () => fetcher,
    getScheduler: () => null,
  }
  const cache = new SourceSubtitlesCache(context)
  const session = new SubtitlesSession({ ...context, sourceCache: cache })
  return { cache, session, fetch, shouldUseSameTrack }
}

const shownTexts = () => subtitlesStore.get(sourceTrackAtom).map((line) => line.text)

beforeEach(() => {
  vi.mocked(askAiForSentences).mockImplementation(async (texts) =>
    texts.map((text) => ({ text, endsSentence: text.startsWith("one"), isPause: false })),
  )
})

afterEach(async () => {
  vi.clearAllMocks()
  subtitlesStore.set(sourceTrackAtom, [])
  await storage.removeItem(`local:${CONFIG_STORAGE_KEY}`)
})

describe("SourceSubtitlesCache", () => {
  it("cuts a track the way the reader chose, also where they changed it since it loaded", async () => {
    await setAiSegmentation("whole")
    const { cache, fetch } = setUp()
    expect((await cache.getOrLoadTrack()).lines).toHaveLength(1)

    await setAiSegmentation("short")
    expect((await cache.getOrLoadTrack()).lines).toHaveLength(2)
    expect(fetch).toHaveBeenCalledOnce()
  })

  it("gives the summary the same lines whichever cut is on", async () => {
    const { cache } = setUp()
    await setAiSegmentation("whole")
    const before = (await cache.getOrLoadTrack()).linesByRules

    await setAiSegmentation("short")
    expect((await cache.getOrLoadTrack()).linesByRules).toEqual(before)
  })

  it("keeps the cut the AI is being asked for when the same captions load twice at once", async () => {
    const { cache, fetch } = setUp()
    const second = Promise.withResolvers<SubtitlesFragment[]>()
    fetch.mockResolvedValueOnce(wordsWithoutMarks()).mockReturnValueOnce(second.promise)

    // The video, and the transcript next to it.
    const loads = [cache.getOrLoadTrack(), cache.getOrLoadTrack()]
    const track = (await loads[0])!
    track.cutter!.askAbout(0, 1000)
    second.resolve(wordsWithoutMarks())

    expect(await loads[1]).toBe(track)
    await vi.waitFor(() => expect(track.lines).toHaveLength(2))
    expect(askAiForSentences).toHaveBeenCalledOnce()
  })

  it("asks the site about the lines it holds, and loads again where they are of another track", async () => {
    const { cache, fetch, shouldUseSameTrack } = setUp()
    await cache.getOrLoadTrack()
    const french = [{ text: "Bonjour à tous.", start: 0, end: 2000 }]
    fetch.mockResolvedValue(french)
    shouldUseSameTrack.mockResolvedValue(false)

    expect((await cache.getOrLoadTrack()).subtitles).toBe(french)
    expect(shouldUseSameTrack).toHaveBeenCalledExactlyOnceWith(LONG_SENTENCE)
  })

  it("saves a file cut one way from start to end, however much the AI has answered", async () => {
    const { cache } = setUp({ fragments: wordsWithoutMarks() })
    const { cutter } = await cache.getOrLoadTrack()
    await cache.downloadSourceSubtitles()
    const before = vi.mocked(downloadSubtitlesAsSrt).mock.lastCall![0].subtitles

    cutter!.askAbout(0, 1000)
    await vi.waitFor(() => expect(cutter!.lines).toHaveLength(2))
    await cache.downloadSourceSubtitles()

    expect(before).toHaveLength(1)
    expect(vi.mocked(downloadSubtitlesAsSrt).mock.lastCall![0].subtitles).toEqual(before)
  })

  it("leaves a track that comes cut as it is", async () => {
    const track = await setUp({ preSegmented: true }).cache.getOrLoadTrack()

    expect(track.cutter).toBeNull()
    expect(track.lines).toEqual(LONG_SENTENCE)
  })
})

describe("the track a session shows", () => {
  it("is cut anew as the reader changes the setting, until it is let go of", async () => {
    await setAiSegmentation("whole")
    const { cache, session } = setUp()
    await cache.getOrLoadTrack()
    session.publishSourceTrack()
    expect(shownTexts()).toHaveLength(1)

    await setAiSegmentation("short")
    await vi.waitFor(() => expect(shownTexts()).toHaveLength(2))

    session.clearRuntimeSession()
    await setAiSegmentation("whole")
    expect(shownTexts()).toEqual([])
  })

  it("stays the one shown when a download loads another", async () => {
    await setAiSegmentation("short")
    const { cache, session, fetch, shouldUseSameTrack } = setUp({ fragments: wordsWithoutMarks() })
    const { cutter } = await cache.getOrLoadTrack()
    session.publishSourceTrack()

    fetch.mockResolvedValue([{ text: "Bonjour à tous.", start: 0, end: 2000 }])
    shouldUseSameTrack.mockResolvedValue(false)
    await cache.getOrLoadTrack()
    cutter!.askAbout(0, 1000)

    await vi.waitFor(() =>
      expect(shownTexts()).toEqual(["no marks at all in this one", "and it goes on"]),
    )
  })

  it("is not shown again by an answer that comes once it is gone", async () => {
    const { cache, session } = setUp({ fragments: wordsWithoutMarks() })
    const { cutter } = await cache.getOrLoadTrack()
    session.publishSourceTrack()
    cutter!.askAbout(0, 1000)

    session.clearRuntimeSession()

    await vi.waitFor(() => expect(cutter!.lines).toHaveLength(2))
    expect(shownTexts()).toEqual([])
  })
})
