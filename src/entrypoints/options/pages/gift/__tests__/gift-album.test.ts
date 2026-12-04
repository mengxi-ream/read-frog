import { describe, expect, it, vi } from "vitest"
import { formatPostmarkDate } from "../gift-album"

vi.mock("#imports", () => ({
  i18n: { t: (key: string) => key },
}))

describe("formatPostmarkDate", () => {
  // Local noon on 1 November, so the day is the same in every time zone the tests run in.
  const claimedAt = new Date(2026, 10, 1, 12)

  it("puts the month first where the browser does", () => {
    expect(formatPostmarkDate(claimedAt, "en-US")).toBe("11.01")
    expect(formatPostmarkDate(claimedAt, "ko")).toBe("11.01")
  })

  it("puts the day first where the browser does, so 1 November is not read as 11 January", () => {
    expect(formatPostmarkDate(claimedAt, "ru")).toBe("01.11")
    expect(formatPostmarkDate(claimedAt, "es")).toBe("01.11")
  })
})
