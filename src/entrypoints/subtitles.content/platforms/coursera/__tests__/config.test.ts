// @vitest-environment jsdom

import { describe, expect, it } from "vitest"
import { getCourseraConfig } from "../config"

function mountPlayer({ controlsVisible }: { controlsVisible: boolean }): HTMLElement {
  const player = document.createElement("div")
  player.dataset.testid = "playerContainer"
  if (controlsVisible) player.setAttribute("data-controls-visible", "")
  return player
}

describe("getCourseraConfig", () => {
  it("reads the controls as shown while the player marks them so", () => {
    const { checkVisibility } = getCourseraConfig().controls!

    expect(checkVisibility(mountPlayer({ controlsVisible: true }))).toBe(true)
    expect(checkVisibility(mountPlayer({ controlsVisible: false }))).toBe(false)
  })
})
