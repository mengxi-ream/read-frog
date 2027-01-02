import type { SubtitlesFetcherFactories } from "../adapter/subtitles-switch"
import type { Config } from "@/types/config/config"
import type { SubtitlesTrackSource } from "@/utils/subtitles/fetchers/track"
import type { SubtitlesFetcher } from "@/utils/subtitles/fetchers/types"
import type { SubtitlesFragment } from "@/utils/subtitles/types"
import { DEFAULT_PROVIDER_CONFIG } from "@read-frog/providers"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { storage } from "#imports"
import { CONFIG_STORAGE_KEY, DEFAULT_CONFIG } from "@/utils/constants/config"
import { SUBTITLES_SOURCE } from "@/utils/constants/subtitles"
import { TrackSubtitlesFetcher } from "@/utils/subtitles/fetchers/track"
import { displaySubtitleAtom, subtitlesStateAtom, subtitlesStore } from "../atoms"
import { SubtitlesScheduler } from "../subtitles-scheduler"
import { UniversalVideoAdapter } from "../universal-adapter"

const mocks = vi.hoisted(() => ({
  resolveSubtitlesProvider: vi.fn<(...args: any[]) => any>(),
  sendMessage: vi.fn<(...args: any[]) => any>(),
  translateSubtitles: vi.fn<(...args: any[]) => any>(),
}))

vi.mock("@/utils/message", () => ({ sendMessage: mocks.sendMessage }))
vi.mock("@/utils/subtitles/processor/translator", () => ({
  buildSubtitlesSummaryContextHash: () => undefined,
  fetchSubtitlesSummary: async () => null,
  getSubtitlesPassLimits: () => ({ maxItemsPerBatch: 5, maxCharactersPerBatch: Infinity }),
  resolveSubtitlesProvider: mocks.resolveSubtitlesProvider,
  shouldUseMachinePlaceholder: () => false,
  translateSubtitles: mocks.translateSubtitles,
}))

const PROVIDER = {
  status: "ok",
  ref: { kind: "local", config: DEFAULT_PROVIDER_CONFIG.openai },
} as const

/** Two seconds each. */
function toCues(texts: string[]): SubtitlesFragment[] {
  return texts.map((text, index) => ({ text, start: index * 2000, end: (index + 1) * 2000 }))
}

const SIMPLIFIED = toCues([
  "今天我们来看看这款新手机。",
  "它的屏幕比去年的更亮。",
  "电池也可以用上一整天。",
  "不过价格还是有点贵。",
])

type Settings = Partial<
  Pick<Config["language"], "targetCode"> &
    Pick<Config["videoSubtitles"], "skipLanguages" | "aiSegmentation" | "preferTargetLanguageTrack">
>

/** What the reader picks in the options, stored as another tab stores it. */
async function setSettings({ targetCode = "zh-Hant", ...videoSubtitles }: Settings) {
  await storage.setItem<Config>(`local:${CONFIG_STORAGE_KEY}`, {
    ...DEFAULT_CONFIG,
    language: { ...DEFAULT_CONFIG.language, targetCode },
    videoSubtitles: { ...DEFAULT_CONFIG.videoSubtitles, aiSegmentation: false, ...videoSubtitles },
  })
}

/** Captions that show as they come, or cut into sentences first. */
function createFetcher({ captions = SIMPLIFIED, isPreSegmented = true } = {}) {
  return {
    fetch: vi.fn<SubtitlesFetcher["fetch"]>(async () => captions),
    cleanup: () => {},
    shouldUseSameTrack: async () => true,
    getSourceLanguage: () => "zh",
    hasAvailableSubtitles: async () => true,
    isPreSegmented: () => isPreSegmented,
  } satisfies SubtitlesFetcher
}

function createPlayer(native: SubtitlesFetcherFactories["native"]) {
  const adapter = new UniversalVideoAdapter({
    config: {
      platform: "youtube",
      selectors: { video: "video", playerContainer: ".player" },
      events: {},
      getVideoId: () => "video",
    },
    fetchers: { native },
  })
  const video = Object.assign(new EventTarget(), { currentTime: 0, readyState: 4, playbackRate: 1 })
  const { languageSettingsWatch, player, subtitlesSwitch } = adapter as any
  player.subtitlesScheduler = new SubtitlesScheduler({
    videoElement: video as unknown as HTMLVideoElement,
  })
  languageSettingsWatch.start()

  return {
    turnOn: (): Promise<void> => subtitlesSwitch.switchSubtitlesFetcher(SUBTITLES_SOURCE.NATIVE),
    turnOff: () => subtitlesSwitch.handleToggleSubtitles(false),
    /** The caption at a time, once playback is there. */
    playTo(seconds: number) {
      video.currentTime = seconds
      video.dispatchEvent(new Event("timeupdate"))
      const cue = subtitlesStore.get(displaySubtitleAtom)
      return cue && { text: cue.text, translation: cue.translation }
    },
  }
}

const AS_IT_IS = { text: SIMPLIFIED[0]!.text, translation: SIMPLIFIED[0]!.text }
const TRANSLATED = { text: SIMPLIFIED[0]!.text, translation: `→ ${SIMPLIFIED[0]!.text}` }

describe("captions the reader needs no translation of", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.stubGlobal(
      "document",
      Object.assign(new EventTarget(), { title: "Test video", querySelector: () => null }),
    )
    mocks.resolveSubtitlesProvider.mockResolvedValue(PROVIDER)
    mocks.translateSubtitles.mockImplementation(async (cues: SubtitlesFragment[]) =>
      cues.map((cue) => ({ ...cue, translation: `→ ${cue.text}` })),
    )
  })

  it("shows captions in a language on the list as they are, and sends nothing", async () => {
    await setSettings({ skipLanguages: ["zh-Hans"] })
    const player = createPlayer(() => createFetcher())

    await player.turnOn()

    expect(player.playTo(0)).toEqual(AS_IT_IS)
    expect(mocks.translateSubtitles).not.toHaveBeenCalled()
  })

  it("follows the list while the video plays", async () => {
    await setSettings({ skipLanguages: [] })
    const fetcher = createFetcher()
    const player = createPlayer(() => fetcher)
    await player.turnOn()
    await vi.waitFor(() => expect(player.playTo(0)).toEqual(TRANSLATED))

    await setSettings({ skipLanguages: ["zh-Hans"] })
    await vi.waitFor(() => expect(player.playTo(0)).toEqual(AS_IT_IS))

    await setSettings({ skipLanguages: [] })
    await vi.waitFor(() => expect(player.playTo(0)).toEqual(TRANSLATED))
    expect(fetcher.fetch).toHaveBeenCalledOnce()
  })

  it("follows the target language while the video plays", async () => {
    await setSettings({ targetCode: "zh-Hans" })
    const player = createPlayer(() => createFetcher())
    await player.turnOn()
    expect(player.playTo(0)).toEqual(AS_IT_IS)

    await setSettings({ targetCode: "en" })
    await vi.waitFor(() => expect(player.playTo(0)).toEqual(TRANSLATED))
  })

  it("leaves a running translation alone when a change decides nothing new", async () => {
    await setSettings({ skipLanguages: [] })
    const player = createPlayer(() => createFetcher())
    await player.turnOn()
    await vi.waitFor(() => expect(player.playTo(0)).toEqual(TRANSLATED))
    mocks.translateSubtitles.mockClear()

    await setSettings({ targetCode: "ja", skipLanguages: ["fr"] })
    await new Promise((resolve) => setTimeout(resolve, 50))

    expect(player.playTo(0)).toEqual(TRANSLATED)
    expect(mocks.translateSubtitles).not.toHaveBeenCalled()
  })

  it("goes by settings changed while the captions were loading", async () => {
    await setSettings({ skipLanguages: [] })
    const fetcher = createFetcher()
    const player = createPlayer(() => fetcher)
    const track = Promise.withResolvers<SubtitlesFragment[]>()
    fetcher.fetch.mockReturnValueOnce(track.promise)

    const turningOn = player.turnOn()
    await vi.waitFor(() => expect(fetcher.fetch).toHaveBeenCalled())
    await setSettings({ skipLanguages: ["zh-Hans"] })
    track.resolve(SIMPLIFIED)
    await turningOn

    await vi.waitFor(() => expect(player.playTo(0)).toEqual(AS_IT_IS))
  })

  it("goes by settings changed while subtitles were off", async () => {
    await setSettings({ skipLanguages: ["zh-Hans"] })
    const player = createPlayer(() => createFetcher())
    await player.turnOn()
    player.turnOff()

    await setSettings({ skipLanguages: [] })
    await player.turnOn()
    await vi.waitFor(() => expect(player.playTo(0)).toEqual(TRANSLATED))
    player.turnOff()

    await setSettings({ skipLanguages: ["zh-Hans"] })
    await player.turnOn()
    expect(player.playTo(0)).toEqual(AS_IT_IS)
  })

  it("shows the video's own captions in the target language while that is asked for", async () => {
    const english = toCues(["Today we look at this new phone.", "Its screen is brighter."])
    const traditional = toCues(["今天我們來看看這款新手機。", "它的螢幕更亮。"])
    const source: SubtitlesTrackSource = {
      currentKey: () => "video",
      preSegmented: true,
      load: async (_key, wantedTracks) => {
        const own = wantedTracks?.pick(["zh-TW"], { getLabel: (label) => label })
        return own
          ? { language: own, fragments: traditional }
          : { language: "en", fragments: english }
      },
    }
    const ownOnly = { text: traditional[0]!.text, translation: traditional[0]!.text }
    const translated = { text: english[0]!.text, translation: `→ ${english[0]!.text}` }
    await setSettings({ preferTargetLanguageTrack: false })
    const player = createPlayer(
      (getWantedLanguage) => new TrackSubtitlesFetcher(source, getWantedLanguage),
    )
    await player.turnOn()
    await vi.waitFor(() => expect(player.playTo(0)).toEqual(translated))

    await setSettings({ preferTargetLanguageTrack: true })
    await vi.waitFor(() => expect(player.playTo(0)).toEqual(ownOnly))

    await setSettings({ preferTargetLanguageTrack: false })
    await vi.waitFor(() => expect(player.playTo(0)).toEqual(translated))
  })

  describe("with AI segmentation", () => {
    /** As YouTube writes them by itself: no punctuation, and cut in the middle of a sentence. */
    const HALVES = toCues(
      Array.from({ length: 45 }, (_, index) => [
        `我们今天来看看第${index + 1}款新手机的屏幕`,
        "和电池到底有没有变得更好",
      ]).flat(),
    )
    /** The sentence at a time, as the model gives it. */
    const sentenceAt = (seconds: number) => {
      const index = Math.floor(seconds / 4) * 2
      const text = `${HALVES[index]!.text}${HALVES[index + 1]!.text}。`
      return { text, translation: text }
    }
    const requests = () => mocks.sendMessage.mock.calls.length

    beforeEach(async () => {
      mocks.sendMessage.mockImplementation(async (_type, { jsonContent }) => {
        const halves = JSON.parse(jsonContent) as Array<{ s: number; e: number; t: string }>
        const sentences = halves.flatMap((head, index) => {
          const tail = halves[index + 1]
          return index % 2 === 0 && tail ? [`${head.s} --> ${tail.e}\n${head.t}${tail.t}。`] : []
        })
        return `WEBVTT\n\n${sentences.join("\n\n")}`
      })
      await setSettings({ targetCode: "zh-Hans", aiSegmentation: true })
    })

    it("makes whole sentences of them, a little ahead of the video", async () => {
      const player = createPlayer(() => createFetcher({ captions: HALVES, isPreSegmented: false }))
      await player.turnOn()

      await vi.waitFor(() => expect(player.playTo(1)).toEqual(sentenceAt(1)))
      expect(requests()).toBeLessThan(HALVES.at(-1)!.end / 60_000)

      await vi.waitFor(() => expect(player.playTo(121)).toEqual(sentenceAt(121)))
      expect(mocks.translateSubtitles).not.toHaveBeenCalled()
    })

    it("asks for no more while subtitles are off, and goes on once they are back", async () => {
      const player = createPlayer(() => createFetcher({ captions: HALVES, isPreSegmented: false }))
      await player.turnOn()
      await vi.waitFor(() => expect(player.playTo(1)).toEqual(sentenceAt(1)))

      player.turnOff()
      const before = requests()
      player.playTo(121)
      await new Promise((resolve) => setTimeout(resolve, 20))
      expect(requests()).toBe(before)

      await player.turnOn()
      await vi.waitFor(() => expect(player.playTo(121)).toEqual(sentenceAt(121)))
      expect(player.playTo(1)).toEqual(sentenceAt(1))
    })

    it.each([
      ["the model fails", () => mocks.sendMessage.mockRejectedValue(new Error("model down"))],
      [
        "there is no model to ask",
        () => mocks.resolveSubtitlesProvider.mockResolvedValue({ status: "notPromptable" }),
      ],
    ])("keeps them on screen when %s", async (_, breakModel) => {
      breakModel()
      const player = createPlayer(() => createFetcher({ captions: HALVES, isPreSegmented: false }))
      await player.turnOn()
      const shown = player.playTo(1)
      await new Promise((resolve) => setTimeout(resolve, 20))

      expect(shown?.text).toContain(HALVES[0]!.text)
      expect(player.playTo(1)).toEqual(shown)
      expect(subtitlesStore.get(subtitlesStateAtom)).toBeNull()
    })

    it("does not cut those of a later start that has it off", async () => {
      const provider = Promise.withResolvers<typeof PROVIDER>()
      mocks.resolveSubtitlesProvider.mockReturnValueOnce(provider.promise)
      const player = createPlayer(() => createFetcher({ captions: HALVES, isPreSegmented: false }))
      await player.turnOn()
      player.turnOff()

      await setSettings({ targetCode: "zh-Hans", aiSegmentation: false })
      await player.turnOn()
      provider.resolve(PROVIDER)
      await new Promise((resolve) => setTimeout(resolve, 20))

      expect(requests()).toBe(0)
    })
  })
})
