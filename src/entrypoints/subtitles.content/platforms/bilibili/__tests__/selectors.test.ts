// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from "vitest"
import { getBilibiliConfig } from "../config"

// A bpx player, as the page's own and the recommendations' inline previews each render one.
const bpxPlayer = (videoId: string) => `
  <div class="bpx-player-container">
    <div class="bpx-player-video-area">
      <video id="${videoId}"></video>
      <div class="bpx-player-subtitle-wrap"></div>
      <div class="bpx-player-control-wrap"><div class="bpx-player-control-bottom-right"></div></div>
    </div>
  </div>`

describe("bilibili selectors", () => {
  const { selectors, controls } = getBilibiliConfig()

  beforeEach(() => {
    // A preview can come before the player in the page, as one that loaded first does.
    document.body.innerHTML = `
      <div class="pic-box"><div class="v-recommend-inline-player">${bpxPlayer("preview")}</div></div>
      <div id="bilibili-player">${bpxPlayer("watched")}</div>`
  })

  it("find the video being watched, not a recommendation's inline preview", () => {
    const watched = document.querySelector("#watched")!

    expect(document.querySelector(selectors.video)).toBe(watched)
    expect(document.querySelector(selectors.playerContainer)).toBe(watched.parentElement)
    expect(controls?.findVideoContainer?.()?.contains(watched)).toBe(true)
    expect(
      document.querySelector(selectors.controlsBar!)?.closest("#bilibili-player"),
    ).not.toBeNull()
    expect(document.querySelectorAll(selectors.nativeSubtitles!)).toHaveLength(1)
  })
})
