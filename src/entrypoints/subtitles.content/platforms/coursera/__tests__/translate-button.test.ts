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

function row(id = "settings") {
  return `
    <div class="row">
      <div><button aria-label="Video playback rate switcher"></button></div>
      <div id="${id}"><button data-testid="videoSettingsMenuButton"></button></div>
      <div><button aria-label="Full Screen"></button></div>
    </div>`
}

function renderRow() {
  document.body.innerHTML = `<div data-testid="playerContainer">${row()}</div>`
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

  it("puts the button in the player subtitles follow, not the first one on the page", () => {
    document.body.innerHTML = `
      <div data-testid="playerContainer">${row("first")}</div>
      <div data-testid="playerContainer"><video src="https://example.com/a.mp4"></video>${row("second")}</div>`

    mountCourseraTranslateButton(adapter)

    expect(document.getElementById("second")?.previousElementSibling?.tagName).toBe(
      "READ-FROG-BUTTON",
    )
    expect(document.querySelectorAll("read-frog-button")).toHaveLength(1)
  })

  it("takes the button out of the old player while the new one has no settings button yet", () => {
    document.body.innerHTML = `
      <div data-testid="playerContainer"><video src="https://example.com/a.mp4"></video>${row("first")}</div>
      <div id="next" data-testid="playerContainer"><video src="https://example.com/b.mp4"></video></div>`
    mountCourseraTranslateButton(adapter)
    expect(document.getElementById("first")?.previousElementSibling?.tagName).toBe(
      "READ-FROG-BUTTON",
    )

    const next = document.getElementById("next")!
    Object.defineProperty(next.querySelector("video"), "paused", { value: false })
    mountCourseraTranslateButton(adapter)
    expect(document.querySelectorAll("read-frog-button")).toHaveLength(0)

    next.insertAdjacentHTML("beforeend", row("second"))
    mountCourseraTranslateButton(adapter)
    expect(document.getElementById("second")?.previousElementSibling?.tagName).toBe(
      "READ-FROG-BUTTON",
    )
  })
})
