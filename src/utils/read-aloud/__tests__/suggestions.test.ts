import type { ReadAloudSuggestionSources } from "../suggestions"
import { describe, expect, it } from "vitest"
import { getReadAloudSuggestions, rankByFrequency } from "../suggestions"

// Long enough for basic detection to name its language.
const ENGLISH_PARAGRAPH =
  "Ask anyone in Amsterdam what makes a brown café special and you will hear the same word. It covers the warm light, the worn wooden tables and the regulars who have sat at the same bar for decades, talking over a beer."

function sources(overrides: Partial<ReadAloudSuggestionSources> = {}): ReadAloudSuggestionSources {
  return {
    recentPicks: [],
    origin: {},
    recentPageLanguages: [],
    targetLanguage: "zh-Hans",
    sourceLanguage: "auto",
    interfaceLanguage: null,
    ...overrides,
  }
}

const noPick = { auto: null, picked: null }

describe("rankByFrequency", () => {
  it("puts the most frequent first, and the most recent between equals", () => {
    expect(rankByFrequency(["de", "nl", "de", "fr", "nl", "it"])).toEqual(["nl", "de", "it", "fr"])
  })
})

describe("getReadAloudSuggestions", () => {
  it("takes recent picks first, then the languages around the text, then the reader's own", () => {
    expect(
      getReadAloudSuggestions("gezellig", noPick, {
        ...sources({
          recentPicks: ["nl"],
          origin: { paragraph: ENGLISH_PARAGRAPH, pageLanguage: "fr" },
          recentPageLanguages: ["de"],
          targetLanguage: "es",
        }),
      }),
    ).toEqual(["nl", "en", "fr"])

    expect(
      getReadAloudSuggestions(
        "gezellig",
        noPick,
        sources({
          recentPageLanguages: ["it", "de", "de"],
          targetLanguage: "es",
          sourceLanguage: "pt-PT",
        }),
      ),
    ).toEqual(["de", "it", "es"])
  })

  it("follows the subtitle track's language before the paragraph's", () => {
    expect(
      getReadAloudSuggestions(
        "paciencia",
        noPick,
        sources({ origin: { language: "es", paragraph: ENGLISH_PARAGRAPH }, targetLanguage: "fr" }),
      ),
    ).toEqual(["es", "en", "fr"])
  })

  it("ends with the target, the source setting and the interface language", () => {
    expect(
      getReadAloudSuggestions(
        "hello",
        noPick,
        sources({
          targetLanguage: "it",
          sourceLanguage: "de",
          interfaceLanguage: "fr",
        }),
      ),
    ).toEqual(["it", "de", "fr"])
  })

  it("leaves out what Auto reads in, repeats and languages that cannot write the text", () => {
    expect(
      getReadAloudSuggestions(
        "gezellig",
        { auto: "en", picked: null },
        sources({
          recentPicks: ["en", "ja", "nl", "nl"],
          targetLanguage: "zh-Hans",
          sourceLanguage: "de",
          interfaceLanguage: "ko",
        }),
      ),
    ).toEqual(["nl", "de"])
  })

  it("offers at most three", () => {
    expect(
      getReadAloudSuggestions(
        "gezellig",
        noPick,
        sources({ recentPicks: ["nl", "de", "fr", "it", "es"] }),
      ),
    ).toEqual(["nl", "de", "fr"])
  })

  it("puts the picked language first, even where the rules would leave it out", () => {
    expect(
      getReadAloudSuggestions(
        "gezellig",
        { auto: "en", picked: "zh-Hans" },
        sources({ recentPicks: ["nl", "de", "fr"] }),
      ),
    ).toEqual(["zh-Hans", "nl", "de"])
  })

  it("adds the detector's other answers for text of 200 characters or more only", () => {
    const dutch =
      "Ik fiets elke ochtend naar mijn werk in de stad. Onderweg kom ik langs de grachten, waar de bomen in de herfst prachtig verkleuren en de eerste toeristen al foto's maken van de oude huizen aan het water."
    // Its likeliest is Dutch, then Afrikaans.
    expect(getReadAloudSuggestions(dutch, { auto: "nl", picked: null }, sources())).toContain("af")
    const sentence = "Het café is erg gezellig in de winter, vooral 's avonds."
    expect(getReadAloudSuggestions(sentence, { auto: "nl", picked: null }, sources())).toEqual([])
  })
})
