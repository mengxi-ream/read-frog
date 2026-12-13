import { describe, expect, it, vi } from "vitest"
import {
  aiSubtitlesWaitPhase,
  estimateAiSubtitlesWaitSec,
  formatAiSubtitlesEstimate,
  formatAiSubtitlesWaitMessage,
  roundWait,
} from "../wait-estimate"

// The setup file's `t` drops substitutions; these tests need the number that goes in.
vi.mock("@/utils/i18n", () => ({
  i18n: {
    t: (key: string, substitutions?: unknown[]) =>
      substitutions ? `${key}(${substitutions.join(",")})` : key,
  },
}))

const MINUTE = 60

describe("estimateAiSubtitlesWaitSec", () => {
  it("grows with the video on YouTube, whose audio is slow to download", () => {
    expect(estimateAiSubtitlesWaitSec("youtube", 20 * MINUTE)).toBe(27.5 + 4.25 * 20)
    expect(estimateAiSubtitlesWaitSec("youtube", 90 * MINUTE)).toBe(27.5 + 4.25 * 90)
  })

  it("stays short on X, whose audio stream is small", () => {
    expect(estimateAiSubtitlesWaitSec("xcom", MINUTE)).toBeCloseTo(9.15)
  })

  it("gives Bilibili X's line until it has jobs of its own", () => {
    expect(estimateAiSubtitlesWaitSec("bilibili", 40 * MINUTE)).toBe(
      estimateAiSubtitlesWaitSec("xcom", 40 * MINUTE),
    )
  })

  it("gives a platform with no line the slowest one known", () => {
    expect(estimateAiSubtitlesWaitSec("netflix", 20 * MINUTE)).toBe(
      estimateAiSubtitlesWaitSec("youtube", 20 * MINUTE),
    )
  })

  for (const durationSec of [Number.NaN, 0, -1, Number.POSITIVE_INFINITY]) {
    it(`has no estimate for a length of ${durationSec}`, () => {
      expect(estimateAiSubtitlesWaitSec("youtube", durationSec)).toBeNull()
    })
  }
})

describe("roundWait", () => {
  for (const [sec, expected] of [
    [3, { unit: "seconds", seconds: 10 }],
    [9.15, { unit: "seconds", seconds: 10 }],
    [11.5, { unit: "seconds", seconds: 15 }],
    [16, { unit: "seconds", seconds: 20 }],
    [40.25, { unit: "seconds", seconds: 45 }],
    [45, { unit: "seconds", seconds: 45 }],
    [46, { unit: "minutes", minutes: 1 }],
    [112.5, { unit: "minutes", minutes: 2 }],
    [410, { unit: "minutes", minutes: 7 }],
  ] as const) {
    it(`says ${sec} s as ${JSON.stringify(expected)}`, () => {
      expect(roundWait(sec)).toEqual(expected)
    })
  }
})

describe("aiSubtitlesWaitPhase", () => {
  it("counts a 20-min YouTube video down from its estimate", () => {
    const estimateSec = 27.5 + 4.25 * 20
    const at = (elapsedSec: number) => aiSubtitlesWaitPhase({ estimateSec, elapsedSec })

    expect(at(0)).toEqual({ kind: "remaining", amount: { unit: "minutes", minutes: 2 } })
    expect(at(30)).toEqual({ kind: "remaining", amount: { unit: "minutes", minutes: 1 } })
    expect(at(70)).toEqual({ kind: "remaining", amount: { unit: "seconds", seconds: 45 } })
    expect(at(98)).toEqual({ kind: "almostReady" })
    expect(at(113)).toEqual({ kind: "late" })
  })

  it("counts a short YouTube video in seconds", () => {
    const estimateSec = 27.5 + 4.25 * 3
    const at = (elapsedSec: number) => aiSubtitlesWaitPhase({ estimateSec, elapsedSec })

    expect(at(0)).toEqual({ kind: "remaining", amount: { unit: "seconds", seconds: 45 } })
    expect(at(25)).toEqual({ kind: "remaining", amount: { unit: "seconds", seconds: 20 } })
    expect(at(30)).toEqual({ kind: "almostReady" })
  })

  it("gives no number for a wait over before it could be read, until it runs late", () => {
    const estimateSec = 9.15
    expect(aiSubtitlesWaitPhase({ estimateSec, elapsedSec: 0 })).toEqual({ kind: "working" })
    expect(aiSubtitlesWaitPhase({ estimateSec, elapsedSec: 9 })).toEqual({ kind: "working" })
    expect(aiSubtitlesWaitPhase({ estimateSec, elapsedSec: 10 })).toEqual({ kind: "late" })
  })
})

describe("formatAiSubtitlesWaitMessage", () => {
  it("names the time left in seconds or minutes", () => {
    expect(
      formatAiSubtitlesWaitMessage({
        kind: "remaining",
        amount: { unit: "seconds", seconds: 45 },
      }),
    ).toBe("subtitles.aiSubtitlesWait.aboutSeconds(45)")
    expect(
      formatAiSubtitlesWaitMessage({
        kind: "remaining",
        amount: { unit: "minutes", minutes: 2 },
      }),
    ).toBe("subtitles.aiSubtitlesWait.aboutMinutes(2)")
  })

  it("says the plain loading message, almost ready, or longer than usual", () => {
    expect(formatAiSubtitlesWaitMessage({ kind: "working" })).toBe("subtitles.loadingAiSubtitles")
    expect(formatAiSubtitlesWaitMessage({ kind: "almostReady" })).toBe(
      "subtitles.aiSubtitlesWait.almostReady",
    )
    expect(formatAiSubtitlesWaitMessage({ kind: "late" })).toBe(
      "subtitles.aiSubtitlesWait.longerThanUsual",
    )
  })
})

describe("formatAiSubtitlesEstimate", () => {
  it("says a short wait in seconds and a long one in minutes", () => {
    expect(formatAiSubtitlesEstimate(9.15)).toBe("subtitles.aiSubtitlesEstimate.seconds(10)")
    expect(formatAiSubtitlesEstimate(112.5)).toBe("subtitles.aiSubtitlesEstimate.minutes(2)")
  })
})
