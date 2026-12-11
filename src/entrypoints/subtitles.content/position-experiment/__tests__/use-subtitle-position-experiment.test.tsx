// @vitest-environment jsdom
import type { ExperimentVariant } from "@/types/analytics"
import { act, renderHook } from "@testing-library/react"
import { Provider } from "jotai"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { DEFAULT_CONFIG } from "@/utils/constants/config"
import {
  adPlayingAtom,
  currentVideoIdAtom,
  sourceTrackAtom,
  subtitlesPositionAtom,
  subtitlesStore,
  subtitlesVisibleAtom,
} from "../../atoms"
import { subtitlesHoveredAtom, wordLookupAtom } from "../../learning/atoms"
import { SubtitlesUIContext } from "../../ui/subtitles-ui-context"
import { shownControlsHeightAtom, subtitlePositionSessionAtom } from "../atoms"
import { countSubtitleUse } from "../stats"
import { ARM_WAIT_MS, useSubtitlePositionExperiment } from "../use-subtitle-position-experiment"

vi.mock("@/utils/atoms/config", async () => {
  const { atom } = await import("jotai")
  return { configFieldsAtomMap: { videoSubtitles: atom(DEFAULT_CONFIG.videoSubtitles) } }
})

const background = vi.hoisted(() => ({
  arm: "test" as ExperimentVariant | null | Promise<ExperimentVariant | null>,
  sendMessage: vi.fn<(type: string, data?: unknown) => Promise<unknown>>(),
}))

vi.mock("@/utils/message", () => ({
  sendMessage: (type: string, data?: unknown) => background.sendMessage(type, data),
}))

function sent(type: string) {
  return background.sendMessage.mock.calls.filter(([sentType]) => sentType === type)
}

const video = document.createElement("video")

function renderExperiment(ui: { subtitlePositionExperiment?: boolean } = {}) {
  return renderHook(() => useSubtitlePositionExperiment(), {
    wrapper: ({ children }) => (
      <Provider store={subtitlesStore}>
        <SubtitlesUIContext
          value={
            {
              subtitlePositionExperiment: true,
              getVideoElement: () => video,
              ...ui,
            } as React.ContextType<typeof SubtitlesUIContext>
          }
        >
          {children}
        </SubtitlesUIContext>
      </Provider>
    ),
  })
}

/** Subtitles on for `videoId`, with a line up when `showing`. */
function subtitlesOn(videoId: string, { showing = false } = {}) {
  act(() => {
    subtitlesStore.set(currentVideoIdAtom, videoId)
    subtitlesStore.set(sourceTrackAtom, showing ? [{ start: 0, end: 60_000, text: "a line" }] : [])
    subtitlesStore.set(subtitlesVisibleAtom, true)
  })
}

async function settle() {
  await act(async () => {
    await Promise.resolve()
  })
}

beforeEach(() => {
  background.arm = "test"
  background.sendMessage.mockReset()
  background.sendMessage.mockImplementation(async (type) =>
    type === "getSubtitlePositionVariant" ? background.arm : undefined,
  )
  subtitlesStore.set(subtitlePositionSessionAtom, null)
  subtitlesStore.set(shownControlsHeightAtom, null)
  subtitlesStore.set(subtitlesVisibleAtom, false)
  subtitlesStore.set(currentVideoIdAtom, null)
  subtitlesStore.set(sourceTrackAtom, [])
  subtitlesStore.set(subtitlesPositionAtom, { anchor: "bottom", percent: 10 })
  subtitlesStore.set(wordLookupAtom, null)
  subtitlesStore.set(subtitlesHoveredAtom, false)
  subtitlesStore.set(adPlayingAtom, false)
  document.body.append(video)
})

afterEach(() => {
  vi.useRealTimers()
  document.body.replaceChildren()
})

describe("useSubtitlePositionExperiment", () => {
  it("asks for the arm once per video, when its subtitles first come on", async () => {
    renderExperiment()
    expect(sent("getSubtitlePositionVariant")).toHaveLength(0)

    subtitlesOn("video-1")
    await settle()
    expect(subtitlesStore.get(subtitlePositionSessionAtom)).toMatchObject({
      videoId: "video-1",
      settled: true,
      variant: "test",
    })

    // Off and on again in the same video: same arm, no new question.
    act(() => subtitlesStore.set(subtitlesVisibleAtom, false))
    subtitlesOn("video-1")
    await settle()
    expect(sent("getSubtitlePositionVariant")).toHaveLength(1)

    subtitlesOn("video-2")
    await settle()
    expect(sent("getSubtitlePositionVariant")).toHaveLength(2)
  })

  it("asks nothing for a player the experiment doesn't cover", async () => {
    renderExperiment({ subtitlePositionExperiment: false })
    subtitlesOn("video-1")
    await settle()

    expect(sent("getSubtitlePositionVariant")).toHaveLength(0)
    expect(subtitlesStore.get(subtitlePositionSessionAtom)).toMatchObject({ variant: null })
  })

  it("asks nothing for subtitles in the upper half, and keeps the video out if they move down", async () => {
    subtitlesStore.set(subtitlesPositionAtom, { anchor: "top", percent: 10 })
    renderExperiment()
    subtitlesOn("video-1", { showing: true })
    await settle()
    act(() => subtitlesStore.set(subtitlesPositionAtom, { anchor: "bottom", percent: 10 }))
    await settle()

    expect(sent("getSubtitlePositionVariant")).toHaveLength(0)
    expect(sent("reportSubtitlePositionExposure")).toHaveLength(0)
  })

  it("goes on as before, uncounted, when the arm doesn't come in time", async () => {
    vi.useFakeTimers()
    let answer: (arm: ExperimentVariant | null) => void = () => {}
    background.arm = new Promise((resolve) => {
      answer = resolve
    })
    renderExperiment()
    subtitlesOn("video-1", { showing: true })

    await act(async () => {
      await vi.advanceTimersByTimeAsync(ARM_WAIT_MS)
    })
    act(() => answer("control"))
    await settle()

    expect(subtitlesStore.get(subtitlePositionSessionAtom)).toMatchObject({
      settled: true,
      variant: null,
    })
    expect(sent("reportSubtitlePositionExposure")).toHaveLength(0)
  })

  it("is exposed once the control arm's subtitles show", async () => {
    background.arm = "control"
    subtitlesStore.set(shownControlsHeightAtom, 59)
    renderExperiment()
    subtitlesOn("video-1")
    await settle()
    expect(sent("reportSubtitlePositionExposure")).toHaveLength(0)

    subtitlesOn("video-1", { showing: true })
    await settle()
    expect(sent("reportSubtitlePositionExposure")).toHaveLength(1)
    expect(subtitlesStore.get(subtitlePositionSessionAtom)?.exposed).toBe(true)
  })

  // The test arm places its subtitles as control does until it knows the controls' height,
  // so neither arm counts as shown before then: both count the same stretches of viewing.
  for (const variant of ["control", "test"] as const) {
    it(`waits for the controls' height before the ${variant} arm counts as shown`, async () => {
      background.arm = variant
      renderExperiment()
      subtitlesOn("video-1", { showing: true })
      await settle()
      expect(sent("reportSubtitlePositionExposure")).toHaveLength(0)

      act(() => subtitlesStore.set(shownControlsHeightAtom, 59))
      await settle()
      expect(sent("reportSubtitlePositionExposure")).toHaveLength(1)
    })
  }

  it("counts nothing before the exposure, and the video's use after it", async () => {
    background.arm = null
    const { unmount } = renderExperiment()
    subtitlesOn("video-1", { showing: true })
    await settle()
    act(() => subtitlesStore.set(wordLookupAtom, { cueStart: 0, index: 0 }))
    countSubtitleUse("drags")

    background.arm = "control"
    act(() => subtitlesStore.set(shownControlsHeightAtom, 59))
    subtitlesOn("video-2", { showing: true })
    await settle()
    expect(sent("reportSubtitlePositionExposure")).toHaveLength(1)

    act(() => subtitlesStore.set(wordLookupAtom, { cueStart: 0, index: 1 }))
    // The same word again, then closed: neither is a new lookup.
    act(() => subtitlesStore.set(wordLookupAtom, { cueStart: 0, index: 1 }))
    act(() => subtitlesStore.set(wordLookupAtom, null))
    act(() => subtitlesStore.set(wordLookupAtom, { cueStart: 0, index: 2 }))
    act(() => subtitlesStore.set(wordLookupAtom, null))

    // Paused and played straight away: counted. Paused while held by the pointer: ours.
    video.dispatchEvent(new Event("pause"))
    video.dispatchEvent(new Event("play"))
    act(() => subtitlesStore.set(subtitlesHoveredAtom, true))
    video.dispatchEvent(new Event("pause"))
    video.dispatchEvent(new Event("play"))
    act(() => subtitlesStore.set(subtitlesHoveredAtom, false))
    countSubtitleUse("turned_off")
    // A seek from the progress bar pauses, seeks and plays: moving through the video.
    video.dispatchEvent(new Event("pause"))
    video.dispatchEvent(new Event("seeking"))
    video.dispatchEvent(new Event("play"))
    // Played again as an ad starts: not the reader's.
    video.dispatchEvent(new Event("pause"))
    act(() => subtitlesStore.set(adPlayingAtom, true))
    video.dispatchEvent(new Event("play"))
    act(() => subtitlesStore.set(adPlayingAtom, false))
    // With our subtitles off there is no word to miss.
    act(() => subtitlesStore.set(subtitlesVisibleAtom, false))
    video.dispatchEvent(new Event("pause"))
    video.dispatchEvent(new Event("play"))

    unmount()
    expect(sent("recordSubtitleDailyStats")).toEqual([
      ["recordSubtitleDailyStats", { word_lookups: 2, quick_pause_resume: 1, turned_off: 1 }],
    ])
  })
})
