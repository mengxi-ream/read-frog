import { afterEach, describe, expect, it, vi } from "vitest"
import { sentenceAround } from "../sentence"

/** The sentence around the first `word` of `text`. */
function around(text: string, word: string, lang = "en") {
  const start = text.indexOf(word)
  return sentenceAround(text, start, start + word.length, lang)
}

afterEach(() => {
  vi.unstubAllGlobals()
})

describe("sentenceAround", () => {
  it("gives the word's own sentence, without the ones around it", () => {
    const text = "Supplies ran low. The two crews reached a tentative agreement.  Nobody slept."
    expect(around(text, "tentative")).toEqual({
      before: "The two crews reached a ",
      after: " agreement.",
    })
    expect(around(text, "Supplies")).toEqual({ before: "", after: " ran low." })
  })

  it("reads line breaks and runs of spaces as one space", () => {
    expect(around("The two crews\n  reached a tentative\tagreement.", "tentative")).toEqual({
      before: "The two crews reached a ",
      after: " agreement.",
    })
  })

  it("cuts a long sentence to 60 characters a side, at a space, with an ellipsis", () => {
    const text =
      "When the storm cut the path to the village for the third time that winter, the two crews reached a tentative agreement to share what coal was left, though neither side trusted the other's ledger."
    const { before, after } = around(text, "tentative")
    expect(before).toBe("…for the third time that winter, the two crews reached a ")
    expect(after).toBe(" agreement to share what coal was left, though neither side…")
    expect(before.length).toBeLessThanOrEqual(61)
    expect(after.length).toBeLessThanOrEqual(61)
  })

  it("cuts where it must when no space is near", () => {
    const { before, after } = around(`${"a".repeat(80)} tentative ${"b".repeat(80)}`, "tentative")
    expect(before).toBe(`…${"a".repeat(59)} `)
    expect(after).toBe(` ${"b".repeat(59)}…`)
  })

  it("shows half as many characters of Chinese and Japanese, and splits none in two", () => {
    const text = `${"前".repeat(40)}𠮷躊躇${"後".repeat(40)}。`
    const { before, after } = around(text, "躊躇", "ja")
    expect(before).toBe(`…${"前".repeat(29)}𠮷`)
    expect(after).toBe(`${"後".repeat(30)}…`)
    expect(around(`他们${"很".repeat(40)}犹豫。`, "犹豫", "zh-Hans").before).toBe(
      `…${"很".repeat(30)}`,
    )
  })

  it("takes the paragraph for the sentence in a browser without Intl.Segmenter", () => {
    vi.stubGlobal("Intl", { ...Intl, Segmenter: undefined })
    expect(around("Supplies ran low. A tentative deal.", "tentative")).toEqual({
      before: "Supplies ran low. A ",
      after: " deal.",
    })
  })
})
