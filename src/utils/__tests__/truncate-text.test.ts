import { describe, expect, it } from "vitest"
import { sliceTextFrom, truncateText } from "../truncate-text"

// One emoji, two UTF-16 units: "😀".
const EMOJI = "😀"

describe("truncateText", () => {
  it("cuts like slice when the cut falls between characters", () => {
    expect(truncateText("abcdefghij", 4)).toBe("abcd")
    expect(truncateText(`ab${EMOJI}cd`, 2)).toBe("ab")
    expect(truncateText(`ab${EMOJI}cd`, 4)).toBe(`ab${EMOJI}`)
  })

  it("drops an emoji the cut would split in half", () => {
    const cut = truncateText(`ab${EMOJI}cd`, 3)

    expect(cut).toBe("ab")
    expect(cut.isWellFormed()).toBe(true)
    expect(JSON.stringify(cut)).toBe('"ab"')
  })

  it("splits no emoji whatever the limit", () => {
    const text = `a${EMOJI}${EMOJI}b${EMOJI}`

    for (let limit = 0; limit <= text.length + 1; limit++) {
      const cut = truncateText(text, limit)
      expect(cut.isWellFormed()).toBe(true)
      expect(text.startsWith(cut)).toBe(true)
      expect(cut.length).toBeLessThanOrEqual(limit)
      expect(Math.min(limit, text.length) - cut.length).toBeLessThanOrEqual(1)
    }
    expect(truncateText(text, text.length)).toBe(text)
  })

  it("returns the text as is when it fits", () => {
    expect(truncateText(EMOJI, 2)).toBe(EMOJI)
    expect(truncateText("", 0)).toBe("")
  })

  it("gives nothing for a limit of zero or less", () => {
    expect(truncateText("abc", 0)).toBe("")
    expect(truncateText("abc", -1)).toBe("")
    expect(truncateText(EMOJI, 1)).toBe("")
  })
})

describe("sliceTextFrom", () => {
  it("cuts like slice when the cut falls between characters", () => {
    expect(sliceTextFrom("abcdefghij", 4)).toBe("efghij")
    expect(sliceTextFrom(`ab${EMOJI}cd`, 2)).toBe(`${EMOJI}cd`)
    expect(sliceTextFrom(`ab${EMOJI}cd`, 4)).toBe("cd")
  })

  it("drops an emoji the cut would split in half", () => {
    const cut = sliceTextFrom(`ab${EMOJI}cd`, 3)

    expect(cut).toBe("cd")
    expect(cut.isWellFormed()).toBe(true)
  })

  it("splits no emoji wherever it starts", () => {
    const text = `a${EMOJI}${EMOJI}b${EMOJI}`

    for (let start = -1; start <= text.length + 1; start++) {
      const cut = sliceTextFrom(text, start)
      expect(cut.isWellFormed()).toBe(true)
      expect(text.endsWith(cut)).toBe(true)
      expect(text.slice(Math.max(0, start)).length - cut.length).toBeLessThanOrEqual(1)
    }
    expect(sliceTextFrom(text, 0)).toBe(text)
    expect(sliceTextFrom(text, text.length)).toBe("")
  })
})
