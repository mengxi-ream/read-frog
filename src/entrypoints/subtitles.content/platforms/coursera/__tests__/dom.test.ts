// @vitest-environment jsdom

import { beforeEach, describe, expect, it } from "vitest"
import { COURSERA_ACTIVE_PLAYER_SELECTOR } from "@/utils/constants/subtitles"
import { getCourseraVideoItemId } from "@/utils/subtitles/video-id"
import { markActiveCourseraPlayer } from "../dom"

function addPlayer({ source }: { source?: string | null } = {}): HTMLElement {
  const player = document.createElement("div")
  player.dataset.testid = "playerContainer"
  if (source !== undefined) {
    const video = document.createElement("video")
    if (source) video.innerHTML = `<source src="${source}">`
    player.append(video)
  }
  document.body.append(player)
  return player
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
  window.history.pushState({}, "", "/learn/course/ungradedLab/lab-id/name/lab")
  document.body.innerHTML = ""
})

describe("markActiveCourseraPlayer", () => {
  it("marks the first player that holds a video", () => {
    addPlayer()
    const withVideo = addPlayer({ source: "https://example.com/a.mp4" })

    markActiveCourseraPlayer()

    expect(marked()).toEqual([withVideo])
    expect(getCourseraVideoItemId()).toMatch(/^course\/lab-id\/\d+$/)
  })

  it("moves the mark to the player that plays, and keeps it there after it pauses", () => {
    const first = addPlayer({ source: "https://example.com/a.mp4" })
    const second = addPlayer({ source: "https://example.com/b.mp4" })
    markActiveCourseraPlayer()
    expect(marked()).toEqual([first])

    play(second)
    markActiveCourseraPlayer()
    expect(marked()).toEqual([second])

    play(second, false)
    markActiveCourseraPlayer()
    expect(marked()).toEqual([second])

    play(first)
    markActiveCourseraPlayer()
    expect(marked()).toEqual([first])
  })

  it("keeps the marked player while it plays, even if another plays too", () => {
    const first = addPlayer({ source: "https://example.com/a.mp4" })
    const second = addPlayer({ source: "https://example.com/b.mp4" })
    play(second)
    markActiveCourseraPlayer()

    play(first)
    markActiveCourseraPlayer()

    expect(marked()).toEqual([second])
  })

  it("marks a lecture's only player before its video arrives, and names the lecture", () => {
    window.history.pushState({}, "", "/learn/course/lecture/abc/name")
    const player = addPlayer()

    markActiveCourseraPlayer()

    expect(marked()).toEqual([player])
    expect(getCourseraVideoItemId()).toBe("course/abc")
  })
})

describe("getCourseraVideoItemId on a lab", () => {
  it("waits for the marked player's video to have a source", () => {
    const player = addPlayer({ source: null })
    markActiveCourseraPlayer()
    expect(getCourseraVideoItemId()).toBeNull()

    player.querySelector("video")!.innerHTML = `<source src="https://example.com/a.mp4">`
    expect(getCourseraVideoItemId()).toMatch(/^course\/lab-id\/\d+$/)
  })

  it("keeps a video's id when its source changes, and gives a new video a new one", () => {
    const player = addPlayer({ source: "https://example.com/a.mp4?token=one" })
    markActiveCourseraPlayer()
    const first = getCourseraVideoItemId()

    const video = player.querySelector("video")!
    video.querySelector("source")!.setAttribute("src", "https://example.com/a.mp4?token=two")
    expect(getCourseraVideoItemId()).toBe(first)
    video.innerHTML = ""
    expect(getCourseraVideoItemId()).toBe(first)

    video.replaceWith(document.createElement("video"))
    expect(getCourseraVideoItemId()).toBeNull()
    player.querySelector("video")!.setAttribute("src", "https://example.com/a.mp4?token=two")
    expect(getCourseraVideoItemId()).not.toBe(first)
  })
})
