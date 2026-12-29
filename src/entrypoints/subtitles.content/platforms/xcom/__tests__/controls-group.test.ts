// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest"
import { findXcomControlsGroup } from "../dom"
import { playerHTML, XCOM_PAGES } from "./page-fixtures"

afterEach(() => {
  document.body.replaceChildren()
})

describe.each(XCOM_PAGES)("findXcomControlsGroup on X's %s page", (page) => {
  it("finds the row of buttons under the seek slider", () => {
    document.body.innerHTML = playerHTML(page, { controls: true })

    expect(findXcomControlsGroup(document.querySelector<HTMLElement>(".player")!)).toBe(
      document.querySelector(".row"),
    )
  })

  it("finds none while the player shows only its unmute button", () => {
    document.body.innerHTML = playerHTML(page)

    expect(findXcomControlsGroup(document.querySelector<HTMLElement>(".player")!)).toBeNull()
  })
})
