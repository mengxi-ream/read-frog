import type { CaptionLine } from "@/utils/subtitles/processor/caption-lines"
import { afterEach, describe, expect, it, vi } from "vitest"
import {
  adPlayingAtom,
  currentSubtitleAtom,
  noSubtitlesPromptAtom,
  sourceTrackAtom,
  subtitlesStateAtom,
  subtitlesStore,
  translatedTrackAtom,
  videoLoadingAtom,
} from "../atoms"
import { SubtitlesScheduler } from "../subtitles-scheduler"

class FakeVideo extends EventTarget {
  currentTime = 0
  readyState = 4

  playTo(seconds: number) {
    this.currentTime = seconds
    this.dispatchEvent(new Event("timeupdate"))
  }

  seekTo(seconds: number) {
    this.currentTime = seconds
    this.dispatchEvent(new Event("seeking"))
  }
}

const line = (text: string, start: number, end: number): CaptionLine => ({ text, start, end })

function setUp(track: CaptionLine[], at = 0) {
  const video = new FakeVideo()
  video.currentTime = at
  const scheduler = new SubtitlesScheduler({ videoElement: video as unknown as HTMLVideoElement })
  scheduler.setTrack(track)
  scheduler.start()
  return { scheduler, video }
}

const shown = () => subtitlesStore.get(currentSubtitleAtom)
const rows = () => subtitlesStore.get(sourceTrackAtom).map((row) => row.text)

/** One sentence cut two ways; "hello" starts where "hello world" does. */
const HELLO = line("hello", 0, 1000)
const WORLD = line("world", 1000, 2000)
const HELLO_WORLD = line("hello world", 0, 2000)
const AFTER = line("after", 2000, 3000)

describe("subtitles scheduler", () => {
  afterEach(() => {
    vi.useRealTimers()
    subtitlesStore.set(currentSubtitleAtom, null)
    subtitlesStore.set(sourceTrackAtom, [])
    subtitlesStore.set(translatedTrackAtom, [])
    subtitlesStore.set(subtitlesStateAtom, null)
    subtitlesStore.set(adPlayingAtom, false)
    subtitlesStore.set(videoLoadingAtom, false)
    subtitlesStore.set(noSubtitlesPromptAtom, null)
  })

  it("shows the line under way, and none between two", () => {
    const { video } = setUp([HELLO, line("later", 1500, 2500)], 0.5)
    expect(shown()?.text).toBe("hello")

    video.playTo(1.2)
    expect(shown()).toBeNull()
    video.playTo(1.5)
    expect(shown()?.text).toBe("later")
  })

  it("follows the video while subtitles are off, for the transcript", () => {
    const { scheduler, video } = setUp([HELLO, WORLD])
    scheduler.hide()

    video.playTo(1.5)

    expect(shown()?.text).toBe("world")
  })

  it("starts with what the transcript loaded before there was a player", () => {
    subtitlesStore.set(sourceTrackAtom, [HELLO, WORLD])
    const video = new FakeVideo()
    const scheduler = new SubtitlesScheduler({
      videoElement: video as unknown as HTMLVideoElement,
    })

    video.playTo(1.5)

    expect(shown()?.text).toBe("world")
    scheduler.stop()
  })

  it("keeps the line under way until it is over, then goes over to the new cut, list and all", () => {
    const { scheduler, video } = setUp([HELLO_WORLD, AFTER], 0.5)

    scheduler.setTrack([HELLO, WORLD, AFTER])
    video.playTo(1.9)
    expect(shown()?.text).toBe("hello world")
    expect(rows()).toEqual(["hello world", "after"])

    video.playTo(2)
    expect(shown()?.text).toBe("after")
    expect(rows()).toEqual(["hello", "world", "after"])
  })

  it("goes over to the new cut at once where the line under way is in it as it is", () => {
    const { scheduler } = setUp([AFTER, line("one two", 3000, 5000)], 2.5)

    scheduler.setTrack([AFTER, line("one", 3000, 4000), line("two", 4000, 5000)])

    expect(shown()?.text).toBe("after")
    expect(rows()).toEqual(["after", "one", "two"])
  })

  it("goes over to the new cut when the reader goes elsewhere", () => {
    const { scheduler, video } = setUp([HELLO_WORLD, AFTER], 0.5)
    scheduler.setTrack([HELLO, WORLD, AFTER])

    video.seekTo(2.5)
    expect(rows()).toEqual(["hello", "world", "after"])
    video.seekTo(1.5)
    expect(shown()?.text).toBe("world")
  })

  it("goes over at once to a cut the reader asked for, in the middle of a line", () => {
    const { scheduler } = setUp([HELLO, WORLD, AFTER], 1.5)

    scheduler.setTrack([HELLO_WORLD, AFTER], { now: true })

    expect(shown()?.text).toBe("hello world")
    expect(rows()).toEqual(["hello world", "after"])
  })

  it("has the new cut translated before it takes over, and the line under way with it", () => {
    const { scheduler } = setUp([HELLO_WORLD, AFTER], 0.5)
    expect(scheduler.getLinesToTranslate()).toEqual([HELLO_WORLD, AFTER])

    scheduler.setTrack([HELLO, WORLD, AFTER])

    expect(scheduler.getLinesToTranslate().map(({ text }) => text)).toEqual([
      "hello world",
      "hello",
      "world",
      "after",
    ])
  })

  it("tells lines that start together apart when their translations come", () => {
    const { scheduler } = setUp([HELLO_WORLD], 0.5)
    scheduler.setTrack([HELLO, WORLD])

    scheduler.supplementSubtitles([{ ...HELLO, translation: "你好" }])
    expect(shown()?.translation).toBeUndefined()
    scheduler.supplementSubtitles([{ ...HELLO_WORLD, translation: "你好世界" }])

    expect(shown()?.translation).toBe("你好世界")
  })

  it("keeps translations through a cut and back", () => {
    const { scheduler } = setUp([HELLO, WORLD], 0.5)
    scheduler.supplementSubtitles([{ ...HELLO, translation: "你好" }])

    scheduler.setTrack([HELLO_WORLD], { now: true })
    expect(shown()?.translation).toBeUndefined()
    scheduler.setTrack([HELLO, WORLD], { now: true })

    expect(shown()?.translation).toBe("你好")
  })

  it("holds the line while an ad plays", () => {
    const { video } = setUp([HELLO, WORLD], 0.5)

    // The ad plays through the same element; its clock would drag the line along.
    subtitlesStore.set(adPlayingAtom, true)
    video.playTo(1.5)
    expect(shown()?.text).toBe("hello")

    subtitlesStore.set(adPlayingAtom, false)
    video.playTo(1.5)
    expect(shown()?.text).toBe("world")
  })

  it("lists captions that come during an ad, and shows none of them by the ad's clock", () => {
    const { scheduler, video } = setUp([])
    subtitlesStore.set(adPlayingAtom, true)

    scheduler.setTrack([HELLO, WORLD])
    video.playTo(0.5)

    expect(rows()).toEqual(["hello", "world"])
    expect(shown()).toBeNull()
    subtitlesStore.set(adPlayingAtom, false)
    scheduler.resyncFromVideo()
    expect(shown()?.text).toBe("hello")
  })

  it("resyncFromVideo refreshes the line from the live clock", () => {
    const { scheduler, video } = setUp([HELLO, WORLD], 0.5)

    video.currentTime = 1.5
    scheduler.resyncFromVideo()

    expect(shown()?.text).toBe("world")
  })

  it("reports the video loading while it swaps media, and loaded once it has", () => {
    const { video } = setUp([HELLO])
    expect(subtitlesStore.get(videoLoadingAtom)).toBe(false)

    video.readyState = 0
    video.dispatchEvent(new Event("emptied"))
    expect(subtitlesStore.get(videoLoadingAtom)).toBe(true)

    video.readyState = 2
    video.dispatchEvent(new Event("loadeddata"))
    expect(subtitlesStore.get(videoLoadingAtom)).toBe(false)
  })

  it("auto-hides error state after a delay", () => {
    vi.useFakeTimers()

    const { scheduler } = setUp([])
    scheduler.setState("error", { message: "boom" })

    expect(subtitlesStore.get(subtitlesStateAtom)?.state).toBe("error")

    vi.advanceTimersByTime(5_000)
    expect(subtitlesStore.get(subtitlesStateAtom)).toBeNull()
  })

  it("keeps the AI subtitles offer longer, and while the reader is on it", () => {
    vi.useFakeTimers()
    let inUse = true
    subtitlesStore.set(noSubtitlesPromptAtom, { matches: () => inUse } as unknown as HTMLElement)

    const { scheduler } = setUp([])
    scheduler.setState("error", { message: "none", offersAiSubtitles: true })

    vi.advanceTimersByTime(15_000)
    expect(subtitlesStore.get(subtitlesStateAtom)?.offersAiSubtitles).toBe(true)

    inUse = false
    vi.advanceTimersByTime(2_000)
    expect(subtitlesStore.get(subtitlesStateAtom)).toBeNull()
  })

  it("fills in the translation the line under way lacks", () => {
    const { scheduler } = setUp([HELLO], 0.5)

    scheduler.supplementSubtitles([{ ...HELLO, translation: "你好" }])

    expect(shown()?.translation).toBe("你好")
  })

  it("keeps the better translation: the provider's over a machine one", () => {
    const { scheduler } = setUp([HELLO], 5)
    const machine = { ...HELLO, translation: "机翻", placeholder: "machine" as const }

    scheduler.supplementSubtitles([machine])
    expect(subtitlesStore.get(translatedTrackAtom)).toEqual([machine])

    scheduler.supplementSubtitles([{ ...HELLO, translation: "你好" }])
    scheduler.supplementSubtitles([machine])
    expect(subtitlesStore.get(translatedTrackAtom)).toEqual([{ ...HELLO, translation: "你好" }])
  })

  it("plays a line out with its machine translation, in the list too, when the AI's comes", () => {
    const { scheduler, video } = setUp([HELLO, WORLD], 0.5)
    const translations = () =>
      subtitlesStore.get(translatedTrackAtom).map(({ translation }) => translation)
    scheduler.supplementSubtitles([{ ...HELLO, translation: "机翻", placeholder: "machine" }])

    scheduler.supplementSubtitles([
      { ...HELLO, translation: "你好" },
      { ...WORLD, translation: "世界" },
    ])
    expect(shown()?.translation).toBe("机翻")
    expect(translations()).toEqual(["机翻", "世界"])

    video.playTo(1)
    expect(translations()).toEqual(["你好", "世界"])
    video.seekTo(0.5)
    expect(shown()?.translation).toBe("你好")
  })

  it("takes every machine translation down, the one on screen included", () => {
    const { scheduler } = setUp([HELLO, WORLD, AFTER], 0.5)
    scheduler.supplementSubtitles([
      { ...HELLO, translation: "机翻", placeholder: "machine" },
      { ...WORLD, translation: "世界" },
      { ...AFTER, translation: "机翻", placeholder: "machine" },
    ])
    expect(shown()?.translation).toBe("机翻")

    scheduler.removeMachineTranslations()

    expect(subtitlesStore.get(translatedTrackAtom)).toEqual([{ ...WORLD, translation: "世界" }])
    expect(shown()?.translation).toBeUndefined()
  })

  it("keeps an error that holds translation up", () => {
    vi.useFakeTimers()

    const { scheduler } = setUp([])
    scheduler.setState("error", { message: "Insufficient Balance", persistent: true })
    vi.advanceTimersByTime(60_000)

    expect(subtitlesStore.get(subtitlesStateAtom)).toEqual({
      state: "error",
      message: "Insufficient Balance",
      persistent: true,
    })
  })
})
