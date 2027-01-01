// @vitest-environment jsdom
import type { SubtitlesPlatform } from "@/types/config/subtitles"
import { act, renderHook } from "@testing-library/react"
import { Provider } from "jotai"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { aiSubtitlesWaitAtom, subtitlesStore } from "../../atoms"
import { useAiSubtitlesWaitMessage } from "../use-ai-subtitles-wait-message"

// The setup file's `t` drops substitutions; these tests need the number that goes in.
vi.mock("@/utils/i18n", () => ({
  i18n: {
    t: (key: string, substitutions?: unknown[]) =>
      substitutions ? `${key}(${substitutions.join(",")})` : key,
  },
}))

// The player's video, whose length the test sets as a page would, with durationchange.
const video = document.createElement("video")
let videoDurationSec = Number.NaN
Object.defineProperty(video, "duration", { get: () => videoDurationSec })
function setVideoDuration(durationSec: number) {
  act(() => {
    videoDurationSec = durationSec
    video.dispatchEvent(new Event("durationchange"))
  })
}

const ui = vi.hoisted(() => ({
  platform: "youtube" as SubtitlesPlatform,
  getVideoElement: (): HTMLVideoElement | null => null,
}))
ui.getVideoElement = () => video
vi.mock("../subtitles-ui-context", () => ({ useSubtitlesUI: () => ui }))

const MINUTE = 60

function renderWaitMessage(initiallyLoading = true) {
  return renderHook(({ loading }) => useAiSubtitlesWaitMessage(loading), {
    initialProps: { loading: initiallyLoading },
    wrapper: ({ children }) => <Provider store={subtitlesStore}>{children}</Provider>,
  })
}

function startWait(durationSec: number) {
  videoDurationSec = durationSec
  act(() => {
    subtitlesStore.set(aiSubtitlesWaitAtom, { videoId: "frog", startedAt: Date.now() })
  })
}

async function advance(seconds: number) {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(seconds * 1000)
  })
}

describe("useAiSubtitlesWaitMessage", () => {
  beforeEach(() => {
    vi.useFakeTimers()
    ui.platform = "youtube"
  })

  afterEach(() => {
    act(() => {
      subtitlesStore.set(aiSubtitlesWaitAtom, null)
    })
    vi.useRealTimers()
  })

  it("counts a 20-min YouTube video down, then owns up to running late", async () => {
    const { result } = renderWaitMessage()
    startWait(20 * MINUTE)
    await advance(0)
    expect(result.current).toBe("subtitles.aiSubtitlesWait.aboutMinutes(2)")

    await advance(30)
    expect(result.current).toBe("subtitles.aiSubtitlesWait.aboutMinutes(1)")

    await advance(40)
    expect(result.current).toBe("subtitles.aiSubtitlesWait.aboutSeconds(45)")

    await advance(30)
    expect(result.current).toBe("subtitles.aiSubtitlesWait.almostReady")

    await advance(20)
    expect(result.current).toBe("subtitles.aiSubtitlesWait.longerThanUsual")
  })

  it("gives no number for a short X clip", async () => {
    ui.platform = "xcom"
    const { result } = renderWaitMessage()
    startWait(MINUTE)
    await advance(0)
    expect(result.current).toBe("subtitles.loadingAiSubtitles")
  })

  it("leaves the message to the scheduler when nothing is transcribed or the player is not loading", async () => {
    const { result, rerender } = renderWaitMessage(false)
    startWait(20 * MINUTE)
    await advance(0)
    expect(result.current).toBeUndefined()

    rerender({ loading: true })
    await advance(0)
    expect(result.current).toBe("subtitles.aiSubtitlesWait.aboutMinutes(2)")

    act(() => {
      subtitlesStore.set(aiSubtitlesWaitAtom, null)
    })
    expect(result.current).toBeUndefined()
  })

  it("counts from the video's own length once an ad the request was made during is over", async () => {
    const { result, rerender } = renderWaitMessage(false)
    // Asked during a 15 s pre-roll: the video element has the ad's length, and the player shows no message.
    startWait(15)
    await advance(0)
    expect(result.current).toBeUndefined()

    setVideoDuration(60 * MINUTE)
    rerender({ loading: true })
    await advance(0)
    // 27.5 + 4.25 × 60 = 282.5 s, not the ~30 s a 15 s video would get.
    expect(result.current).toBe("subtitles.aiSubtitlesWait.aboutMinutes(5)")
  })

  it("follows the length when it changes during the wait", async () => {
    const { result } = renderWaitMessage()
    startWait(15)
    await advance(0)
    expect(result.current).toBe("subtitles.aiSubtitlesWait.aboutSeconds(30)")

    setVideoDuration(20 * MINUTE)
    expect(result.current).toBe("subtitles.aiSubtitlesWait.aboutMinutes(2)")
  })

  it("has no estimate for a live stream", async () => {
    const { result } = renderWaitMessage()
    startWait(Number.POSITIVE_INFINITY)
    await advance(0)
    expect(result.current).toBeUndefined()
  })
})
