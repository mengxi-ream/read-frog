import type { Config } from "@/types/config/config"
import type { SubtitlesFetcher } from "@/utils/subtitles/fetchers/types"
import type { SubtitlesFragment } from "@/utils/subtitles/types"
import { DEFAULT_PROVIDER_CONFIG } from "@read-frog/providers"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { DEFAULT_CONFIG } from "@/utils/constants/config"
import { AiSubtitlesFetcher } from "@/utils/subtitles/fetchers/ai"
import { sourceTrackAtom, subtitlesStore } from "../atoms"
import { TranslatedSubtitlesDownloader } from "../translated-subtitles-downloader"
import { UniversalVideoAdapter } from "../universal-adapter"

const mocks = vi.hoisted(() => ({
  aiSegmentation: true,
  downloadSubtitlesAsSrt: vi.fn<(...args: any[]) => any>(),
  requestAiSubtitles: vi.fn<(...args: any[]) => any>(),
  sendMessage: vi.fn<(...args: any[]) => any>(),
  targetCode: "zh-Hans" as Config["language"]["targetCode"],
  translateSubtitles: vi.fn<(...args: any[]) => any>(),
}))

vi.mock("@/utils/message", () => ({ sendMessage: mocks.sendMessage }))
vi.mock("@/utils/subtitles/ai/request-ai-subtitles", () => ({
  requestAiSubtitles: mocks.requestAiSubtitles,
}))
vi.mock("@/utils/config/storage", () => ({
  getLocalConfig: async () => ({
    ...DEFAULT_CONFIG,
    language: { ...DEFAULT_CONFIG.language, targetCode: mocks.targetCode },
    videoSubtitles: { ...DEFAULT_CONFIG.videoSubtitles, aiSegmentation: mocks.aiSegmentation },
  }),
}))
vi.mock("@/utils/subtitles/processor/translator", () => ({
  buildSubtitlesSummaryContextHash: () => undefined,
  fetchSubtitlesSummary: async () => null,
  getSubtitlesPassLimits: () => ({ maxItemsPerBatch: 5, maxCharactersPerBatch: Infinity }),
  resolveSubtitlesProvider: async () => ({ status: "ok", ref: PROVIDER_REF }),
  resolveSubtitlesProviderRef: async () => PROVIDER_REF,
  shouldUseMachinePlaceholder: () => false,
  translateSubtitles: mocks.translateSubtitles,
}))
vi.mock("@/utils/subtitles/srt", () => ({ downloadSubtitlesAsSrt: mocks.downloadSubtitlesAsSrt }))

const PROVIDER_REF = { kind: "local" as const, config: DEFAULT_PROVIDER_CONFIG.openai }

// Cut by the AI subtitles server, which fills a cue to its width: Featurebase #4505.
const SERVER_CUES = [
  { text: "We already have farms for each skill,", start: 106_000, end: 108_720 },
  {
    text: "although the special feature of the wilderness farm can technically be replicated",
    start: 108_720,
    end: 112_560,
  },
  { text: "later on in the game.", start: 112_560, end: 113_760 },
]
const RECUT_CUES = [
  SERVER_CUES[0]!,
  {
    text: "although the special feature of the wilderness farm can technically be replicated later on in the game.",
    start: 108_720,
    end: 113_760,
  },
]

function modelAnswers(cues: SubtitlesFragment[]) {
  mocks.sendMessage.mockResolvedValue(
    `WEBVTT\n\n${cues.map((cue) => `${cue.start} --> ${cue.end}\n${cue.text}`).join("\n\n")}`,
  )
}

async function createFetcher() {
  const fetcher = new AiSubtitlesFetcher(async () => ({
    videoId: "video",
    url: "https://youtube.com/watch?v=video",
    durationSec: 600,
  }))
  await fetcher.fetch()
  return fetcher
}

const PLATFORM_CONFIG = {
  platform: "youtube" as const,
  selectors: {
    video: "video",
    playerContainer: ".player",
    controlsBar: ".controls",
    nativeSubtitles: ".native",
  },
  events: {},
  getVideoId: () => "video",
}

/** Subtitles started in the player as the reader starts them, at the cue in question. */
function createPlayer(fetcher: SubtitlesFetcher) {
  const adapter = new UniversalVideoAdapter({
    config: PLATFORM_CONFIG,
    fetchers: { native: () => fetcher },
  })
  const video = Object.assign(new EventTarget(), { currentTime: 106 })
  ;(adapter as any).player.subtitlesScheduler = {
    getState: () => "idle",
    getVideoElement: () => video,
    isActive: () => true,
    reconcileTranslatedCuesAfterRecut: () => {},
    reset: () => {},
    setState: () => {},
    supplementSubtitles: () => {},
  }
  const { session, starter } = adapter as any

  return {
    /** The cues on the player, and what they are translated under. */
    async play() {
      mocks.translateSubtitles.mockClear()
      await expect(starter.startTranslation()).resolves.toBe(true)
      await vi.waitFor(() => {
        expect(session.segmentationPipeline?.isRunning ?? false).toBe(false)
        video.dispatchEvent(new Event("timeupdate"))
        expect(mocks.translateSubtitles).toHaveBeenCalled()
      })
      return {
        cues: subtitlesStore.get(sourceTrackAtom),
        videoContext: mocks.translateSubtitles.mock.calls[0]![1],
      }
    },
    stop: () => session.clearRuntimeSession(),
  }
}

async function playedCues() {
  const player = createPlayer(await createFetcher())
  const played = await player.play()
  player.stop()
  mocks.translateSubtitles.mockClear()
  return played
}

/** The cues as they go to be translated, and what they are translated under. */
async function exportedCues() {
  const fetcher = await createFetcher()
  await new TranslatedSubtitlesDownloader(() => fetcher, PLATFORM_CONFIG).download()
  expect(mocks.downloadSubtitlesAsSrt).toHaveBeenCalledOnce()
  const [cues, videoContext] = mocks.translateSubtitles.mock.calls[0]!
  return { cues, videoContext }
}

describe("AI subtitles with AI segmentation", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.stubGlobal(
      "document",
      Object.assign(new EventTarget(), { title: "Test video", querySelector: () => null }),
    )
    mocks.aiSegmentation = true
    mocks.targetCode = "zh-Hans"
    // The server names no language for a transcript, which arrives as "".
    mocks.requestAiSubtitles.mockResolvedValue({ segments: SERVER_CUES, detectedLanguage: "" })
    mocks.translateSubtitles.mockImplementation(async (cues: SubtitlesFragment[]) =>
      cues.map((cue) => ({ ...cue, translation: `zh:${cue.text}` })),
    )
  })

  it("makes one sentence of one the server cut in two, in playback and in the export", async () => {
    modelAnswers(RECUT_CUES)

    for (const { cues, videoContext } of [await playedCues(), await exportedCues()]) {
      expect(cues).toEqual(RECUT_CUES)
      expect(videoContext.aiSegmentation).toBe(true)
    }
  })

  it("joins and limits Chinese lines without being told the language", async () => {
    mocks.targetCode = "en"
    const head = "很多人在学习外语的时候总是觉得自己的听力跟不上，所以每天都要坚持"
    const tail = "花一点时间去听真正的对话，哪怕一开始只能听懂三成也没有关系。"
    mocks.requestAiSubtitles.mockResolvedValue({
      segments: [
        { text: head, start: 106_000, end: 112_000 },
        { text: tail, start: 112_000, end: 118_000 },
      ],
      detectedLanguage: "",
    })
    modelAnswers([{ text: head + tail, start: 106_000, end: 118_000 }])

    const { cues } = await playedCues()

    expect(cues.map((cue) => cue.text)).toEqual([
      "很多人在学习外语的时候总是觉得自己的听力跟不上，",
      "所以每天都要坚持花一点时间去听真正的对话，哪怕一开始只能听懂三成也没有关系。",
    ])
  })

  it("keeps the server's cues in both when the model fails", async () => {
    mocks.sendMessage.mockRejectedValue(new Error("model down"))

    expect((await playedCues()).cues).toEqual(SERVER_CUES)
    expect((await exportedCues()).cues).toEqual(SERVER_CUES)
  })

  it("keeps the server's cues without asking a model when the switch is off", async () => {
    mocks.aiSegmentation = false

    for (const { cues, videoContext } of [await playedCues(), await exportedCues()]) {
      expect(cues).toEqual(SERVER_CUES)
      expect(videoContext.aiSegmentation).toBe(false)
    }
    expect(mocks.sendMessage).not.toHaveBeenCalled()
  })

  it("follows the switch the next time subtitles are started", async () => {
    modelAnswers(RECUT_CUES)
    const player = createPlayer(await createFetcher())

    mocks.aiSegmentation = false
    expect((await player.play()).cues).toEqual(SERVER_CUES)
    mocks.aiSegmentation = true
    expect((await player.play()).cues).toEqual(RECUT_CUES)
    mocks.aiSegmentation = false
    expect((await player.play()).cues).toEqual(SERVER_CUES)

    player.stop()
  })
})
