import { describe, expect, it } from "vitest"
import { cleanText } from "../utils"

describe("cleanText", () => {
  it("collapses whitespace, drops zero-width characters and cuts to the limit", () => {
    expect(cleanText("  a​b \n\t c  ", 10)).toBe("ab c")
    expect(cleanText("abcdefghij", 4)).toBe("abcd")
  })

  it("drops an emoji the limit would split in half", () => {
    expect(cleanText("abc😀d", 4)).toBe("abc")
    expect(cleanText("abc😀d", 5)).toBe("abc😀")
  })
})
