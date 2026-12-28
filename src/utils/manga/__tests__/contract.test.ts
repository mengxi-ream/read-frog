import { MangaTranslatePageInputSchema } from "@read-frog/api-contract"
import { LANGUAGE_TAGS } from "@read-frog/definitions"
import { describe, expect, it } from "vitest"

describe("a page's request", () => {
  // The extension sends `language.targetCode` as it is.
  it("names every target language the config can hold in a form the server takes", () => {
    const targetLanguage = MangaTranslatePageInputSchema.shape.targetLanguage
    const refused = LANGUAGE_TAGS.filter((tag) => !targetLanguage.safeParse(tag).success)
    expect(LANGUAGE_TAGS.length).toBeGreaterThan(50)
    expect(refused).toEqual([])
  })
})
