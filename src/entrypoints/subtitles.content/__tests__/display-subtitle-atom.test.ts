import { afterEach, describe, expect, it } from "vitest"
import { configAtom } from "@/utils/atoms/config"
import { DEFAULT_CONFIG } from "@/utils/constants/config"
import {
  adPlayingAtom,
  currentSubtitleAtom,
  displaySubtitleAtom,
  subtitlesShowContentAtom,
  subtitlesShowStateAtom,
  subtitlesStateAtom,
  subtitlesStore,
  subtitlesVisibleAtom,
  videoLoadingAtom,
} from "../atoms"

describe("displaySubtitleAtom", () => {
  afterEach(() => {
    subtitlesStore.set(adPlayingAtom, false)
    subtitlesStore.set(videoLoadingAtom, false)
    subtitlesStore.set(currentSubtitleAtom, null)
    subtitlesStore.set(subtitlesStateAtom, null)
    subtitlesStore.set(subtitlesVisibleAtom, false)
    subtitlesStore.set(configAtom, DEFAULT_CONFIG)
  })

  it("shows nothing while the video loads new media", () => {
    subtitlesStore.set(currentSubtitleAtom, { text: "old part", start: 0, end: 1000 })
    subtitlesStore.set(videoLoadingAtom, true)

    expect(subtitlesStore.get(displaySubtitleAtom)).toBeNull()
  })

  it("shows that a line with no translation is loading in translation-only mode", () => {
    subtitlesStore.set(configAtom, {
      ...DEFAULT_CONFIG,
      videoSubtitles: {
        ...DEFAULT_CONFIG.videoSubtitles,
        style: {
          ...DEFAULT_CONFIG.videoSubtitles.style,
          displayMode: "translationOnly",
        },
      },
    })
    subtitlesStore.set(subtitlesStateAtom, { state: "loading" })
    subtitlesStore.set(subtitlesVisibleAtom, true)
    subtitlesStore.set(currentSubtitleAtom, { text: "hello", start: 0, end: 1000 })

    expect(subtitlesStore.get(subtitlesShowContentAtom)).toBe(false)
    expect(subtitlesStore.get(subtitlesShowStateAtom)).toBe("loading")
  })

  it("hides main-video captions while an ad is playing", () => {
    subtitlesStore.set(subtitlesVisibleAtom, true)
    subtitlesStore.set(currentSubtitleAtom, {
      text: "hello",
      start: 0,
      end: 1000,
      translation: "你好",
    })
    subtitlesStore.set(adPlayingAtom, true)

    expect(subtitlesStore.get(displaySubtitleAtom)).toBeNull()
    expect(subtitlesStore.get(subtitlesShowContentAtom)).toBe(false)
    // User toggle intent stays on.
    expect(subtitlesStore.get(subtitlesVisibleAtom)).toBe(true)
  })

  it("hides the captions while an error that stops translation stays up", () => {
    subtitlesStore.set(subtitlesVisibleAtom, true)
    subtitlesStore.set(currentSubtitleAtom, {
      text: "hello",
      start: 0,
      end: 1000,
      translation: "你好",
    })
    subtitlesStore.set(subtitlesStateAtom, {
      state: "error",
      message: "Insufficient Balance",
      persistent: true,
    })

    // Not even a line the AI already translated.
    expect(subtitlesStore.get(subtitlesShowContentAtom)).toBe(false)
    expect(subtitlesStore.get(subtitlesShowStateAtom)).toBe("error")
  })
})
