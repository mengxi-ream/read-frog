// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest"
import { getCurrentPageLanguage, setDetectedPageLanguage } from "../detected-page-language"

afterEach(() => {
  setDetectedPageLanguage(undefined)
  window.history.replaceState(null, "", "/")
})

describe("getCurrentPageLanguage", () => {
  it("keeps the page's language through a hash or query change, which keeps the page", () => {
    window.history.replaceState(null, "", "/wiki/Gezelligheid")
    setDetectedPageLanguage({ url: window.location.href, code: "de" })

    window.history.replaceState(null, "", "/wiki/Gezelligheid#Etymologie")
    expect(getCurrentPageLanguage()).toBe("de")
    window.history.replaceState(null, "", "/wiki/Gezelligheid?oldid=1")
    expect(getCurrentPageLanguage()).toBe("de")
  })

  it("knows no language for another page, nor for one detected as none", () => {
    window.history.replaceState(null, "", "/wiki/Gezelligheid")
    setDetectedPageLanguage({ url: window.location.href, code: "de" })
    window.history.replaceState(null, "", "/wiki/Hygge")
    expect(getCurrentPageLanguage()).toBeNull()

    setDetectedPageLanguage({ url: window.location.href, code: "und" })
    expect(getCurrentPageLanguage()).toBeNull()
  })
})
