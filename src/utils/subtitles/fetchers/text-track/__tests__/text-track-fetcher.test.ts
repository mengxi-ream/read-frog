import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import {
  TEXT_TRACK_CUE_POLL_INTERVAL_MS,
  TEXT_TRACK_CUE_WAIT_TIMEOUT_MS,
  TEXT_TRACK_NATIVE_REHIDE_DELAY_MS,
} from "@/utils/constants/subtitles"
import { TextTrackFetcher } from ".."

vi.mock("@/utils/i18n", () => ({ i18n: { t: (key: string) => key } }))

class FakeTrack extends EventTarget {
  cues: ArrayLike<TextTrackCue> | null = null

  constructor(
    public kind: string,
    public label: string,
    public language: string,
    public mode: string,
  ) {
    super()
  }

  loadCues(...texts: string[]) {
    this.cues = texts.map((text, index) => ({
      startTime: index,
      endTime: index + 1,
      text,
    })) as unknown as TextTrackCue[]
  }
}

type FakeTrackList = FakeTrack[] & {
  addEventListener: (type: string, listener: () => void) => void
  removeEventListener: (type: string, listener: () => void) => void
  emit: (type: string) => void
}

function trackListOf(tracks: FakeTrack[]): FakeTrackList {
  const listeners = new Map<string, Set<() => void>>()
  return Object.assign(tracks, {
    addEventListener(type: string, listener: () => void) {
      listeners.set(type, (listeners.get(type) ?? new Set()).add(listener))
    },
    removeEventListener(type: string, listener: () => void) {
      listeners.get(type)?.delete(listener)
    },
    emit(type: string) {
      for (const listener of listeners.get(type) ?? []) listener()
    },
  })
}

function videoWith(...tracks: FakeTrack[]): HTMLVideoElement {
  return { textTracks: trackListOf(tracks), duration: 60 } as unknown as HTMLVideoElement
}

function createFetcher(video: HTMLVideoElement | null, videoId = "1") {
  return new TextTrackFetcher({ resolveVideo: () => video, getVideoId: () => videoId })
}

describe("TextTrackFetcher", () => {
  beforeEach(() => vi.useFakeTimers())
  afterEach(() => vi.useRealTimers())

  it("prefers the showing subtitle track and flips disabled tracks to hidden to load cues", async () => {
    const english = new FakeTrack("subtitles", "English", "en", "disabled")
    const japanese = new FakeTrack("subtitles", "日本語", "ja", "showing")
    japanese.loadCues("こんにちは")
    const fetcher = createFetcher(videoWith(english, japanese))

    await expect(fetcher.fetch()).resolves.toEqual([{ text: "こんにちは", start: 0, end: 1000 }])
    expect(fetcher.getSourceLanguage()).toBe("ja")
    expect(english.mode).toBe("disabled")

    japanese.mode = "disabled"
    english.loadCues("hello")
    await createFetcher(videoWith(english, japanese)).hasAvailableSubtitles()
    expect(english.mode).toBe("hidden")
  })

  it("waits for cues that load after the request", async () => {
    const track = new FakeTrack("subtitles", "English", "en", "hidden")
    const pending = createFetcher(videoWith(track)).fetch()

    track.loadCues("late")
    await vi.advanceTimersByTimeAsync(TEXT_TRACK_CUE_POLL_INTERVAL_MS)

    await expect(pending).resolves.toEqual([{ text: "late", start: 0, end: 1000 }])
  })

  it("checks for subtitles by loading the cues, and fetches from that same load", async () => {
    const track = new FakeTrack("subtitles", "English", "en", "hidden")
    const fetcher = createFetcher(videoWith(track))
    const check = fetcher.hasAvailableSubtitles()

    track.loadCues("late")
    await vi.advanceTimersByTimeAsync(TEXT_TRACK_CUE_POLL_INTERVAL_MS)
    await expect(check).resolves.toBe(true)

    track.cues = null
    await expect(fetcher.fetch()).resolves.toEqual([{ text: "late", start: 0, end: 1000 }])
  })

  it("answers for the track the reader switches to while the check loads", async () => {
    const english = new FakeTrack("subtitles", "English", "en", "showing")
    const spanish = new FakeTrack("subtitles", "Español", "es", "disabled")
    const fetcher = createFetcher(videoWith(english, spanish))
    const check = fetcher.hasAvailableSubtitles()

    await vi.advanceTimersByTimeAsync(0)
    english.mode = "disabled"
    spanish.mode = "showing"
    english.loadCues("hello")
    await vi.advanceTimersByTimeAsync(TEXT_TRACK_CUE_POLL_INTERVAL_MS)
    spanish.loadCues("hola")
    await vi.advanceTimersByTimeAsync(TEXT_TRACK_CUE_POLL_INTERVAL_MS)

    await expect(check).resolves.toBe(true)
    expect(fetcher.getSourceLanguage()).toBe("es")
    await expect(fetcher.shouldUseSameTrack()).resolves.toBe(true)
  })

  it("answers for the track the reader switches to while an empty one is checked", async () => {
    const english = new FakeTrack("subtitles", "English", "en", "showing")
    const spanish = new FakeTrack("subtitles", "Español", "es", "disabled")
    spanish.loadCues("hola")
    const fetcher = createFetcher(videoWith(english, spanish))
    const check = fetcher.hasAvailableSubtitles()

    await vi.advanceTimersByTimeAsync(0)
    english.mode = "disabled"
    spanish.mode = "showing"
    await vi.advanceTimersByTimeAsync(TEXT_TRACK_CUE_WAIT_TIMEOUT_MS)

    await expect(check).resolves.toBe(true)
    expect(fetcher.getSourceLanguage()).toBe("es")
  })

  it("reports no subtitles when the track the reader switches to never gets a cue", async () => {
    const english = new FakeTrack("subtitles", "English", "en", "showing")
    const spanish = new FakeTrack("subtitles", "Español", "es", "disabled")
    const check = createFetcher(videoWith(english, spanish)).hasAvailableSubtitles()

    await vi.advanceTimersByTimeAsync(0)
    english.mode = "disabled"
    spanish.mode = "showing"
    english.loadCues("hello")
    await vi.advanceTimersByTimeAsync(TEXT_TRACK_CUE_POLL_INTERVAL_MS)
    await vi.advanceTimersByTimeAsync(TEXT_TRACK_CUE_WAIT_TIMEOUT_MS)

    await expect(check).resolves.toBe(false)
  })

  it("reports no subtitles for a track that never gets a cue, or only blank ones", async () => {
    const check = createFetcher(
      videoWith(new FakeTrack("subtitles", "English", "en", "hidden")),
    ).hasAvailableSubtitles()
    await vi.advanceTimersByTimeAsync(TEXT_TRACK_CUE_WAIT_TIMEOUT_MS)
    await expect(check).resolves.toBe(false)

    const blank = new FakeTrack("subtitles", "English", "en", "hidden")
    blank.loadCues(" ")
    await expect(createFetcher(videoWith(blank)).hasAvailableSubtitles()).resolves.toBe(false)
  })

  it("keeps to the track the player shows once its captions are hidden", async () => {
    const shown = new FakeTrack("captions", "English", "en", "showing")
    shown.loadCues("hello")
    const fetcher = createFetcher(
      videoWith(shown, new FakeTrack("subtitles", "Español", "es", "disabled")),
    )

    await expect(fetcher.hasAvailableSubtitles()).resolves.toBe(true)
    fetcher.hideNativeSubtitles()

    expect(shown.mode).toBe("hidden")
    await expect(fetcher.shouldUseSameTrack()).resolves.toBe(true)
  })

  it("reuses the same track until the video changes", async () => {
    const track = new FakeTrack("subtitles", "English", "en", "showing")
    track.loadCues("hello")
    let videoId = "1"
    const fetcher = new TextTrackFetcher({
      resolveVideo: () => videoWith(track),
      getVideoId: () => videoId,
    })

    await fetcher.fetch()
    await expect(fetcher.shouldUseSameTrack()).resolves.toBe(true)

    videoId = "2"
    await expect(fetcher.shouldUseSameTrack()).resolves.toBe(false)
  })

  it("keeps hiding captions the player reveals after we hid them", () => {
    const track = new FakeTrack("subtitles", "English", "en", "disabled")
    const video = videoWith(track)
    const tracks = video.textTracks as unknown as FakeTrackList
    const fetcher = createFetcher(video)

    fetcher.hideNativeSubtitles()
    vi.advanceTimersByTime(TEXT_TRACK_NATIVE_REHIDE_DELAY_MS)

    track.mode = "showing"
    tracks.emit("change")
    expect(track.mode).toBe("hidden")

    fetcher.showNativeSubtitles()
    track.mode = "showing"
    tracks.emit("change")
    expect(track.mode).toBe("showing")
  })

  it("lets the caller exclude tracks from selection", async () => {
    const real = new FakeTrack("subtitles", "English.srt", "EN", "hidden")
    real.loadCues("hello")
    const render = new FakeTrack("captions", "render", "", "showing")
    render.loadCues("partial")

    const fetcher = new TextTrackFetcher({
      resolveVideo: () => videoWith(render, real),
      getVideoId: () => "1",
      isSourceTrack: (track) => track.label !== "render",
    })

    await expect(fetcher.fetch()).resolves.toEqual([{ text: "hello", start: 0, end: 1000 }])
  })

  it("reads the reader's pick in the player over the caller's source tracks, while it shows", async () => {
    const source = new FakeTrack("subtitles", "English", "en", "disabled")
    source.loadCues("hello")
    const translation = new FakeTrack("subtitles", "Español", "es", "showing")
    translation.loadCues("hola")
    const fetcher = new TextTrackFetcher({
      resolveVideo: () => videoWith(source, translation),
      getVideoId: () => "1",
      isSourceTrack: (track) => track.language === "en",
      isPlayerPick: (track) => track.language === "es",
    })

    await expect(fetcher.fetch()).resolves.toEqual([{ text: "hola", start: 0, end: 1000 }])

    translation.mode = "disabled"
    await expect(fetcher.shouldUseSameTrack()).resolves.toBe(false)
    await expect(fetcher.fetch()).resolves.toEqual([{ text: "hello", start: 0, end: 1000 }])
  })

  it("counts a track that gave no cues as the same track, until the reader picks another", async () => {
    const empty = new FakeTrack("subtitles", "English", "en", "showing")
    const spanish = new FakeTrack("subtitles", "Español", "es", "disabled")
    const fetcher = createFetcher(videoWith(empty, spanish))

    const load = fetcher.fetch().catch((error: unknown) => error)
    await vi.advanceTimersByTimeAsync(TEXT_TRACK_CUE_WAIT_TIMEOUT_MS)
    await expect(load).resolves.toBeInstanceOf(Error)
    await expect(fetcher.shouldUseSameTrack()).resolves.toBe(true)

    empty.mode = "disabled"
    spanish.mode = "showing"
    await expect(fetcher.shouldUseSameTrack()).resolves.toBe(false)
  })

  it("does not take a video missing for a moment for a track change", async () => {
    const track = new FakeTrack("subtitles", "English", "en", "showing")
    track.loadCues("hello")
    let video: HTMLVideoElement | null = videoWith(track)
    const fetcher = new TextTrackFetcher({ resolveVideo: () => video, getVideoId: () => "1" })
    await fetcher.fetch()

    video = null
    await expect(fetcher.shouldUseSameTrack()).resolves.toBe(true)
  })

  it("does not pass one track's cues for another whose load failed", async () => {
    const english = new FakeTrack("subtitles", "English", "en", "showing")
    english.loadCues("hello")
    const empty = new FakeTrack("subtitles", "Español", "es", "disabled")
    const fetcher = createFetcher(videoWith(english, empty))
    await fetcher.fetch()

    english.mode = "disabled"
    empty.mode = "showing"
    const load = fetcher.fetch().catch((error: unknown) => error)
    await vi.advanceTimersByTimeAsync(TEXT_TRACK_CUE_WAIT_TIMEOUT_MS)
    await load

    await expect(fetcher.shouldUseSameTrack()).resolves.toBe(false)
  })

  it("hides the track the reader switches to again after a reload cleaned up", () => {
    const english = new FakeTrack("subtitles", "English", "en", "showing")
    const spanish = new FakeTrack("subtitles", "Español", "es", "disabled")
    const video = videoWith(english, spanish)
    const tracks = video.textTracks as unknown as FakeTrackList
    const fetcher = createFetcher(video)
    fetcher.hideNativeSubtitles()

    english.mode = "disabled"
    spanish.mode = "showing"
    tracks.emit("change")
    fetcher.cleanup()
    expect(spanish.mode).toBe("showing")

    fetcher.hideNativeSubtitles()
    expect(spanish.mode).toBe("hidden")
    spanish.mode = "showing"
    tracks.emit("change")
    expect(spanish.mode).toBe("hidden")
  })

  it("leaves captions on that the reader turned on while the check found none", async () => {
    const track = new FakeTrack("subtitles", "English", "en", "disabled")
    const fetcher = createFetcher(videoWith(track))
    const check = fetcher.hasAvailableSubtitles()

    track.mode = "showing"
    await vi.advanceTimersByTimeAsync(TEXT_TRACK_CUE_WAIT_TIMEOUT_MS)
    await expect(check).resolves.toBe(false)
    fetcher.showNativeSubtitles()

    expect(track.mode).toBe("showing")
  })

  it("restores captions the reader turned on while the check loaded them", async () => {
    const track = new FakeTrack("subtitles", "English", "en", "disabled")
    const fetcher = createFetcher(videoWith(track))
    const check = fetcher.hasAvailableSubtitles()

    track.mode = "showing"
    track.loadCues("hello")
    await vi.advanceTimersByTimeAsync(TEXT_TRACK_CUE_POLL_INTERVAL_MS)
    await expect(check).resolves.toBe(true)
    fetcher.hideNativeSubtitles()
    expect(track.mode).toBe("hidden")
    fetcher.showNativeSubtitles()

    expect(track.mode).toBe("showing")
  })

  it("restores the mode the player last asked for, not the one it had first", () => {
    const track = new FakeTrack("captions", "English", "en", "showing")
    const video = videoWith(track)
    const tracks = video.textTracks as unknown as FakeTrackList
    const fetcher = createFetcher(video)

    fetcher.hideNativeSubtitles()
    track.mode = "disabled"
    tracks.emit("change")
    fetcher.showNativeSubtitles()

    expect(track.mode).toBe("disabled")
  })

  it("hides showing tracks, re-applies after the player flips them back, and restores on show", () => {
    const track = new FakeTrack("subtitles", "English", "en", "showing")
    const fetcher = createFetcher(videoWith(track))

    fetcher.hideNativeSubtitles()
    expect(track.mode).toBe("hidden")

    track.mode = "showing"
    vi.advanceTimersByTime(TEXT_TRACK_NATIVE_REHIDE_DELAY_MS)
    expect(track.mode).toBe("hidden")

    fetcher.showNativeSubtitles()
    expect(track.mode).toBe("showing")
  })

  it("rejects when the video has no subtitle tracks", async () => {
    const fetcher = createFetcher(videoWith(new FakeTrack("metadata", "", "", "hidden")))

    await expect(fetcher.hasAvailableSubtitles()).resolves.toBe(false)
    await expect(fetcher.fetch()).rejects.toThrow("subtitles.errors.noSubtitlesFound")
  })

  it("leaves a video it cannot find for the caller to report", async () => {
    await expect(createFetcher(null).hasAvailableSubtitles()).rejects.toThrow(
      "subtitles.errors.videoNotFound",
    )
  })

  describe("for a reader who wants the video's own subtitles in Traditional Chinese", () => {
    const english = () => {
      const track = new FakeTrack("subtitles", "English", "en", "showing")
      track.loadCues("Likes")
      return track
    }
    const chinese = (label: string, language: string, text: string) => {
      const track = new FakeTrack("subtitles", label, language, "disabled")
      track.loadCues(text)
      return track
    }
    const createWantingFetcher = (...tracks: FakeTrack[]) => {
      const video = videoWith(...tracks)
      return new TextTrackFetcher({
        resolveVideo: () => video,
        getVideoId: () => "1",
        isHumanMade: (track) => !track.label.includes("(auto-generated)"),
        getWantedLanguage: async () => ({
          tag: "zh-Hant",
          isLanguageOf: async (captions) => captions.includes("喜歡"),
        }),
      })
    }

    it("reads them over the track the player shows", async () => {
      const fetcher = createWantingFetcher(english(), chinese("中文", "zh-TW", "喜歡"))

      await expect(fetcher.fetch()).resolves.toMatchObject([{ text: "喜歡" }])
      await expect(fetcher.shouldUseSameTrack()).resolves.toBe(true)
    })

    it("leaves automatic ones alone", async () => {
      const automatic = chinese("中文 (auto-generated)", "zh-TW", "喜歡")

      await expect(createWantingFetcher(english(), automatic).fetch()).resolves.toMatchObject([
        { text: "Likes" },
      ])
    })

    it("leaves the ones called only zh that turn out to be Simplified", async () => {
      const fetcher = createWantingFetcher(english(), chinese("中文", "zh", "喜欢"))

      await expect(fetcher.hasAvailableSubtitles()).resolves.toBe(true)
      await expect(fetcher.fetch()).resolves.toMatchObject([{ text: "Likes" }])
      await expect(fetcher.shouldUseSameTrack()).resolves.toBe(true)
    })
  })
})
