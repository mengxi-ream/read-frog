// @vitest-environment jsdom
import type { PlatformConfig } from "@/entrypoints/subtitles.content/platforms"
import type { PageAiSubtitles } from "@/utils/subtitles/ai/page-ai-subtitles"
import type { SubtitlesFetcher } from "@/utils/subtitles/fetchers/types"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { fakeBrowser } from "wxt/testing/fake-browser"
import { rememberMadeAiSubtitles } from "@/utils/subtitles/ai/made-ai-subtitles"
import { publishPageAiSubtitles } from "@/utils/subtitles/ai/page-ai-subtitles"
import {
  NoSubtitlesError,
  OverlaySubtitlesError,
  VideoNotFoundError,
} from "@/utils/subtitles/errors"
import { AD_WAIT_MS, readVideo } from "../read-video"

const mocks = vi.hoisted(() => ({
  platform: "youtube" as string | null,
  source: {} as {
    selectPlayer?: () => void
    getVideoId: () => string | null
    getConfig: () => PlatformConfig | null
    getVideo: () => HTMLVideoElement | null
    getVideoPageUrl?: () => string | null
    isAdPlaying?: () => boolean
    isUnstarted?: () => boolean
    createFetcher: () => SubtitlesFetcher
  },
  /** Every AI subtitles call that reaches the server, by name. */
  serverCalls: [] as string[],
  getSubtitles: vi.fn<(input: { id: string; durationSec: number }) => Promise<unknown>>(),
}))

vi.mock("@/utils/orpc/client", () => ({
  orpcClient: {
    videoTranscript: new Proxy(
      {},
      {
        get: (_, name: string) => async (input: { id: string; durationSec: number }) => {
          mocks.serverCalls.push(name)
          return name === "getSubtitles" ? await mocks.getSubtitles(input) : undefined
        },
      },
    ),
  },
}))

vi.mock("@/utils/subtitles/platform-host", () => ({
  getSubtitlesPlatformForHostname: () => mocks.platform,
}))
vi.mock("@/entrypoints/subtitles.content/platforms/native-fetchers", () => ({
  NATIVE_SUBTITLES_SOURCES: new Proxy({}, { get: () => mocks.source }),
}))

const FRAGMENTS = [
  { start: 0, end: 1500, text: "the goliath frog", translation: "巨蛙" },
  { start: 1500, end: 3000, text: "is the largest frog." },
]

function fetcher(overrides: Partial<SubtitlesFetcher> = {}) {
  return {
    fetch: vi.fn<SubtitlesFetcher["fetch"]>(async () => FRAGMENTS),
    cleanup: vi.fn<() => void>(),
    shouldUseSameTrack: vi.fn<() => Promise<boolean>>(async () => false),
    getSourceLanguage: vi.fn<() => string>(() => "en"),
    hasAvailableSubtitles: vi.fn<() => Promise<boolean>>(async () => true),
    isPreSegmented: vi.fn<() => boolean>(() => true),
    restorePlayerCaptions: vi.fn<() => Promise<void>>(async () => {}),
    ...overrides,
  }
}

const failing = (error: Error) =>
  vi.fn<SubtitlesFetcher["fetch"]>(async () => Promise.reject(error))

let current: ReturnType<typeof fetcher>

beforeEach(() => {
  document.title = "Goliath frogs - YouTube"
  mocks.platform = "youtube"
  current = fetcher()
  mocks.source = {
    getVideoId: () => "frog",
    getConfig: () => null,
    getVideo: () => null,
    createFetcher: () => current,
  }
})

afterEach(() => {
  vi.useRealTimers()
})

describe("readVideo", () => {
  it("reads the video's own captions in their language, without their translation", async () => {
    const read = await readVideo()
    expect(read).toEqual({
      status: "read",
      transcript: {
        title: "Goliath frogs - YouTube",
        url: window.location.href,
        source: "captions",
        language: "en",
        lines: [
          { start: 0, end: 1500, text: "the goliath frog" },
          { start: 1500, end: 3000, text: "is the largest frog." },
        ],
        position: null,
      },
    })
  })

  it("says where the player was when it was asked, before the captions loaded", async () => {
    const video = { currentTime: 754.4321, paused: true, ended: false }
    mocks.source.getVideo = () => video as HTMLVideoElement
    current = fetcher({
      fetch: async () => {
        video.currentTime = 760
        return FRAGMENTS
      },
    })
    const read = await readVideo()
    expect(read.status === "read" && read.transcript.position).toEqual({
      at: 754_432,
      playing: false,
    })
  })

  it.each([
    ["playing", { paused: false, ended: false }, true],
    ["at its end", { paused: false, ended: true }, false],
  ])("takes a video %s as playing or not", async (_, state, playing) => {
    mocks.source.getVideo = () => ({ currentTime: 3, ...state }) as HTMLVideoElement
    const read = await readVideo()
    expect(read.status === "read" && read.transcript.position).toEqual({ at: 3000, playing })
  })

  it("merges captions into sentences as the subtitles feature does, unless the site's are lines already", async () => {
    current = fetcher({ isPreSegmented: () => false })
    const read = await readVideo()
    expect(read.status === "read" && read.transcript.lines).toEqual([
      { start: 0, end: 3000, text: "the goliath frog is the largest frog." },
    ])
  })

  it("names the video by the platform's link to it where the page's address does not", async () => {
    mocks.source.getVideoPageUrl = () => "https://x.com/i/status/1"
    const read = await readVideo()
    expect(read.status === "read" && read.transcript.url).toBe("https://x.com/i/status/1")
  })

  it("marks the player the platform goes by before it looks for the video", async () => {
    const order: string[] = []
    mocks.source.selectPlayer = () => order.push("select")
    mocks.source.getVideoId = () => {
      order.push("video")
      return "frog"
    }
    await readVideo()
    expect(order.slice(0, 2)).toEqual(["select", "video"])
  })

  it.each([
    ["a site with no subtitles fetcher", () => (mocks.platform = null)],
    ["a page of the site with no video", () => (mocks.source.getVideoId = () => null)],
  ])("finds no video on %s, and makes no fetcher", async (_, setUp) => {
    setUp()
    const createFetcher = vi.spyOn(mocks.source, "createFetcher")
    expect(await readVideo()).toEqual({ status: "no-video" })
    expect(createFetcher).not.toHaveBeenCalled()
  })

  it.each([
    ["says it has none", () => fetcher({ hasAvailableSubtitles: async () => false })],
    ["loads none", () => fetcher({ fetch: async () => [] })],
    ["throws that it has none", () => fetcher({ fetch: failing(new NoSubtitlesError()) })],
  ])("says the video has no captions when the fetcher %s", async (_, make) => {
    current = make()
    expect(await readVideo()).toMatchObject({
      status: "no-captions",
      video: { title: "Goliath frogs - YouTube" },
    })
  })

  it("says why loading failed", async () => {
    current = fetcher({ fetch: failing(new OverlaySubtitlesError("Fetching captions timed out")) })
    expect(await readVideo()).toMatchObject({
      status: "failed",
      message: "Fetching captions timed out",
    })
  })

  it("takes a video the player lost while loading as none", async () => {
    current = fetcher({ fetch: failing(new VideoNotFoundError()) })
    expect(await readVideo()).toEqual({ status: "no-video" })
  })

  it("does not pass another video's captions off as the one it started on", async () => {
    let id = "frog"
    mocks.source.getVideoId = () => id
    current = fetcher({
      fetch: async () => {
        id = "toad"
        return FRAGMENTS
      },
    })
    expect(await readVideo()).toMatchObject({
      status: "failed",
      message: expect.stringContaining("another video"),
    })
  })

  it.each([
    ["it read the captions", () => fetcher()],
    ["loading failed", () => fetcher({ fetch: failing(new Error("boom")) })],
  ])("gives the player its captions back and lets go of it when %s", async (_, make) => {
    const made = make()
    const order: string[] = []
    current = {
      ...made,
      restorePlayerCaptions: vi.fn<() => Promise<void>>(async () => {
        order.push("restore")
      }),
      cleanup: vi.fn<() => void>(() => order.push("cleanup")),
    }
    await readVideo()
    expect(order).toEqual(["restore", "cleanup"])
  })

  it("still lets go of the player when giving its captions back fails", async () => {
    current = fetcher({ restorePlayerCaptions: async () => Promise.reject(new Error("gone")) })
    expect((await readVideo()).status).toBe("read")
    expect(current.cleanup).toHaveBeenCalled()
  })

  it("asks for a player that loads its video only once started to be started, with nothing loaded", async () => {
    const createFetcher = vi.fn<() => SubtitlesFetcher>(() => current)
    mocks.source = {
      getVideoId: () => "frog",
      getConfig: () => null,
      getVideo: () => null,
      isUnstarted: () => true,
      createFetcher,
    }
    expect(await readVideo()).toEqual({
      status: "not-ready",
      video: { title: "Goliath frogs - YouTube", url: window.location.href },
      message: expect.stringContaining("has not been started"),
    })
    expect(createFetcher).not.toHaveBeenCalled()
  })

  describe("while an ad plays in place of the video", () => {
    it("waits it out before it loads anything, then reads the video", async () => {
      vi.useFakeTimers()
      let ad = true
      mocks.source.isAdPlaying = () => ad
      const reading = readVideo()
      await vi.advanceTimersByTimeAsync(10_000)
      expect(current.hasAvailableSubtitles).not.toHaveBeenCalled()
      ad = false
      await vi.advanceTimersByTimeAsync(1000)
      expect((await reading).status).toBe("read")
    })

    it("gives up after a while and says an ad is playing, with nothing loaded", async () => {
      vi.useFakeTimers()
      mocks.source.isAdPlaying = () => true
      const reading = readVideo()
      await vi.advanceTimersByTimeAsync(AD_WAIT_MS + 1000)
      expect(await reading).toMatchObject({
        status: "not-ready",
        message: expect.stringContaining("An ad is playing"),
      })
      expect(current.hasAvailableSubtitles).not.toHaveBeenCalled()
      expect(current.restorePlayerCaptions).not.toHaveBeenCalled()
    })
  })

  describe("with AI subtitles", () => {
    const WATCH = "https://www.youtube.com/watch?v=frog"
    const NO_CAPTIONS = { hasAvailableSubtitles: async () => false }
    const AI_LINES = [{ start: 0, end: 2000, text: "Said by the frog.", translation: "青蛙说的。" }]

    let page: PageAiSubtitles
    let config: PlatformConfig
    let takeBack: () => void

    const readText = async () => {
      const read = await readVideo()
      return (
        read.status === "read" && {
          source: read.transcript.source,
          text: read.transcript.lines.map((line) => line.text).join(" "),
        }
      )
    }
    const FROM_AI = { source: "ai", text: "Said by the frog." }
    const FROM_CAPTIONS = { source: "captions", text: "the goliath frog is the largest frog." }

    beforeEach(() => {
      fakeBrowser.reset()
      mocks.serverCalls = []
      mocks.getSubtitles.mockReset().mockResolvedValue({
        id: "transcript-1",
        detectedLanguage: "en",
        segments: [{ start: 0, end: 2, text: "Said by the frog." }],
      })
      page = { makingFor: null, loaded: null, showing: false }
      takeBack = publishPageAiSubtitles(() => page)
      config = {
        createAiSubtitlesContext: async () => ({ videoId: "frog", url: WATCH, durationSec: 60 }),
      } as unknown as PlatformConfig
      mocks.source.getConfig = () => config
    })

    afterEach(() => {
      takeBack()
      // In every case here: `create` is what starts a paid job, and `get` can queue one again.
      const other = mocks.serverCalls.filter((name) => name !== "getSubtitles")
      if (other.length > 0) throw new Error(`The reader called ${other.join(", ")}`)
    })

    const loaded = (videoId = "frog") => ({ videoId, language: "en", lines: AI_LINES })

    it("reads the AI subtitles the player shows before the video's captions, and leaves those alone", async () => {
      Object.assign(page, { loaded: loaded(), showing: true })
      const createFetcher = vi.spyOn(mocks.source, "createFetcher")
      expect(await readVideo()).toMatchObject({
        status: "read",
        transcript: {
          source: "ai",
          language: "en",
          lines: [{ start: 0, end: 2000, text: "Said by the frog." }],
        },
      })
      expect(createFetcher).not.toHaveBeenCalled()
      expect(mocks.serverCalls).toEqual([])
    })

    it("reads the captions when the AI subtitles are not what the player shows", async () => {
      page.loaded = loaded()
      expect(await readText()).toEqual(FROM_CAPTIONS)
    })

    it.each([
      ["has none", NO_CAPTIONS],
      ["has some that fail to load", { fetch: failing(new OverlaySubtitlesError("timed out")) }],
    ])("reads AI subtitles that are not shown for a video that %s", async (_, overrides) => {
      current = fetcher(overrides)
      page.loaded = loaded()
      expect(await readText()).toEqual(FROM_AI)
    })

    it.each([true, false])(
      "does not pass another video's AI subtitles off as this one's (shown: %s)",
      async (showing) => {
        current = fetcher(NO_CAPTIONS)
        Object.assign(page, { loaded: loaded("toad"), showing })
        expect(await readVideo()).toMatchObject({ status: "no-captions" })
      },
    )

    it("says they are being made, and does not wait for them", async () => {
      current = fetcher(NO_CAPTIONS)
      page.makingFor = "frog"
      expect(await readVideo()).toMatchObject({ status: "no-captions", aiSubtitles: "making" })
    })

    it("reads the captions while AI subtitles are being made", async () => {
      page.makingFor = "frog"
      expect(await readText()).toEqual(FROM_CAPTIONS)
    })

    it("says the user can ask for them while they are being made for another video", async () => {
      current = fetcher(NO_CAPTIONS)
      page.makingFor = "toad"
      expect(await readVideo()).toMatchObject({ status: "no-captions", aiSubtitles: "in-player" })
    })

    it("reads the ones made before a reload, by the transcription they are in", async () => {
      current = fetcher(NO_CAPTIONS)
      await rememberMadeAiSubtitles({ url: WATCH }, "transcript-1")
      expect(await readText()).toEqual(FROM_AI)
      expect(mocks.getSubtitles).toHaveBeenCalledWith({ id: "transcript-1", durationSec: 60 })
    })

    it("says nothing is said in a video whose AI subtitles came back empty", async () => {
      current = fetcher(NO_CAPTIONS)
      await rememberMadeAiSubtitles({ url: WATCH }, "transcript-1")
      mocks.getSubtitles.mockResolvedValue({ detectedLanguage: null, segments: [] })
      expect(await readVideo()).toMatchObject({ status: "no-captions", aiSubtitles: "no-speech" })
    })

    it("says the user can ask for them when the ones made before can no longer be loaded", async () => {
      current = fetcher(NO_CAPTIONS)
      await rememberMadeAiSubtitles({ url: WATCH }, "transcript-1")
      mocks.getSubtitles.mockRejectedValue(new Error("no plan any more"))
      expect(await readVideo()).toMatchObject({ status: "no-captions", aiSubtitles: "in-player" })
    })

    it("says the player's button is not there where the subtitles feature does not run", async () => {
      current = fetcher(NO_CAPTIONS)
      takeBack()
      expect(await readVideo()).toMatchObject({
        status: "no-captions",
        aiSubtitles: "no-player-button",
      })
    })

    it("asks the user to sign in to a site that keeps its captions from them, unless AI subtitles are there", async () => {
      current = fetcher(NO_CAPTIONS)
      Object.assign(config, {
        canOfferAiSubtitles: async () => false,
        subtitlesNeedLogin: async () => true,
      })
      expect(await readVideo()).toMatchObject({
        status: "not-ready",
        message: expect.stringContaining("sign in to the site"),
      })
      page.makingFor = "frog"
      expect(await readVideo()).toMatchObject({ status: "no-captions", aiSubtitles: "making" })
      page.loaded = loaded()
      expect(await readText()).toEqual(FROM_AI)
    })

    it.each<[string, Partial<PlatformConfig>]>([
      ["a live stream", { isLiveContent: async () => true }],
      ["a private video", { isPrivateVideo: async () => true }],
      ["a video the site says not to offer them for", { canOfferAiSubtitles: async () => false }],
      ["a site that has none", { createAiSubtitlesContext: undefined }],
    ])("does not say the user can ask for them for %s", async (_, overrides) => {
      current = fetcher(NO_CAPTIONS)
      Object.assign(config, overrides)
      expect(await readVideo()).toMatchObject({ status: "no-captions", aiSubtitles: "unavailable" })
    })
  })
})
