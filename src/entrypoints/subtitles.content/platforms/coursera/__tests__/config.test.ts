// @vitest-environment jsdom

import { afterEach, describe, expect, it } from "vitest"
import { getCourseraConfig } from "../config"
import { markActiveCourseraPlayer } from "../dom"

function mountPlayer({ controlsVisible }: { controlsVisible: boolean }): HTMLElement {
  const player = document.createElement("div")
  player.dataset.testid = "playerContainer"
  if (controlsVisible) player.setAttribute("data-controls-visible", "")
  return player
}

afterEach(() => {
  window.history.pushState({}, "", "/")
  document.body.innerHTML = ""
})

describe("getCourseraConfig", () => {
  it("reads the controls as shown while the player marks them so", () => {
    const { checkVisibility } = getCourseraConfig().controls!

    expect(checkVisibility(mountPlayer({ controlsVisible: true }))).toBe(true)
    expect(checkVisibility(mountPlayer({ controlsVisible: false }))).toBe(false)
  })

  it("names a lab's downloads by the lab item, without the number of its video", () => {
    window.history.pushState({}, "", "/learn/course/ungradedLab/lab-id/name/lab")
    const player = mountPlayer({ controlsVisible: true })
    player.innerHTML = `<video src="https://example.com/a.mp4"></video>`
    document.body.append(player)
    markActiveCourseraPlayer()
    const { getVideoId, getDownloadVideoId } = getCourseraConfig()

    expect(getVideoId?.()).toMatch(/^course\/lab-id\/\d+$/)
    expect(getDownloadVideoId?.()).toBe("course/lab-id")
  })
})
