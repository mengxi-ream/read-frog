import { describe, expect, it } from "vitest"
import {
  assignSubtitlePositionVariant,
  hasSubtitlePositionExperimentEnded,
} from "../subtitle-position"

describe("assignSubtitlePositionVariant", () => {
  it("puts an install in the same arm every time", () => {
    // Pinned: changing the key, the salt or the order of the arms moves installs between arms.
    expect(assignSubtitlePositionVariant("install-0")).toBe("control")
    expect(assignSubtitlePositionVariant("install-6")).toBe("test")
    expect(assignSubtitlePositionVariant("install-8")).toBe("test")
    expect(assignSubtitlePositionVariant("00000000-0000-0000-0000-000000000001")).toBe("test")
    for (let i = 0; i < 20; i++) {
      expect(assignSubtitlePositionVariant(`install-${i}`)).toBe(
        assignSubtitlePositionVariant(`install-${i}`),
      )
    }
  })

  it("splits installs about half and half", () => {
    let test = 0
    const installs = 10_000
    for (let i = 0; i < installs; i++) {
      if (assignSubtitlePositionVariant(crypto.randomUUID()) === "test") test++
    }
    // 4 standard deviations either side of 5,000 is ±200.
    expect(test).toBeGreaterThan(4800)
    expect(test).toBeLessThan(5200)
  })
})

describe("hasSubtitlePositionExperimentEnded", () => {
  it("runs through 2027-03-31 UTC and ends after it", () => {
    expect(hasSubtitlePositionExperimentEnded(Date.UTC(2027, 2, 31, 23, 59, 59))).toBe(false)
    expect(hasSubtitlePositionExperimentEnded(Date.UTC(2027, 3, 1))).toBe(true)
  })
})
