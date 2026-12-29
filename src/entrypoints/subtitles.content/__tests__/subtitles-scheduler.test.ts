import { afterEach, describe, expect, it, vi } from "vitest"
import {
  adPlayingAtom,
  currentSubtitleAtom,
  currentTimeMsAtom,
  noSubtitlesPromptAtom,
  subtitlesStateAtom,
  subtitlesStore,
  translatedTrackAtom,
  videoLoadingAtom,
} from "../atoms"
import { SubtitlesScheduler } from "../subtitles-scheduler"

function createVideo(currentTime = 0) {
  return {
    currentTime,
    addEventListener: vi.fn<(...args: any[]) => any>(),
    removeEventListener: vi.fn<(...args: any[]) => any>(),
  } as unknown as HTMLVideoElement
}

describe("subtitles scheduler", () => {
  afterEach(() => {
    vi.useRealTimers()
    subtitlesStore.set(currentSubtitleAtom, null)
    subtitlesStore.set(subtitlesStateAtom, null)
    subtitlesStore.set(currentTimeMsAtom, 0)
    subtitlesStore.set(adPlayingAtom, false)
    subtitlesStore.set(videoLoadingAtom, false)
    subtitlesStore.set(noSubtitlesPromptAtom, null)
  })

  it("syncs currentTimeMsAtom on start without waiting for timeupdate", () => {
    subtitlesStore.set(currentTimeMsAtom, 0)
    const scheduler = new SubtitlesScheduler({ videoElement: createVideo(12.5) })
    scheduler.start()
    expect(subtitlesStore.get(currentTimeMsAtom)).toBe(12_500)
  })

  it("publishes playback time while inactive, without resolving a cue", () => {
    const video = createVideo(0)
    const scheduler = new SubtitlesScheduler({ videoElement: video })
    scheduler.supplementSubtitles([{ text: "a", start: 0, end: 20_000, translation: "A" }])
    const calls = (video.addEventListener as unknown as ReturnType<typeof vi.fn>).mock.calls as [
      string,
      () => void,
    ][]
    const onTimeUpdate = calls.find((call) => call[0] === "timeupdate")![1]

    ;(video as unknown as { currentTime: number }).currentTime = 8
    onTimeUpdate()

    // The transcript follows playback even when captions were never turned on;
    // cue resolution stays gated so nothing reaches the player.
    expect(subtitlesStore.get(currentTimeMsAtom)).toBe(8000)
    expect(scheduler.isActive()).toBe(false)
    expect(subtitlesStore.get(currentSubtitleAtom)).toBeNull()
  })

  it("reports the video loading while it swaps media, and loaded once it has", () => {
    const video = createVideo(1)
    new SubtitlesScheduler({ videoElement: video }).start()
    const calls = (video.addEventListener as unknown as ReturnType<typeof vi.fn>).mock.calls as [
      string,
      () => void,
    ][]
    const on = (type: string) => calls.find((call) => call[0] === type)![1]
    expect(subtitlesStore.get(videoLoadingAtom)).toBe(false)

    Object.assign(video, { readyState: 0, currentTime: 0 })
    on("emptied")()
    expect(subtitlesStore.get(videoLoadingAtom)).toBe(true)

    Object.assign(video, { readyState: 2 })
    on("loadeddata")()
    expect(subtitlesStore.get(videoLoadingAtom)).toBe(false)
  })

  it("holds the published time while an ad plays", () => {
    const video = createVideo(0)
    const scheduler = new SubtitlesScheduler({ videoElement: video })
    const calls = (video.addEventListener as unknown as ReturnType<typeof vi.fn>).mock.calls as [
      string,
      () => void,
    ][]
    const onTimeUpdate = calls.find((call) => call[0] === "timeupdate")![1]
    subtitlesStore.set(currentTimeMsAtom, 8000)

    subtitlesStore.set(adPlayingAtom, true)
    ;(video as unknown as { currentTime: number }).currentTime = 3
    onTimeUpdate()

    // The ad plays through the same element; its clock would drag the transcript along.
    expect(subtitlesStore.get(currentTimeMsAtom)).toBe(8000)

    subtitlesStore.set(adPlayingAtom, false)
    onTimeUpdate()

    expect(subtitlesStore.get(currentTimeMsAtom)).toBe(3000)
    expect(scheduler.isActive()).toBe(false)
  })

  it("resyncFromVideo refreshes the active cue from the live clock", () => {
    const video = createVideo(0.25)
    const scheduler = new SubtitlesScheduler({ videoElement: video })
    scheduler.start()
    scheduler.supplementSubtitles([
      { text: "early", start: 0, end: 1000, translation: "早" },
      { text: "later", start: 2000, end: 3000, translation: "晚" },
    ])
    expect(subtitlesStore.get(currentSubtitleAtom)?.text).toBe("early")

    video.currentTime = 2.1
    scheduler.resyncFromVideo()
    expect(subtitlesStore.get(currentSubtitleAtom)?.text).toBe("later")
  })

  it("auto-hides error state after a delay", () => {
    vi.useFakeTimers()

    const scheduler = new SubtitlesScheduler({ videoElement: createVideo() })
    scheduler.setState("error", { message: "boom" })

    expect(subtitlesStore.get(subtitlesStateAtom)?.state).toBe("error")

    vi.advanceTimersByTime(5_000)
    expect(subtitlesStore.get(subtitlesStateAtom)).toBeNull()
  })

  it("keeps the AI subtitles offer longer, and while the reader is on it", () => {
    vi.useFakeTimers()
    let inUse = true
    subtitlesStore.set(noSubtitlesPromptAtom, { matches: () => inUse } as unknown as HTMLElement)

    const scheduler = new SubtitlesScheduler({ videoElement: createVideo() })
    scheduler.setState("error", { message: "none", offersAiSubtitles: true })

    vi.advanceTimersByTime(15_000)
    expect(subtitlesStore.get(subtitlesStateAtom)?.offersAiSubtitles).toBe(true)

    inUse = false
    vi.advanceTimersByTime(2_000)
    expect(subtitlesStore.get(subtitlesStateAtom)).toBeNull()
  })

  it("holds only translated cues via supplementSubtitles", () => {
    const video = createVideo(0.25)
    const scheduler = new SubtitlesScheduler({ videoElement: video })
    scheduler.start()

    scheduler.supplementSubtitles([
      { text: "hello world", start: 0, end: 1000, translation: "你好世界" },
    ])

    expect(subtitlesStore.get(currentSubtitleAtom)).toEqual({
      text: "hello world",
      start: 0,
      end: 1000,
      translation: "你好世界",
    })
  })

  it("updates translation on an existing cue", () => {
    const video = createVideo(0.25)
    const scheduler = new SubtitlesScheduler({ videoElement: video })
    scheduler.start()

    scheduler.supplementSubtitles([
      { text: "hello world", start: 0, end: 1000, translation: "你好" },
    ])
    scheduler.supplementSubtitles([
      { text: "hello world", start: 0, end: 1000, translation: "你好世界" },
    ])

    expect(subtitlesStore.get(currentSubtitleAtom)?.translation).toBe("你好世界")
  })

  it("reconcileTranslatedCuesAfterRecut drops cues that span into the window", () => {
    const video = createVideo(1.2)
    const scheduler = new SubtitlesScheduler({ videoElement: video })
    scheduler.start()

    // start is before the window, but the cue overlaps [1000, 2000).
    scheduler.supplementSubtitles([
      { text: "span", start: 0, end: 1500, translation: "跨界" },
      { text: "after", start: 2000, end: 3000, translation: "后" },
    ])

    expect(subtitlesStore.get(currentSubtitleAtom)?.text).toBe("span")

    scheduler.reconcileTranslatedCuesAfterRecut(1000, 2000, [
      { text: "recut", start: 1000, end: 2000 },
    ])

    // Spanning translation must not remain preferred over the recut source track.
    expect(subtitlesStore.get(currentSubtitleAtom)).toBeNull()

    video.currentTime = 2.1
    ;(scheduler as any).updateSubtitles(2.1)
    expect(subtitlesStore.get(currentSubtitleAtom)?.text).toBe("after")
  })

  it("reconcileTranslatedCuesAfterRecut keeps translations for unchanged identities", () => {
    const video = createVideo(0.25)
    const scheduler = new SubtitlesScheduler({ videoElement: video })
    scheduler.start()

    scheduler.supplementSubtitles([
      { text: "keep me", start: 0, end: 1000, translation: "保留" },
      { text: "old cut", start: 1000, end: 2000, translation: "旧" },
    ])

    scheduler.reconcileTranslatedCuesAfterRecut(0, 2000, [
      { text: "keep me", start: 0, end: 1000 },
      { text: "new cut", start: 1000, end: 2000 },
    ])

    expect(subtitlesStore.get(currentSubtitleAtom)).toEqual({
      text: "keep me",
      start: 0,
      end: 1000,
      translation: "保留",
    })

    video.currentTime = 1.2
    ;(scheduler as any).updateSubtitles(1.2)
    // Recut line must not keep the old translation under a changed identity.
    expect(subtitlesStore.get(currentSubtitleAtom)).toBeNull()
  })

  it("keeps the better translation: the provider's over a machine one", () => {
    const scheduler = new SubtitlesScheduler({ videoElement: createVideo(5) })
    scheduler.start()
    const cue = { text: "hello", start: 0, end: 1000 }

    scheduler.supplementSubtitles([{ ...cue, translation: "机翻", placeholder: "machine" }])
    expect(subtitlesStore.get(translatedTrackAtom)).toEqual([
      { ...cue, translation: "机翻", placeholder: "machine" },
    ])

    scheduler.supplementSubtitles([{ ...cue, translation: "你好" }])
    scheduler.supplementSubtitles([{ ...cue, translation: "机翻", placeholder: "machine" }])
    expect(subtitlesStore.get(translatedTrackAtom)).toEqual([{ ...cue, translation: "你好" }])
  })

  it("plays a cue out with its machine translation when the AI's lands while it shows", () => {
    const video = createVideo(2.5)
    const scheduler = new SubtitlesScheduler({ videoElement: video })
    scheduler.start()
    const cue = { text: "hello", start: 2000, end: 3000 }

    scheduler.supplementSubtitles([{ ...cue, translation: "机翻", placeholder: "machine" }])
    // An earlier cue lands with it, moving the shown one along the list.
    scheduler.supplementSubtitles([
      { text: "before", start: 0, end: 1000, translation: "之前" },
      { ...cue, translation: "你好" },
    ])

    expect(subtitlesStore.get(currentSubtitleAtom)?.translation).toBe("机翻")
    // The transcript has the AI's at once.
    expect(
      subtitlesStore.get(translatedTrackAtom).find((fragment) => fragment.start === 2000),
    ).toEqual({ ...cue, translation: "你好" })

    // Shown again, it shows the AI's.
    ;(scheduler as any).updateSubtitles(4)
    ;(scheduler as any).updateSubtitles(2.5)
    expect(subtitlesStore.get(currentSubtitleAtom)?.translation).toBe("你好")
  })

  it("switches a recut cue on screen at once", () => {
    const scheduler = new SubtitlesScheduler({ videoElement: createVideo(0.5) })
    scheduler.start()

    scheduler.supplementSubtitles([
      { text: "hello world", start: 0, end: 2000, translation: "机翻", placeholder: "machine" },
    ])
    scheduler.reconcileTranslatedCuesAfterRecut(0, 2000, [
      { text: "hello", start: 0, end: 1000 },
      { text: "world", start: 1000, end: 2000 },
    ])
    scheduler.supplementSubtitles([{ text: "hello", start: 0, end: 1000, translation: "你好" }])

    expect(subtitlesStore.get(currentSubtitleAtom)).toEqual({
      text: "hello",
      start: 0,
      end: 1000,
      translation: "你好",
    })
  })

  it("keeps a machine translation marked as one through a recut that keeps its cue", () => {
    const scheduler = new SubtitlesScheduler({ videoElement: createVideo(5) })
    scheduler.start()
    const cue = { text: "keep me", start: 0, end: 1000 }

    scheduler.supplementSubtitles([{ ...cue, translation: "机翻", placeholder: "machine" }])
    scheduler.reconcileTranslatedCuesAfterRecut(0, 2000, [
      cue,
      { text: "new cut", start: 1000, end: 2000 },
    ])

    expect(subtitlesStore.get(translatedTrackAtom)).toEqual([
      { ...cue, translation: "机翻", placeholder: "machine" },
    ])
  })

  it("takes every machine translation down, the one on screen included", () => {
    const scheduler = new SubtitlesScheduler({ videoElement: createVideo(0.5) })
    scheduler.start()
    scheduler.supplementSubtitles([
      { text: "a", start: 0, end: 1000, translation: "机翻 a", placeholder: "machine" },
      { text: "b", start: 1000, end: 2000, translation: "乙" },
      { text: "c", start: 2000, end: 3000, translation: "机翻 c", placeholder: "machine" },
    ])
    expect(subtitlesStore.get(currentSubtitleAtom)?.translation).toBe("机翻 a")

    scheduler.removeMachineTranslations()

    expect(subtitlesStore.get(translatedTrackAtom)).toEqual([
      { text: "b", start: 1000, end: 2000, translation: "乙" },
    ])
    expect(subtitlesStore.get(currentSubtitleAtom)).toBeNull()
  })

  it("keeps an error that holds translation up", () => {
    vi.useFakeTimers()

    const scheduler = new SubtitlesScheduler({ videoElement: createVideo() })
    scheduler.setState("error", { message: "Insufficient Balance", persistent: true })
    vi.advanceTimersByTime(60_000)

    expect(subtitlesStore.get(subtitlesStateAtom)).toEqual({
      state: "error",
      message: "Insufficient Balance",
      persistent: true,
    })
  })
})
