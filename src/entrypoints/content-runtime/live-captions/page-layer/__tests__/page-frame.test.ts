// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { findCaptionedVideo, followCaptionedVideo, getPageFontRatio } from "../page-frame"

type Box = [left: number, top: number, width: number, height: number]

function addVideo([left, top, width, height]: Box, state: { paused?: boolean; muted?: boolean }) {
  const video = document.createElement("video")
  Object.defineProperties(video, {
    paused: { value: state.paused ?? false, configurable: true },
    ended: { value: false },
    clientWidth: { value: width },
    clientHeight: { value: height },
  })
  video.muted = state.muted ?? false
  vi.spyOn(video, "getBoundingClientRect").mockReturnValue(new DOMRect(left, top, width, height))
  document.body.append(video)
  return video
}

beforeEach(() => {
  vi.useFakeTimers()
  vi.stubGlobal("innerWidth", 2560)
  vi.stubGlobal("innerHeight", 1270)
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      disconnect() {}
    },
  )
})

afterEach(() => {
  document.body.innerHTML = ""
  vi.useRealTimers()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe("findCaptionedVideo", () => {
  it("takes the largest video that is heard", () => {
    addVideo([0, 0, 2000, 1200], { muted: true })
    addVideo([1900, 100, 400, 225], {})
    const player = addVideo([16, 68, 1800, 1013], {})
    expect(findCaptionedVideo(null)).toBe(player)
  })

  it.each<[string, Box]>([
    ["small", [0, 0, 300, 169]],
    ["scrolled away", [16, -700, 1800, 1013]],
    ["cut off where the captions would be", [16, 500, 1800, 1013]],
  ])("leaves out one that is %s", (_, box) => {
    addVideo(box, {})
    expect(findCaptionedVideo(null)).toBeNull()
  })

  it("keeps the video while it is paused, but does not start with a paused one", () => {
    const player = addVideo([16, 68, 1800, 1013], { paused: true })
    expect(findCaptionedVideo(null)).toBeNull()
    expect(findCaptionedVideo(player)).toBe(player)
  })
})

describe("getPageFontRatio", () => {
  const fontSize = (width: number, height: number, isOverVideo: boolean) =>
    getPageFontRatio({ width, height }, isOverVideo) * height * 0.03

  it("goes by the video, and by a large window only up to a limit", () => {
    expect(fontSize(1800, 1012.5, true)).toBeCloseTo(30.4, 1)
    expect(fontSize(2560, 1270, false)).toBeCloseTo(24)
  })

  it("stays readable in a tall, narrow frame", () => {
    expect(fontSize(400, 800, true)).toBeCloseTo(16)
    expect(fontSize(400, 800, false)).toBeCloseTo(16)
  })
})

describe("followCaptionedVideo", () => {
  it("lies over the video once it plays, and over the window when it is gone", () => {
    const layer = document.createElement("div")
    const onChange = vi.fn<(isOverVideo: boolean) => void>()
    const stop = followCaptionedVideo(layer, onChange)
    expect(layer.style.width).toBe("100%")

    const player = addVideo([16, 68, 1800, 1013], {})
    vi.advanceTimersByTime(1_000)
    expect(layer.style).toMatchObject({ left: "16px", top: "68px", width: "1800px" })
    expect(onChange).toHaveBeenLastCalledWith(true)

    player.remove()
    window.dispatchEvent(new Event("scroll"))
    expect(layer.style.width).toBe("100%")
    expect(onChange).toHaveBeenLastCalledWith(false)

    stop()
    expect(vi.getTimerCount()).toBe(0)
  })
})
