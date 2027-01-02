// @vitest-environment jsdom
import type { SubtitlesFragment } from "@/utils/subtitles/types"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { SUBTITLES_SOURCE } from "@/utils/constants/subtitles"
import { currentSubtitleAtom, currentTimeMsAtom, subtitlesStore } from "../atoms"
import { TranslationCoordinator } from "../translation-coordinator"
import { UniversalVideoAdapter } from "../universal-adapter"

const mocks = vi.hoisted(() => ({
  getLocalConfig: vi.fn<(...args: any[]) => any>(),
  translateSubtitles: vi.fn<(...args: any[]) => any>(),
}))

vi.mock("@/utils/config/storage", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/utils/config/storage")>()),
  getLocalConfig: mocks.getLocalConfig,
}))

vi.mock("@/utils/subtitles/processor/translator", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/utils/subtitles/processor/translator")>()),
  translateSubtitles: mocks.translateSubtitles,
}))

const fetcher = {
  fetch: async () => [],
  cleanup: () => {},
  shouldUseSameTrack: async () => false,
  getSourceLanguage: () => "en",
  hasAvailableSubtitles: async () => true,
}

function createVideo(currentTime: number, paused = false) {
  const video = document.createElement("video")
  video.currentTime = currentTime
  Object.defineProperty(video, "paused", { value: paused })
  Object.defineProperty(video, "readyState", { value: 4 })
  return video
}

const tick = (video: HTMLVideoElement) => video.dispatchEvent(new Event("timeupdate"))

describe("a player that puts another video element in the old one's place", () => {
  let adapter: UniversalVideoAdapter

  async function attach(
    video: HTMLVideoElement,
    { embedded = false, getVideoId }: { embedded?: boolean; getVideoId?: () => string } = {},
  ) {
    document.body.innerHTML = `<div class="player"></div><div class="preview"></div>`
    document.querySelector(".player")!.append(video)
    adapter = new UniversalVideoAdapter({
      config: {
        platform: "youtube",
        embedded,
        selectors: { video: ".player video", playerContainer: ".player" },
        events: {},
        getVideoId,
      },
      fetchers: { native: () => fetcher },
    })
    await adapter.initialize()
  }

  beforeEach(() => {
    mocks.getLocalConfig.mockResolvedValue(null)
    mocks.translateSubtitles.mockReset()
  })

  afterEach(() => {
    adapter.destroy()
    vi.restoreAllMocks()
    document.body.innerHTML = ""
  })

  it("shows the lines of the new one's time", async () => {
    const old = createVideo(0)
    await attach(old)
    const scheduler = (adapter as any).player.subtitlesScheduler
    scheduler.show()
    scheduler.supplementSubtitles([
      { text: "first", start: 0, end: 1000, translation: "1" },
      { text: "later", start: 60_000, end: 61_000, translation: "2" },
    ])

    const replacement = createVideo(60.5)
    old.replaceWith(replacement)
    tick(replacement)

    expect(adapter.getVideoElement()).toBe(replacement)
    expect(subtitlesStore.get(currentSubtitleAtom)?.text).toBe("later")
  })

  it("keeps to its own video while that is in the page, and to the player's afterwards", async () => {
    const own = createVideo(5)
    await attach(own)
    const preview = createVideo(90)
    document.querySelector(".preview")!.append(preview)

    tick(preview)
    own.remove()
    tick(preview)

    expect(adapter.getVideoElement()).toBe(own)
    expect(subtitlesStore.get(currentTimeMsAtom)).not.toBe(90_000)
  })

  it("leaves the next video's alone until the change of video has been handled", async () => {
    let videoId = "first"
    const old = createVideo(600)
    await attach(old, { getVideoId: () => videoId })

    videoId = "next"
    const next = createVideo(0)
    old.replaceWith(next)
    tick(next)
    expect(adapter.getVideoElement()).toBe(old)

    videoId = "first"
    tick(next)
    expect(adapter.getVideoElement()).toBe(next)
  })

  it("starts on the new one's first play when it was waiting for the old one's", async () => {
    mocks.getLocalConfig.mockResolvedValue({ videoSubtitles: { platforms: { youtube: "auto" } } })
    const old = createVideo(0, true)
    await attach(old, { embedded: true })
    const switchSource = vi
      .spyOn((adapter as any).subtitlesSwitch, "switchSubtitlesFetcher")
      .mockResolvedValue(undefined)

    const replacement = createVideo(0, true)
    old.replaceWith(replacement)
    replacement.dispatchEvent(new Event("loadeddata"))
    await vi.waitFor(() => {
      replacement.dispatchEvent(new Event("playing"))
      expect(switchSource).toHaveBeenCalled()
    })

    expect(switchSource.mock.calls.map(([source]) => source)).toEqual([SUBTITLES_SOURCE.NATIVE])
  })

  it("translates ahead of the new one's time, and keeps what was on its way", async () => {
    await attach(createVideo(0))
    let video = createVideo(0)
    const cue = (seconds: number): SubtitlesFragment => ({
      text: `line ${seconds}`,
      start: seconds * 1000,
      end: seconds * 1000 + 1000,
    })
    let finishFirst = () => {}
    mocks.translateSubtitles.mockImplementationOnce(
      (batch: SubtitlesFragment[]) =>
        new Promise((resolve) => {
          finishFirst = () => resolve(batch)
        }),
    )
    mocks.translateSubtitles.mockImplementation(async (batch: SubtitlesFragment[]) => batch)
    const onTranslated = vi.fn<(fragments: SubtitlesFragment[]) => void>()
    const coordinator = new TranslationCoordinator({
      getFragments: () => [cue(0), cue(300)],
      getVideoElement: () => video,
      getCurrentState: () => "idle",
      segmentationPipeline: null,
      onTranslated,
      onStateChange: () => {},
      batchLimits: { maxItemsPerBatch: 1, maxCharactersPerBatch: 1000 },
    })
    coordinator.start()

    const old = video
    video = createVideo(0)
    coordinator.followVideo()
    finishFirst()
    await vi.waitFor(() => expect(onTranslated).toHaveBeenCalledWith([cue(0)]))

    video.currentTime = 299
    tick(old)
    expect(mocks.translateSubtitles).toHaveBeenCalledTimes(1)
    tick(video)
    expect(mocks.translateSubtitles.mock.calls.map(([batch]) => batch)).toEqual([
      [cue(0)],
      [cue(300)],
    ])
    coordinator.stop()
  })
})
