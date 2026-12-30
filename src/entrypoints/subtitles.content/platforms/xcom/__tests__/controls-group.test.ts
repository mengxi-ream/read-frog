// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest"
import { XCOM_CONTROLS_CONTAINER_SELECTOR } from "@/utils/constants/subtitles"
import { findXcomControlsGroup } from "../dom"
import { ensureXcomOverlayEntryPoint } from "../overlay-entry"
import { playerHTML, XCOM_PAGES } from "./page-fixtures"

const getPlayer = () => document.querySelector<HTMLElement>(".player")!
const getMarkedRow = () => document.querySelector(XCOM_CONTROLS_CONTAINER_SELECTOR)

afterEach(() => {
  document.body.replaceChildren()
})

describe.each(XCOM_PAGES)("the controls row on X's %s page", (page) => {
  it("is the row of buttons under the seek slider", () => {
    document.body.innerHTML = playerHTML(page, { controls: true })

    expect(findXcomControlsGroup(getPlayer())).toBe(document.querySelector(".row"))
  })

  it("is let go once the controls are hidden", () => {
    document.body.innerHTML = playerHTML(page, { controls: true })
    ensureXcomOverlayEntryPoint(getPlayer())
    expect(getMarkedRow()).not.toBeNull()

    for (const slider of document.querySelectorAll("[role='slider']")) {
      slider.remove()
    }
    ensureXcomOverlayEntryPoint(getPlayer())

    expect(getMarkedRow()).toBeNull()
  })

  it("is not there while the player shows only its preview", () => {
    document.body.innerHTML = playerHTML(page)

    expect(findXcomControlsGroup(getPlayer())).toBeNull()
  })
})

describe("the controls row while the old page's volume slider is open, which takes the seek slider away", () => {
  it("stays the same, so that our button does not move the volume button", () => {
    document.body.innerHTML = playerHTML("old", { controls: true })
    ensureXcomOverlayEntryPoint(getPlayer())

    document.querySelector(".line")!.remove()
    ensureXcomOverlayEntryPoint(getPlayer())

    expect(getMarkedRow()).toBe(document.querySelector(".row"))
  })

  it("is not mistaken for the control beside the volume when it was not found before", () => {
    document.body.innerHTML = playerHTML("old", { controls: true })
    document.querySelector(".line")!.remove()

    expect(findXcomControlsGroup(getPlayer())).toBeNull()
  })
})
