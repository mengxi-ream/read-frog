import { describe, expect, it } from "vitest"
import { putWordInSentence, takeWordFromSentence } from "../word-in-sentence"

describe("putWordInSentence", () => {
  it("puts the word in the only quotes of its sentence, and alone on a second line", () => {
    expect(
      putWordInSentence("suit", { before: ' She said "drop\n the ', after: '" and left. ' }),
    ).toBe("She said drop the “suit” and left.\nsuit")
  })

  it("leaves alone what is no word, has quotes of its own, or no sentence around it", () => {
    const around = { before: "It was ", after: " to all." }
    expect(putWordInSentence("a thing that was, in the end, plain", around)).toBeNull()
    expect(putWordInSentence("so-called “art”", around)).toBeNull()
    expect(putWordInSentence("suit", { before: "“", after: "”." })).toBeNull()
  })
})

describe("takeWordFromSentence", () => {
  it.each([
    ["Chinese", "这起“诉讼”被撤销了。\n西装", "诉讼"],
    ["Japanese", "その「訴訟」は取り下げられた。\nスーツ", "訴訟"],
    ["German", "Die „Klage“ wurde fallen gelassen.\nAnzug", "Klage"],
    ["French", "La « plainte » a été abandonnée.\ncostume", "plainte"],
    ["Korean", "그 '소송'은 취하되었다.\n정장", "소송"],
  ])("reads the quotes of %s", (_language, answer, word) => {
    expect(takeWordFromSentence(answer)).toBe(word)
  })

  it.each([
    ["no quotes", "这起诉讼被撤销了。\n西装"],
    ["more than one pair", "“他”说“诉讼”没了。\n西装"],
    ["apostrophes, which are no quotes", "L'avocat n'a rien dit.\n西装"],
    ["a clause in the quotes", "“诉讼被撤销了，他说”。\n西装"],
    ["one line only", "西装"],
  ])("falls back on the word alone for %s", (_case, answer) => {
    expect(takeWordFromSentence(answer)).toBe("西装")
  })
})
