import type { PlatformConfig } from "../platforms"
import type { Config } from "@/types/config/config"
import type { SubtitlesFragment } from "@/utils/subtitles/types"
import { DEFAULT_PROVIDER_CONFIG } from "@read-frog/providers"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { DEFAULT_CONFIG } from "@/utils/constants/config"
import { readSegmentationAnswer } from "@/utils/subtitles/processor/segmentation-answer"
import {
  subtitlesStore,
  TranslatedDownloadPhase,
  translatedSubtitlesDownloadStatusAtom,
} from "../atoms"
import { TranslatedSubtitlesDownloader } from "../translated-subtitles-downloader"

const mocks = vi.hoisted(() => ({
  downloadSubtitlesAsSrt: vi.fn<(...args: any[]) => any>(),
  fetchSubtitlesSummary: vi.fn<(...args: any[]) => any>(),
  getLocalConfig: vi.fn<(...args: any[]) => any>(),
  resolveSubtitlesProviderRef: vi.fn<(...args: any[]) => any>(),
  sendMessage: vi.fn<(...args: any[]) => any>(),
  toastAdd: vi.fn<(...args: any[]) => any>(),
  translateSubtitles: vi.fn<(...args: any[]) => any>(),
}))

vi.mock("@/components/ui/base-ui/toast", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/components/ui/base-ui/toast")>()),
  toastManager: { add: mocks.toastAdd },
}))
vi.mock("@/utils/config/storage", () => ({ getLocalConfig: mocks.getLocalConfig }))
vi.mock("@/utils/message", () => ({ sendMessage: mocks.sendMessage }))
vi.mock("@/utils/subtitles/processor/translator", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/utils/subtitles/processor/translator")>()),
  buildSubtitlesSummaryContextHash: () => "summary-hash",
  resolveSubtitlesProviderRef: mocks.resolveSubtitlesProviderRef,
  fetchSubtitlesSummary: mocks.fetchSubtitlesSummary,
  translateSubtitles: mocks.translateSubtitles,
}))
vi.mock("@/utils/subtitles/srt", () => ({ downloadSubtitlesAsSrt: mocks.downloadSubtitlesAsSrt }))

function createConfig({
  aiSegmentation = "off",
  targetCode = "zh-Hans",
}: {
  aiSegmentation?: Config["videoSubtitles"]["aiSegmentation"]
  targetCode?: Config["language"]["targetCode"]
} = {}): Config {
  const provider = DEFAULT_PROVIDER_CONFIG.openai
  return {
    ...DEFAULT_CONFIG,
    language: { ...DEFAULT_CONFIG.language, sourceCode: "en", targetCode },
    providersConfig: [provider],
    videoSubtitles: { ...DEFAULT_CONFIG.videoSubtitles, providerId: provider.id, aiSegmentation },
  }
}

function createDownloader(
  fragments: SubtitlesFragment[],
  preSegmented = true,
  trackLanguage = "en",
  platformConfig: Partial<PlatformConfig> = {},
) {
  const fetcher = {
    fetch: vi.fn<(...args: any[]) => any>().mockResolvedValue(fragments),
    cleanup: vi.fn<(...args: any[]) => any>(),
    shouldUseSameTrack: vi.fn<(...args: any[]) => any>().mockResolvedValue(false),
    getSourceLanguage: () => trackLanguage,
    hasAvailableSubtitles: vi.fn<(...args: any[]) => any>().mockResolvedValue(true),
    isPreSegmented: () => preSegmented,
  }
  return {
    downloader: new TranslatedSubtitlesDownloader(() => fetcher, {
      platform: "youtube",
      selectors: {
        video: "video",
        playerContainer: ".player",
        controlsBar: ".controls",
        nativeSubtitles: ".native",
      },
      events: {},
      getVideoId: () => "video-id",
      ...platformConfig,
    }),
    fetcher,
  }
}

function lines(count: number) {
  return Array.from({ length: count }, (_, index) => ({
    text: `Line ${index + 1}.`,
    start: index * 1000,
    end: (index + 1) * 1000,
  }))
}

function translated(fragments: SubtitlesFragment[]) {
  return fragments.map((fragment) => ({ ...fragment, translation: `zh:${fragment.text}` }))
}

function status() {
  return subtitlesStore.get(translatedSubtitlesDownloadStatusAtom)
}

describe("translatedSubtitlesDownloader", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.useRealTimers()
    vi.stubGlobal("document", { title: "Test video" })
    subtitlesStore.set(translatedSubtitlesDownloadStatusAtom, {
      phase: TranslatedDownloadPhase.Idle,
      progress: null,
    })
    mocks.getLocalConfig.mockResolvedValue(createConfig())
    mocks.resolveSubtitlesProviderRef.mockResolvedValue({
      kind: "local",
      config: DEFAULT_PROVIDER_CONFIG.openai,
    })
    mocks.fetchSubtitlesSummary.mockResolvedValue(null)
    mocks.translateSubtitles.mockImplementation(async (fragments: SubtitlesFragment[]) =>
      translated(fragments),
    )
  })

  it("uses one config snapshot while reporting batch progress and downloading the full SRT", async () => {
    const config = createConfig()
    const fragments = lines(6)
    const { downloader } = createDownloader(fragments)
    const statuses: Array<ReturnType<typeof status>> = []
    mocks.getLocalConfig.mockResolvedValue(config)
    const unsubscribe = subtitlesStore.sub(translatedSubtitlesDownloadStatusAtom, () =>
      statuses.push(status()),
    )

    await downloader.download()
    unsubscribe()

    expect(mocks.getLocalConfig).toHaveBeenCalledTimes(1)
    // The summary reuses the export's narrowed session ref instead of
    // re-resolving one of its own.
    expect(mocks.fetchSubtitlesSummary).toHaveBeenCalledWith(expect.any(Object), config, {
      kind: "local",
      config: DEFAULT_PROVIDER_CONFIG.openai,
    })
    expect(mocks.translateSubtitles).toHaveBeenNthCalledWith(
      1,
      fragments.slice(0, 5),
      expect.any(Object),
      config,
    )
    expect(mocks.translateSubtitles).toHaveBeenNthCalledWith(
      2,
      fragments.slice(5),
      expect.any(Object),
      config,
    )
    expect(statuses).toEqual(
      expect.arrayContaining([
        { phase: TranslatedDownloadPhase.Checking, progress: null },
        { phase: TranslatedDownloadPhase.Preparing, progress: 0 },
        { phase: TranslatedDownloadPhase.Translating, progress: 83 },
        { phase: TranslatedDownloadPhase.Translating, progress: 100 },
        { phase: TranslatedDownloadPhase.Complete, progress: null },
      ]),
    )
    expect(mocks.downloadSubtitlesAsSrt).toHaveBeenCalledWith(
      expect.objectContaining({
        subtitles: translated(fragments).map(({ translation, ...fragment }) => ({
          ...fragment,
          text: translation,
        })),
        videoId: "video-id",
        suffix: "translated",
      }),
    )
  })

  it("translates exported SRT batches with a bounded two-batch window", async () => {
    const fragments = lines(15)
    const resolvers: Array<(value: SubtitlesFragment[]) => void> = []
    let activeBatches = 0
    let maxActiveBatches = 0
    mocks.translateSubtitles.mockImplementation(async () => {
      activeBatches += 1
      maxActiveBatches = Math.max(maxActiveBatches, activeBatches)
      const translatedBatch = await new Promise<SubtitlesFragment[]>((resolve) =>
        resolvers.push(resolve),
      )
      activeBatches -= 1
      return translatedBatch
    })
    const { downloader } = createDownloader(fragments)

    const download = downloader.download()
    await vi.waitFor(() => expect(mocks.translateSubtitles).toHaveBeenCalledTimes(2))

    expect(maxActiveBatches).toBe(2)
    expect(mocks.translateSubtitles).toHaveBeenNthCalledWith(
      1,
      fragments.slice(0, 5),
      expect.any(Object),
      expect.any(Object),
    )
    expect(mocks.translateSubtitles).toHaveBeenNthCalledWith(
      2,
      fragments.slice(5, 10),
      expect.any(Object),
      expect.any(Object),
    )

    resolvers[1]!(translated(fragments.slice(5, 10)))
    await vi.waitFor(() => expect(activeBatches).toBe(1))
    expect(mocks.translateSubtitles).toHaveBeenCalledTimes(2)

    resolvers[0]!(translated(fragments.slice(0, 5)))
    await vi.waitFor(() => expect(mocks.translateSubtitles).toHaveBeenCalledTimes(3))
    expect(mocks.translateSubtitles).toHaveBeenNthCalledWith(
      3,
      fragments.slice(10),
      expect.any(Object),
      expect.any(Object),
    )

    resolvers[2]!(translated(fragments.slice(10)))
    await download

    expect(mocks.downloadSubtitlesAsSrt).toHaveBeenCalledWith(
      expect.objectContaining({
        subtitles: translated(fragments).map(({ translation, ...fragment }) => ({
          ...fragment,
          text: translation,
        })),
      }),
    )
  })

  it("fails closed when one concurrent export batch fails", async () => {
    const fragments = lines(10)
    let finishSlowBatch!: (value: SubtitlesFragment[]) => void
    mocks.translateSubtitles
      .mockRejectedValueOnce(new Error("Batch failed"))
      .mockImplementationOnce(
        async () =>
          await new Promise<SubtitlesFragment[]>((resolve) => {
            finishSlowBatch = resolve
          }),
      )
    const { downloader } = createDownloader(fragments)

    const download = downloader.download()
    await vi.waitFor(() => expect(mocks.translateSubtitles).toHaveBeenCalledTimes(2))
    await download

    expect(mocks.downloadSubtitlesAsSrt).not.toHaveBeenCalled()
    expect(mocks.toastAdd).toHaveBeenCalledWith({ type: "error", title: "Batch failed" })
    expect(status()).toEqual({ phase: TranslatedDownloadPhase.Idle, progress: null })

    finishSlowBatch(translated(fragments.slice(5)))
    await vi.waitFor(() =>
      expect(status()).toEqual({ phase: TranslatedDownloadPhase.Idle, progress: null }),
    )
  })

  it.each([
    ["missing result", (fragments: SubtitlesFragment[]) => translated(fragments.slice(0, -1))],
    [
      "empty translation",
      (fragments: SubtitlesFragment[]) =>
        fragments.map((fragment) => ({ ...fragment, translation: "" })),
    ],
  ])("fails closed for an incomplete batch: %s", async (_, resultFor) => {
    const fragments = lines(5)
    mocks.translateSubtitles.mockResolvedValue(resultFor(fragments))

    await createDownloader(fragments).downloader.download()

    expect(mocks.downloadSubtitlesAsSrt).not.toHaveBeenCalled()
    expect(mocks.toastAdd).toHaveBeenCalledWith({
      type: "error",
      title: "subtitles.errors.translatedExportIncomplete",
    })
    expect(status()).toEqual({ phase: TranslatedDownloadPhase.Idle, progress: null })
  })

  it("rejects export of a track in another region of the target language", async () => {
    // A pt-PT track for a pt-BR reader: one language, as on pages.
    mocks.getLocalConfig.mockResolvedValue(createConfig({ targetCode: "pt-BR" }))

    await createDownloader(lines(1), true, "pt-PT").downloader.download()

    expect(mocks.translateSubtitles).not.toHaveBeenCalled()
    expect(mocks.toastAdd).toHaveBeenCalledWith({
      type: "error",
      title: "subtitles.errors.translatedExportSameLanguage",
    })
  })

  it("rejects same-language export before showing the preparing state", async () => {
    mocks.getLocalConfig.mockResolvedValue(createConfig({ targetCode: "en" }))
    const statuses: Array<ReturnType<typeof status>> = []
    const unsubscribe = subtitlesStore.sub(translatedSubtitlesDownloadStatusAtom, () =>
      statuses.push(status()),
    )

    await createDownloader(lines(1)).downloader.download()
    unsubscribe()

    expect(mocks.translateSubtitles).not.toHaveBeenCalled()
    expect(mocks.toastAdd).toHaveBeenCalledWith({
      type: "error",
      title: "subtitles.errors.translatedExportSameLanguage",
    })
    expect(statuses).toEqual([
      { phase: TranslatedDownloadPhase.Checking, progress: null },
      { phase: TranslatedDownloadPhase.Idle, progress: null },
    ])
  })

  it("prevents concurrent duplicate downloads", async () => {
    let finish!: () => void
    mocks.translateSubtitles.mockImplementation(async (fragments: SubtitlesFragment[]) => {
      await new Promise<void>((resolve) => {
        finish = resolve
      })
      return translated(fragments)
    })
    const { downloader, fetcher } = createDownloader(lines(1))

    const first = downloader.download()
    await vi.waitFor(() => expect(mocks.translateSubtitles).toHaveBeenCalled())
    const second = downloader.download()
    finish()
    await Promise.all([first, second])

    expect(fetcher.fetch).toHaveBeenCalledTimes(1)
    expect(mocks.downloadSubtitlesAsSrt).toHaveBeenCalledTimes(1)
  })

  it("invalidates an in-flight export on dispose and allows a new download", async () => {
    const fragments = lines(10)
    const finishOldTranslations: Array<(value: SubtitlesFragment[]) => void> = []
    mocks.translateSubtitles.mockImplementation(async (batch: SubtitlesFragment[]) => {
      if (finishOldTranslations.length < 2) {
        return await new Promise<SubtitlesFragment[]>((resolve) =>
          finishOldTranslations.push(resolve),
        )
      }
      return translated(batch)
    })
    const { downloader, fetcher } = createDownloader(fragments)

    const oldDownload = downloader.download()
    await vi.waitFor(() => expect(mocks.translateSubtitles).toHaveBeenCalledTimes(2))
    downloader.dispose()
    const newDownload = downloader.download()
    await vi.waitFor(() => expect(mocks.translateSubtitles).toHaveBeenCalledTimes(4))
    await newDownload
    finishOldTranslations[0]!(translated(fragments.slice(0, 5)))
    finishOldTranslations[1]!(translated(fragments.slice(5)))
    await oldDownload

    expect(fetcher.fetch).toHaveBeenCalledTimes(2)
    expect(mocks.downloadSubtitlesAsSrt).toHaveBeenCalledTimes(1)
    expect(mocks.toastAdd).not.toHaveBeenCalled()
    expect(status().phase).toBe(TranslatedDownloadPhase.Complete)
  })

  // Two sentences with no marks, in captions that break in the middle of the first.
  const UNMARKED = [
    {
      text: "the tour of the moon begins on its western border where the near side",
      start: 0,
      end: 4000,
    },
    { text: "meets the far side the enormous feature is a crater", start: 4000, end: 8000 },
  ]
  const downloaded = () => mocks.downloadSubtitlesAsSrt.mock.lastCall?.[0].subtitles

  it("has the AI find the sentences of the whole track before it translates", async () => {
    mocks.getLocalConfig.mockResolvedValue(createConfig({ aiSegmentation: "short" }))
    mocks.sendMessage.mockImplementation(async (_type: string, { words }: { words: string[] }) =>
      readSegmentationAnswer(
        words,
        "The tour of the Moon begins on its western border / where the near side meets the far side.\nThe enormous feature is a crater.",
      ),
    )

    await createDownloader(UNMARKED, false).downloader.download()

    expect(mocks.sendMessage).toHaveBeenCalledExactlyOnceWith(
      "aiSegmentSubtitles",
      expect.any(Object),
    )
    expect(mocks.sendMessage.mock.invocationCallOrder[0]!).toBeLessThan(
      mocks.translateSubtitles.mock.invocationCallOrder[0]!,
    )
    expect(downloaded().map(({ text }: SubtitlesFragment) => text)).toEqual([
      "zh:The tour of the Moon begins on its western border where the near side meets the far side.",
      "zh:The enormous feature is a crater.",
    ])
  })

  it("keeps to our own rules when the AI gives no answer, or is not to be asked", async () => {
    mocks.sendMessage.mockRejectedValue(new Error("Quota used up"))
    mocks.getLocalConfig.mockResolvedValue(createConfig({ aiSegmentation: "short" }))
    await createDownloader(UNMARKED, false).downloader.download()
    const byRules = downloaded()
    expect(mocks.sendMessage).toHaveBeenCalledOnce()
    expect(mocks.toastAdd).not.toHaveBeenCalled()

    mocks.sendMessage.mockClear()
    mocks.getLocalConfig.mockResolvedValue(createConfig())
    await createDownloader(UNMARKED, false).downloader.download()
    expect(mocks.sendMessage).not.toHaveBeenCalled()
    expect(downloaded()).toEqual(byRules)
  })

  it("asks the AI nothing more once the reader has left the video", async () => {
    // Half an hour without marks: fifteen stretches.
    const track = Array.from({ length: 1800 }, (_, i) => ({
      text: "word",
      start: i * 1000,
      end: i * 1000 + 1000,
    }))
    const answer = Promise.withResolvers<never>()
    mocks.sendMessage.mockReturnValue(answer.promise)
    mocks.getLocalConfig.mockResolvedValue(createConfig({ aiSegmentation: "short" }))
    const { downloader } = createDownloader(track, false)
    const download = downloader.download()
    await vi.waitFor(() => expect(mocks.sendMessage).toHaveBeenCalled())
    const asked = mocks.sendMessage.mock.calls.length

    downloader.dispose()
    answer.reject(new Error("Too late"))
    await download

    expect(mocks.sendMessage).toHaveBeenCalledTimes(asked)
    expect(mocks.translateSubtitles).not.toHaveBeenCalled()
    expect(mocks.toastAdd).not.toHaveBeenCalled()
  })

  it("asks a translation service for no sentences and no summary", async () => {
    const google = DEFAULT_PROVIDER_CONFIG["google-translate"]
    const config = createConfig({ aiSegmentation: "short" })
    mocks.getLocalConfig.mockResolvedValue({
      ...config,
      providersConfig: [google],
      videoSubtitles: { ...config.videoSubtitles, providerId: google.id },
    })
    mocks.resolveSubtitlesProviderRef.mockResolvedValue({ kind: "local", config: google })

    await createDownloader(UNMARKED, false).downloader.download()

    expect(mocks.sendMessage).not.toHaveBeenCalled()
    // The summary is a generation too: the downloader hands it a null session
    // ref rather than letting it re-resolve the unpromptable provider.
    expect(mocks.fetchSubtitlesSummary).toHaveBeenCalledWith(
      expect.any(Object),
      expect.any(Object),
      null,
    )
    expect(status().phase).toBe(TranslatedDownloadPhase.Complete)
  })

  it("names the file by the platform's download id when it has one", async () => {
    await createDownloader(lines(1), true, "en", {
      getDownloadVideoId: () => "course/item",
    }).downloader.download()

    expect(mocks.downloadSubtitlesAsSrt).toHaveBeenCalledWith(
      expect.objectContaining({ videoId: "course/item" }),
    )
  })

  it("continues without a summary when summary generation fails", async () => {
    mocks.fetchSubtitlesSummary.mockRejectedValue(new Error("Summary failed"))
    await createDownloader(lines(1)).downloader.download()

    expect(mocks.translateSubtitles).toHaveBeenCalledWith(
      expect.any(Array),
      expect.objectContaining({ summary: null }),
      expect.any(Object),
    )
    expect(mocks.downloadSubtitlesAsSrt).toHaveBeenCalled()
  })

  it.each([
    ["ko", ["여러분", "오늘", "평택"], "여러분 오늘 평택"],
    ["ja", ["今日は", "晴れです。"], "今日は晴れです。"],
  ])(
    "joins the %s transcript for the summary the way the language is written",
    async (language, texts, expected) => {
      const fragments = texts.map((text, index) => ({
        text,
        start: index * 500,
        end: (index + 1) * 500,
      }))
      await createDownloader(fragments, true, language).downloader.download()

      expect(mocks.fetchSubtitlesSummary).toHaveBeenCalledWith(
        expect.objectContaining({ subtitlesTextContent: expected }),
        expect.any(Object),
        expect.any(Object),
      )
    },
  )

  it("clears completion state when disposed", async () => {
    vi.useFakeTimers()
    const { downloader } = createDownloader(lines(1))

    await downloader.download()
    expect(status().phase).toBe(TranslatedDownloadPhase.Complete)
    downloader.dispose()
    await vi.runAllTimersAsync()

    expect(status()).toEqual({ phase: TranslatedDownloadPhase.Idle, progress: null })
  })
})
