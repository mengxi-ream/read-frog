import { describe, expect, it } from "vitest"
import { segmentWords, splitIntoWords } from "../segment-words"

function words(text: string, locale?: string) {
  return segmentWords(text, locale)
    .filter((token) => token.isWord)
    .map((token) => token.text)
}

describe("segmentWords", () => {
  it("keeps punctuation and spaces as non-word tokens so the line renders unchanged", () => {
    const tokens = segmentWords("I'm running out of patience.", "en")

    expect(tokens.map((token) => token.text).join("")).toBe("I'm running out of patience.")
    expect(words("I'm running out of patience.", "en")).toEqual([
      "I'm",
      "running",
      "out",
      "of",
      "patience",
    ])
  })

  it("splits Chinese into multi-character words rather than single characters", () => {
    const result = words("我们今天下午去图书馆复习吧。", "zh")

    expect(result.join("")).toBe("我们今天下午去图书馆复习吧")
    expect(result).toEqual(expect.arrayContaining(["我们", "今天", "下午", "复习"]))
  })
})

describe("segmentWords with the ISO 639-3 codes the subtitles track reports", () => {
  it("accepts three-letter language tags", () => {
    expect(words("Good morning everyone", "eng")).toEqual(["Good", "morning", "everyone"])
    expect(words("我们今天去图书馆", "cmn").join("")).toBe("我们今天去图书馆")
    expect(words("明日は雨", "jpn").join("")).toBe("明日は雨")
  })

  it("falls back to the default segmenter for a tag ICU rejects", () => {
    expect(words("Good morning", "not a locale")).toEqual(["Good", "morning"])
  })
})

describe("splitIntoWords", () => {
  it.each([
    ["He said (twice): no, thanks.", "en", ["He ", "said ", "(twice): ", "no, ", "thanks."]],
    ["他说「你好」，然后走了。", "zh", ["他", "说", "「你好」，", "然后", "走了。"]],
  ])("keeps punctuation with its word: %s", (text, locale, expected) => {
    const pieces = splitIntoWords(text, locale)

    expect(pieces.join("")).toBe(text)
    expect(pieces).toEqual(expected)
  })
})
