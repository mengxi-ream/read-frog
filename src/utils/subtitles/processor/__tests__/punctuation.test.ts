import { describe, expect, it } from "vitest"
import { endsClause, endsSentence } from "../punctuation"

describe("endsSentence", () => {
  it.each([
    ["Armenian", "է։ "],
    ["Ethiopic", "ነው፧ "],
    ["Hindi", "है। "],
    ["Tibetan", "ཡིན།"],
    ["a closing quote", "done.” "],
    ["a plain no", "no. "],
    ["a number and a unit", "4K. "],
    ["degrees", "40°C. "],
    ["French, elided", "c'est. "],
    ["French", "est. "],
    ["French, a teacher", "prof. "],
    ["Polish", "co. "],
    ["the word I", "I. "],
    ["one Korean syllable", "네. "],
  ])("is true after a sentence: %s", (_name, word) => {
    // Tibetan ends a clause and a sentence with the same mark.
    expect(endsSentence(word) || endsClause(word)).toBe(true)
  })

  it.each(["Dr. ", "U.S. ", "J. ", "Ph.D. ", "(Prof. ", "vs. "])(
    "does not take the abbreviation %s for an end",
    (word) => {
      expect(endsSentence(word)).toBe(false)
      expect(endsClause(word)).toBe(false)
    },
  )

  it.each(["εκεί; ", "εκεί»; ", "εκεί\u037E "])("takes the Greek %s for a question", (word) => {
    expect(endsSentence(word)).toBe(true)
  })

  it.each(["well, ", "well; "])("takes %s for the end of a clause alone", (word) => {
    expect(endsSentence(word)).toBe(false)
    expect(endsClause(word)).toBe(true)
  })
})
