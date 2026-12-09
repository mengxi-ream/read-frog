import { describe, expect, it } from "vitest"
import { estimateTokens, lengthWithinTokens, truncateToTokens } from "../tokens"

describe("estimateTokens", () => {
  it("counts a token a CJK character and one per three characters of anything else", () => {
    expect(estimateTokens("学".repeat(100))).toBe(100)
    expect(estimateTokens("a".repeat(300))).toBe(100)
    expect(estimateTokens(`${"学".repeat(100)}${"a".repeat(300)}`)).toBe(200)
    expect(estimateTokens("")).toBe(0)
  })

  it("counts kana, Hangul and full-width punctuation as CJK", () => {
    for (const character of ["か", "カ", "한", "。", "，", "「"]) {
      expect(estimateTokens(character.repeat(50))).toBe(50)
    }
  })

  it("does not run under what real text takes", () => {
    // 9 tokens in every tokenizer of the models Chat runs on.
    expect(estimateTokens("The quick brown fox jumps over the lazy dog")).toBeGreaterThanOrEqual(9)
  })
})

describe("lengthWithinTokens", () => {
  it("is three characters a token of English and one of Chinese", () => {
    expect(lengthWithinTokens("a".repeat(50_000), 4_000)).toBe(12_000)
    expect(lengthWithinTokens("蛙".repeat(50_000), 4_000)).toBe(4_000)
  })

  it("is the whole text when it comes to no more", () => {
    expect(lengthWithinTokens("frogs", 2)).toBe(5)
    expect(lengthWithinTokens("", 10)).toBe(0)
    expect(lengthWithinTokens("frogs", 0)).toBe(0)
  })

  it("counts from the end when asked to", () => {
    const text = `${"蛙".repeat(100)}${"a".repeat(30)}`
    // Ten tokens of English at the end, then ten Chinese characters.
    expect(lengthWithinTokens(text, 20, { fromEnd: true })).toBe(40)
    expect(lengthWithinTokens(text, 20)).toBe(20)
  })

  it("never gives a length that estimates above what was asked for", () => {
    const texts = [
      "The goliath frog 巨蛙 lives in カメルーン and 적도 기니. ".repeat(40),
      "蛙a".repeat(500),
      "😀 frogs 蛙 ".repeat(200),
    ]
    for (const text of texts) {
      for (const maxTokens of [1, 2, 7, 100, 333]) {
        const length = lengthWithinTokens(text, maxTokens)
        expect(estimateTokens(text.slice(0, length))).toBeLessThanOrEqual(maxTokens)
        // And one character more would be over.
        expect(estimateTokens(text.slice(0, length + 3))).toBeGreaterThan(maxTokens)
        const fromEnd = lengthWithinTokens(text, maxTokens, { fromEnd: true })
        expect(estimateTokens(text.slice(text.length - fromEnd))).toBeLessThanOrEqual(maxTokens)
      }
    }
  })
})

describe("truncateToTokens", () => {
  it("returns a text that fits as it is", () => {
    expect(truncateToTokens("frogs", 2)).toBe("frogs")
  })

  it("never ends on half an emoji", () => {
    const text = "😀".repeat(50)
    for (const maxTokens of [1, 2, 3, 4, 5]) {
      const cut = truncateToTokens(text, maxTokens)
      expect(cut.isWellFormed()).toBe(true)
      expect(estimateTokens(cut)).toBeLessThanOrEqual(maxTokens)
    }
  })
})
