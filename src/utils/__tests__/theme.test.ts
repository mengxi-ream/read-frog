// @vitest-environment jsdom

import { afterEach, describe, expect, it, vi } from "vitest"
import { applyTheme } from "@/utils/theme"

const FIREFOX_ANDROID = "Mozilla/5.0 (Android 15; Mobile; rv:162.0) Gecko/162.0 Firefox/162.0"
const SAFARI_MAC =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/27.2 Safari/605.1.15"

afterEach(() => {
  vi.unstubAllGlobals()
})

function rootClassesOn(navigator: { userAgent: string; maxTouchPoints?: number }) {
  vi.stubGlobal("navigator", navigator)
  const root = document.createElement("div")
  applyTheme(root, "dark")
  applyTheme(root, "light")
  return [...root.classList].toSorted()
}

describe("applyTheme", () => {
  it("marks phones and tablets for the `touch:` variant, an iPad that says it is a Mac too", () => {
    expect(rootClassesOn({ userAgent: FIREFOX_ANDROID })).toEqual(["light", "touch"])
    expect(rootClassesOn({ userAgent: SAFARI_MAC, maxTouchPoints: 5 })).toEqual(["light", "touch"])
  })

  it("leaves a computer unmarked", () => {
    expect(rootClassesOn({ userAgent: SAFARI_MAC, maxTouchPoints: 0 })).toEqual(["light"])
  })
})
