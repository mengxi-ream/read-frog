// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest"
import { setDetectedPageLanguage } from "@/utils/content/detected-page-language"
import { withPageLanguage } from "../use-read-aloud-selection"

afterEach(() => {
  setDetectedPageLanguage(undefined)
})

describe("withPageLanguage", () => {
  it("adds the page's language to text from the page on screen", () => {
    setDetectedPageLanguage({ url: window.location.href, code: "fr" })

    expect(withPageLanguage({ paragraph: "gezellig" })).toEqual({
      paragraph: "gezellig",
      pageLanguage: "fr",
    })
  })

  it("adds none to text from elsewhere, such as a book in the ebook reader", () => {
    setDetectedPageLanguage({ url: window.location.href, code: "en" })

    expect(withPageLanguage({ paragraph: "Oui, monsieur.", pageLanguage: null })).toEqual({
      paragraph: "Oui, monsieur.",
      pageLanguage: null,
    })
  })
})
