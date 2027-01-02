import { describe, expect, it } from "vitest"
import { fitsOneLine, splitIntoLines } from "../cue-length"

describe("fitsOneLine", () => {
  it.each([
    ["English", "word ", 20],
    ["Chinese", "字", 25],
    ["Korean, with its spaces", "한국 ", 10],
    ["Thai", "ไทย", 26],
  ])("counts each script by its own limit: %s", (_name, word, longest) => {
    expect(fitsOneLine(word.repeat(longest), 1)).toBe(true)
    expect(fitsOneLine(word.repeat(longest + 1), 1)).toBe(false)
    expect(fitsOneLine(word.repeat(longest * 2), 2)).toBe(true)
  })

  it("does not hold an English line to the Chinese limit for a Chinese word in it", () => {
    expect(
      fitsOneLine("the word 你好 is what you say to greet somebody you have just met", 1),
    ).toBe(true)
  })
})

describe("splitIntoLines", () => {
  it("cuts where a clause starts, until every line fits", () => {
    const text =
      "we spent most of the first winter repairing the roof of the old barn and by the time spring came around there was nothing left in the budget for seeds"
    const words = text.split(/(?<= )/)
    const cut = (times: number) =>
      splitIntoLines(words, times, () => 0).map((line) => line.join("").trim())

    expect(cut(1)).toEqual([
      "we spent most of the first winter repairing the roof of the old barn",
      "and by the time spring came around there was nothing left in the budget for seeds",
    ])
    expect(cut(2)).toEqual([text])

    const unknown = Array.from({ length: 100 }, (_, index) => `ord${index} `)
    const lines = splitIntoLines(unknown, 1, () => 0)
    expect(lines.flat()).toEqual(unknown)
    expect(Math.max(...lines.map((line) => line.length))).toBeLessThanOrEqual(20)
  })

  it.each([
    [
      "He spent a long time last night explaining to everybody in the room the policies of the U.S. government on trade and farming and on fishing rights too",
      "U.S. government",
    ],
    [
      "The nurse who was working on that floor for most of the night told us that Dr. Smith had already gone home to sleep for a few hours",
      "Dr. Smith",
    ],
    [
      "She had been reading aloud to the children every evening that whole winter from a book by J. K. Rowling before the lights went out again",
      "J. K. Rowling",
    ],
    [
      "They had been waiting outside the old theatre since six in the morning just to see (Prof. Smith and his brother walk past them without a single word",
      "Prof. Smith",
    ],
  ])("does not take an abbreviation for the end of a clause: %s", (text, phrase) => {
    const lines = splitIntoLines(text.split(/(?<= )/), 1, () => 0).map((line) => line.join(""))

    expect(lines.length).toBeGreaterThan(1)
    expect(lines.filter((line) => line.includes(phrase))).toHaveLength(1)
  })

  it("does not part a number from the Thai word it counts", () => {
    // The number ends at the middle of the line, where a cut is otherwise best.
    const around = Array.from({ length: 16 }, () => "ภาษา")

    const lines = splitIntoLines([...around, "2024 ", "คน", ...around], 1, () => 0)

    expect(lines.length).toBeGreaterThan(1)
    expect(lines.map((line) => line.at(-1))).not.toContain("2024 ")
  })
})
