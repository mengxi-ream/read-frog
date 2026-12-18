import { describe, expect, it } from "vitest"
import { isDifficultWordsShownFor } from "../access"

describe("isDifficultWordsShownFor", () => {
  it("shows difficult words to every account but one the server keeps it from", () => {
    expect(isDifficultWordsShownFor("allowed")).toBe(true)
    expect(isDifficultWordsShownFor("unknown")).toBe(true)
    // Signed out, the page and the tile say how to log in.
    expect(isDifficultWordsShownFor("signedOut")).toBe(true)
    expect(isDifficultWordsShownFor("denied")).toBe(false)
  })

  it("waits for the account's answer", () => {
    expect(isDifficultWordsShownFor(undefined)).toBe(false)
  })
})
