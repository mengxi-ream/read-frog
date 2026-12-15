// @vitest-environment jsdom

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import {
  COURSERA_ACTIVE_PLAYER_ATTRIBUTE,
  COURSERA_ACTIVE_PLAYER_SELECTOR,
  COURSERA_VIDEO_SWAP_GRACE_MS,
} from "@/utils/constants/subtitles"
import { getCourseraVideoItemId, markActiveCourseraPlayer } from "../video-id"

function addPlayer({ source }: { source?: string | null } = {}): HTMLElement {
  const player = document.createElement("div")
  player.dataset.testid = "playerContainer"
  if (source !== undefined) player.append(createVideo(source))
  document.body.append(player)
  return player
}

function createVideo(source: string | null): HTMLVideoElement {
  const video = document.createElement("video")
  if (source) video.innerHTML = `<source src="${source}">`
  return video
}

function play(player: HTMLElement, playing = true) {
  Object.defineProperty(player.querySelector("video"), "paused", {
    value: !playing,
    configurable: true,
  })
}

function marked() {
  return [...document.querySelectorAll(COURSERA_ACTIVE_PLAYER_SELECTOR)]
}

beforeEach(() => {
  vi.useFakeTimers()
  window.history.pushState({}, "", "/learn/course/ungradedLab/lab-id/name/lab")
  document.body.innerHTML = ""
})

afterEach(() => {
  vi.useRealTimers()
})

describe("markActiveCourseraPlayer", () => {
  it("marks the first player whose video has a source", () => {
    addPlayer()
    addPlayer({ source: null })
    const withSource = addPlayer({ source: "https://example.com/a.mp4" })

    expect(markActiveCourseraPlayer()).toBe(withSource)
    expect(marked()).toEqual([withSource])
    expect(getCourseraVideoItemId()).toMatch(/^course\/lab-id\/\d+$/)
  })

  it("does not hold on to a player picked before any video had a source", () => {
    const first = addPlayer()
    const second = addPlayer()
    expect(markActiveCourseraPlayer()).toBe(first)

    second.append(createVideo("https://example.com/b.mp4"))

    expect(markActiveCourseraPlayer()).toBe(second)
  })

  it("moves to the player that starts playing, even while the marked one plays on", () => {
    const first = addPlayer({ source: "https://example.com/a.mp4" })
    const second = addPlayer({ source: "https://example.com/b.mp4" })
    play(first)
    expect(markActiveCourseraPlayer()).toBe(first)

    play(second)
    expect(markActiveCourseraPlayer()).toBe(second)
    expect(markActiveCourseraPlayer()).toBe(second)

    play(second, false)
    expect(markActiveCourseraPlayer()).toBe(second)
    expect(marked()).toEqual([second])
  })

  it("keeps the player it follows while Coursera swaps that player's video", () => {
    const first = addPlayer({ source: "https://example.com/a.mp4" })
    addPlayer({ source: "https://example.com/b.mp4" })
    markActiveCourseraPlayer()

    first.querySelector("video")!.remove()
    expect(markActiveCourseraPlayer()).toBe(first)
    vi.advanceTimersByTime(COURSERA_VIDEO_SWAP_GRACE_MS)
    expect(markActiveCourseraPlayer()).toBe(first)

    first.append(createVideo("https://example.com/a2.mp4"))
    expect(markActiveCourseraPlayer()).toBe(first)
    expect(marked()).toEqual([first])
  })

  it("gives way to a player with a video once the one it follows stays empty past a swap", () => {
    const first = addPlayer({ source: "https://example.com/a.mp4" })
    const second = addPlayer({ source: "https://example.com/b.mp4" })
    markActiveCourseraPlayer()

    first.querySelector("video")!.remove()
    expect(markActiveCourseraPlayer()).toBe(first)
    vi.advanceTimersByTime(COURSERA_VIDEO_SWAP_GRACE_MS + 1)
    expect(markActiveCourseraPlayer()).toBe(second)

    first.append(createVideo("https://example.com/a2.mp4"))
    expect(markActiveCourseraPlayer()).toBe(second)
  })

  it("follows a player that starts playing before its video has a source", () => {
    addPlayer({ source: "https://example.com/a.mp4" })
    const second = addPlayer({ source: null })
    markActiveCourseraPlayer()

    play(second)
    expect(markActiveCourseraPlayer()).toBe(second)
    expect(markActiveCourseraPlayer()).toBe(second)

    second.querySelector("video")!.setAttribute("src", "https://example.com/b.mp4")
    expect(markActiveCourseraPlayer()).toBe(second)
    expect(marked()).toEqual([second])
  })

  it("finds the player Coursera put in place of the marked one, without waiting for a check", () => {
    const first = addPlayer({ source: "https://example.com/a.mp4" })
    markActiveCourseraPlayer()
    const firstId = getCourseraVideoItemId()

    const replacement = addPlayer({ source: "https://example.com/b.mp4" })
    first.remove()

    const id = getCourseraVideoItemId()
    expect(id).toMatch(/^course\/lab-id\/\d+$/)
    expect(id).not.toBe(firstId)
    expect(marked()).toEqual([replacement])
  })

  it("takes the mark off an element that is no longer a player", () => {
    const first = addPlayer({ source: "https://example.com/a.mp4" })
    const second = addPlayer({ source: "https://example.com/b.mp4" })
    markActiveCourseraPlayer()

    delete first.dataset.testid

    expect(markActiveCourseraPlayer()).toBe(second)
    expect(marked()).toEqual([second])
  })

  // Chat's transcript reader runs this in a bundle of its own, with nothing followed yet.
  it("keeps to the player already marked when it follows none yet", async () => {
    addPlayer({ source: "https://example.com/a.mp4" })
    const watched = addPlayer({ source: "https://example.com/b.mp4" })
    watched.setAttribute(COURSERA_ACTIVE_PLAYER_ATTRIBUTE, "")
    vi.resetModules()
    const fresh = await import("../video-id")
    expect(fresh.markActiveCourseraPlayer()).toBe(watched)
    expect(marked()).toEqual([watched])
  })

  it("marks a lecture's only player before its video arrives, and names the lecture", () => {
    window.history.pushState({}, "", "/learn/course/lecture/abc/name")
    const player = addPlayer()

    expect(markActiveCourseraPlayer()).toBe(player)
    expect(getCourseraVideoItemId()).toBe("course/abc")
  })
})

describe("getCourseraVideoItemId on a lab", () => {
  it("waits for the active player's video to have a source", () => {
    const player = addPlayer({ source: null })
    expect(getCourseraVideoItemId()).toBeNull()

    player.querySelector("video")!.innerHTML = `<source src="https://example.com/a.mp4">`
    expect(getCourseraVideoItemId()).toMatch(/^course\/lab-id\/\d+$/)
  })

  it("keeps a video's id when its source changes, and gives a new video a new one", () => {
    const player = addPlayer({ source: "https://example.com/a.mp4?token=one" })
    const first = getCourseraVideoItemId()

    const video = player.querySelector("video")!
    video.querySelector("source")!.setAttribute("src", "https://example.com/a.mp4?token=two")
    expect(getCourseraVideoItemId()).toBe(first)
    video.innerHTML = ""
    expect(getCourseraVideoItemId()).toBe(first)

    video.replaceWith(createVideo(null))
    expect(getCourseraVideoItemId()).toBeNull()
    player.querySelector("video")!.setAttribute("src", "https://example.com/a.mp4?token=two")
    expect(getCourseraVideoItemId()).not.toBe(first)
  })
})
