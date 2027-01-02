import { describe, expect, it } from "vitest"
import { lacksSentenceMarks, splitCuesIntoWords, toCaptionWords } from "../caption-words"

const textsOf = (texts: string[]) =>
  toCaptionWords(texts.map((text, i) => ({ text, start: i * 1000, end: i * 1000 + 1000 }))).map(
    (word) => word.text,
  )

describe("splitCuesIntoWords", () => {
  it("shares a cue's time out by length, with a silence after a sentence", () => {
    expect(splitCuesIntoWords([{ text: "No. I did it again", start: 1000, end: 3200 }])).toEqual([
      { text: "No. ", start: 1000, end: 1800, endsCue: false },
      { text: "I ", start: 1800, end: 2000, endsCue: false },
      { text: "did ", start: 2000, end: 2400, endsCue: false },
      { text: "it ", start: 2400, end: 2700, endsCue: false },
      { text: "again", start: 2700, end: 3200, endsCue: true },
    ])
  })

  it("keeps the time of a word that comes with one", () => {
    const words = [
      { text: "so", start: 200, end: 430 },
      // YouTube gives some words an end before their start.
      { text: "here", start: 430, end: 400 },
    ]

    expect(splitCuesIntoWords(words).map(({ start, end }) => [start, end])).toEqual([
      [200, 430],
      [430, 430],
    ])
  })
})

describe("toCaptionWords", () => {
  it("puts a space between cues only where the language has one", () => {
    expect(textsOf(["we asked", "the engineers"]).join("")).toBe("we asked the engineers")
    expect(textsOf(["我们问了", "工程师"]).join("")).toBe("我们问了工程师")
  })

  it("keeps a mark that stands alone with its sentence", () => {
    expect(textsOf(["It left. - Why?"])).toEqual(["It ", "left. ", "- Why?"])
    expect(textsOf(["the system – big"])).toEqual(["the ", "system – ", "big"])
    expect(textsOf(["♪"])).toEqual(["♪"])
  })

  it("drops the marks for a change of speaker, and cues with no words", () => {
    expect(textsOf([">> Hello", "\n", ">>"])).toEqual(["Hello"])
  })
})

describe("lacksSentenceMarks", () => {
  it.each([
    ["speech without marks", "so here we go again ".repeat(30), true],
    ["the same with a mark by chance", `${"so here we go again ".repeat(30)}St. Louis!`, true],
    ["speech with marks", "So here we go again. ".repeat(30), false],
    ["Chinese with marks", "我们又来了。今天下雨。".repeat(10), false],
  ])("tells %s", (_name, text, lacks) => {
    expect(lacksSentenceMarks(toCaptionWords([{ text, start: 0, end: 60_000 }]))).toBe(lacks)
  })
})
