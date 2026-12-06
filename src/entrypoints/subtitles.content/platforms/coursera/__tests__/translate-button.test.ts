// @vitest-environment jsdom

import { afterEach, describe, expect, it, vi } from "vitest"
import { mountCourseraTranslateButton, removeCourseraTranslateButton } from "../translate-button"

vi.mock("../../../renderer/render-translate-button", () => ({
  renderSubtitlesTranslateButton: () => document.createElement("read-frog-button"),
}))
vi.mock("@/utils/react-shadow-host/create-shadow-host", () => ({
  removeReactShadowHost: (host: Element) => host.remove(),
}))

const adapter = {} as Parameters<typeof mountCourseraTranslateButton>[0]

function renderRow() {
  document.body.innerHTML = `
    <div id="row">
      <div><button aria-label="Video playback rate switcher"></button></div>
      <div id="settings"><button data-testid="videoSettingsMenuButton"></button></div>
      <div><button aria-label="Full Screen"></button></div>
    </div>`
}

afterEach(() => {
  removeCourseraTranslateButton()
  document.body.innerHTML = ""
})

describe("mountCourseraTranslateButton", () => {
  it("puts the button just before the settings button, once", () => {
    renderRow()

    mountCourseraTranslateButton(adapter)
    mountCourseraTranslateButton(adapter)

    expect(document.getElementById("settings")?.previousElementSibling?.tagName).toBe(
      "READ-FROG-BUTTON",
    )
    expect(document.querySelectorAll("read-frog-button")).toHaveLength(1)
  })

  it("puts the button back once Coursera rebuilds its controls", () => {
    renderRow()
    mountCourseraTranslateButton(adapter)

    renderRow()
    mountCourseraTranslateButton(adapter)

    expect(document.getElementById("settings")?.previousElementSibling?.tagName).toBe(
      "READ-FROG-BUTTON",
    )
    expect(document.querySelectorAll("read-frog-button")).toHaveLength(1)
  })
})
