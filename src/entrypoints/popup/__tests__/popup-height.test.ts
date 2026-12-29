// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it } from "vitest"
import { holdPopupMinHeight, releasePopupMinHeight } from "../popup-height"

function root() {
  return document.getElementById("root")!
}

beforeEach(() => {
  document.body.innerHTML = '<div id="root"></div>'
})

afterEach(() => {
  releasePopupMinHeight("simpleMode")
  releasePopupMinHeight("translationSettings")
  releasePopupMinHeight("usage")
})

describe("popup min height", () => {
  it("holds the root while an overlay is open and lets go when it closes", () => {
    holdPopupMinHeight("simpleMode", 540)
    expect(root().style.minHeight).toBe("540px")
    releasePopupMinHeight("simpleMode")
    expect(root().style.minHeight).toBe("")
  })

  it("keeps a drawer that opens while another is still sliding out at its own height", () => {
    holdPopupMinHeight("translationSettings", 380)
    holdPopupMinHeight("simpleMode", 540)
    releasePopupMinHeight("translationSettings")
    expect(root().style.minHeight).toBe("540px")
  })

  it("takes the tallest hold, and an overlay can refit its own", () => {
    holdPopupMinHeight("usage", 600)
    holdPopupMinHeight("translationSettings", 380)
    expect(root().style.minHeight).toBe("600px")
    holdPopupMinHeight("usage", 300)
    expect(root().style.minHeight).toBe("380px")
  })
})
