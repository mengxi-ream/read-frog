import { describe, expect, it } from "vitest"
import { lacksSentenceMarks, splitCuesIntoWords, toCaptionWords } from "../caption-words"

const wordsOf = (texts: string[], language = "en") =>
  toCaptionWords(
    texts.map((text, i) => ({ text, start: i * 1000, end: i * 1000 + 1000 })),
    language,
  )
const textsOf = (texts: string[]) => wordsOf(texts).map((word) => word.text)
/** The captions, a line for each sentence. */
const sentencesOf = (texts: string[], language?: string) =>
  wordsOf(texts, language)
    .map((word) => (word.endsSentence ? `${word.text.trim()}\n` : word.text))
    .join("")
    .trim()
    .split("\n")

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

  it.each([
    ["a French quote", ["« Tu viens ? » Elle a dit oui."], ["« Tu viens ? »", "Elle a dit oui."]],
    [
      "a French quote, with its no-break spaces",
      ["« Tu viens\u00A0? »", "Oui."],
      ["« Tu viens ? »", "Oui."],
    ],
    ["a line of a song", ["♪ Are you here? ♪", "♪ la la ♪"], ["♪ Are you here? ♪", "♪ la la ♪"]],
    [
      "two lines of a song in a cue",
      ["♪ Are you here? ♪ ♪ La la! ♪"],
      ["♪ Are you here? ♪", "♪ La la! ♪"],
    ],
    [
      "a quote with spaces",
      ['He said " No. " Then he left.'],
      ['He said " No. "', "Then he left."],
    ],
  ])("keeps the closing mark of %s with its sentence", (_name, cues, sentences) => {
    expect(sentencesOf(cues)).toEqual(sentences)
  })

  it("drops the marks for a change of speaker, and cues with no words", () => {
    expect(textsOf([">> Hello", "\n", ">>"])).toEqual(["Hello"])
  })
})

describe("a mark inside a sentence", () => {
  it.each([
    ["a date", "cs", ["Sejdeme se 3. října na náměstí."]],
    ["a date from one cue to the next", "cs", ["Sejdeme se 3.", "října na náměstí."]],
    ["a date with a capital", "de", ["Wir treffen uns am 3. Oktober auf dem Platz."]],
    ["an abbreviation", "de", ["Er kaufte Äpfel usw. und ging nach Hause."]],
    ["someone who stops to think", "en", ["I think they... there is no light."]],
    ["a question someone asks", "en", ['"Is it far?" she asked.']],
    ["the same in Japanese", "ja", ["「明日は本当に晴れるの？」と妹が聞いた。"]],
    ["the same in Korean", "ko", ['"뭐 하세요?"라고 물었어요.']],
  ])("does not end it: %s", (_name, language, cues) => {
    // Captions with capitals, which a small letter stands out from.
    const before = ["Ano. Ne. Ano."]
    expect(sentencesOf([...before, ...cues], language)).toHaveLength(4)
  })

  it.each([
    ["a year in German", "de", ["Das war 1989.", "Dann kam er."]],
    ["a number elsewhere", "en", ["My daughter is 16.", "He did not want to come."]],
    ["one who answers", "zh", ["「你好嗎？」", "我說很好。"]],
    ["a word in brackets", "id", ["Semuanya berantakan.", "(tertawa) Anda pasti tahu."]],
    ["captions in small letters", "en", ["hello there.", "how are you?", "i am fine."]],
  ])("ends it before %s", (_name, language, cues) => {
    expect(sentencesOf(cues, language)).toEqual(cues)
  })
})

describe("lacksSentenceMarks", () => {
  it.each([
    ["speech without marks", "so here we go again ".repeat(30), true],
    ["the same with a mark by chance", `${"so here we go again ".repeat(30)}St. Louis!`, true],
    ["speech with marks", "So here we go again. ".repeat(30), false],
    ["Chinese with marks", "我们又来了。今天下雨。".repeat(10), false],
  ])("tells %s", (_name, text, lacks) => {
    expect(lacksSentenceMarks(toCaptionWords([{ text, start: 0, end: 60_000 }], "en"))).toBe(lacks)
  })
})
