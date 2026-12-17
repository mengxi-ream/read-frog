import type { VideoTranscriptUsage } from "@read-frog/api-contract"
import type { HostedAiStatus } from "@/utils/hosted-ai/types"
import { describe, expect, it } from "vitest"
import { getRingPercent, readAiSubtitlesUsage, readBuiltInAiUsage } from "../usage-summary"

function hostedStatus(creditPools: unknown[]): HostedAiStatus {
  return { creditPools } as unknown as HostedAiStatus
}

const WEEKLY = {
  periodKind: "weekly",
  usedPercent: 38,
  resetAt: "2026-12-15T09:00:00.000Z",
  features: ["pageTranslation", "customAction"],
}
const ONE_TIME = {
  periodKind: "once",
  usedPercent: 0,
  expiresAt: "2027-01-31T23:59:00.000Z",
  features: ["pageTranslation", "customAction"],
}

function subtitlesUsage(overrides: Partial<VideoTranscriptUsage> = {}): VideoTranscriptUsage {
  return {
    usedMinutes: 260,
    limitMinutes: 720,
    remainingMinutes: 460,
    plan: "pro",
    pools: [
      {
        id: "subscription",
        usedMinutes: 260,
        limitMinutes: 600,
        remainingMinutes: 340,
        resetAt: "2027-01-01T00:00:00.000Z",
        expiresAt: null,
      },
      {
        id: "launchBonus",
        usedMinutes: 0,
        limitMinutes: 120,
        remainingMinutes: 120,
        resetAt: null,
        expiresAt: "2027-02-28T00:00:00.000Z",
      },
    ],
    ...overrides,
  }
}

const SETTLED = { isPending: false, isError: false }

describe("readBuiltInAiUsage", () => {
  it("is pending until the status arrives", () => {
    expect(readBuiltInAiUsage({ status: undefined, isPending: true, isError: false })).toEqual({
      state: "pending",
    })
  })

  it("is unavailable when the status request failed or names no pool", () => {
    expect(readBuiltInAiUsage({ status: undefined, isPending: false, isError: true })).toEqual({
      state: "unavailable",
    })
    expect(readBuiltInAiUsage({ status: hostedStatus([]), ...SETTLED })).toEqual({
      state: "unavailable",
    })
  })

  it("reads the share left in the weekly pool", () => {
    expect(readBuiltInAiUsage({ status: hostedStatus([WEEKLY]), ...SETTLED })).toEqual({
      state: "remaining",
      percent: 62,
    })
  })

  it("reads the weekly pool while it has credit, even beside a one-time pool", () => {
    expect(readBuiltInAiUsage({ status: hostedStatus([WEEKLY, ONE_TIME]), ...SETTLED })).toEqual({
      state: "remaining",
      percent: 62,
    })
  })

  it("reads the credit packs once the weekly pool is spent, and names them", () => {
    const spent = { ...WEEKLY, usedPercent: 100 }
    const packs = { ...ONE_TIME, usedPercent: 27, source: "creditPack" }
    expect(readBuiltInAiUsage({ status: hostedStatus([spent, packs]), ...SETTLED })).toEqual({
      state: "remaining",
      percent: 73,
      pool: "creditPack",
    })
  })

  it("reads the first one-time pool with credit left, in the order the server draws on them", () => {
    const spent = { ...WEEKLY, usedPercent: 100 }
    const spentGift = { ...ONE_TIME, usedPercent: 100, source: "grant" }
    const gift = { ...ONE_TIME, usedPercent: 40, source: "grant" }
    const packs = { ...ONE_TIME, usedPercent: 0, source: "creditPack" }
    expect(
      readBuiltInAiUsage({ status: hostedStatus([spent, spentGift, gift, packs]), ...SETTLED }),
    ).toEqual({ state: "remaining", percent: 60, pool: "bonus" })
  })

  it("counts a pool whose share left rounds to 0% as spent", () => {
    const strandedWeekly = { ...WEEKLY, usedPercent: 99.99 }
    const strandedGift = { ...ONE_TIME, usedPercent: 99.9, source: "grant" }
    const packs = { ...ONE_TIME, usedPercent: 27, source: "creditPack" }
    expect(
      readBuiltInAiUsage({ status: hostedStatus([strandedWeekly, packs]), ...SETTLED }),
    ).toEqual({ state: "remaining", percent: 73, pool: "creditPack" })
    expect(
      readBuiltInAiUsage({
        status: hostedStatus([strandedWeekly, strandedGift, packs]),
        ...SETTLED,
      }),
    ).toEqual({ state: "remaining", percent: 73, pool: "creditPack" })
  })

  it("reads the spent weekly pool when no one-time pool has credit left", () => {
    const spent = { ...WEEKLY, usedPercent: 100 }
    const spentPacks = { ...ONE_TIME, usedPercent: 100, source: "creditPack" }
    expect(readBuiltInAiUsage({ status: hostedStatus([spent, spentPacks]), ...SETTLED })).toEqual({
      state: "remaining",
      percent: 0,
    })
  })

  it("names a one-time pool read when there is nothing else", () => {
    const gift = { ...ONE_TIME, usedPercent: 25 }
    expect(readBuiltInAiUsage({ status: hostedStatus([gift]), ...SETTLED })).toEqual({
      state: "remaining",
      percent: 75,
      pool: "bonus",
    })
  })
})

describe("readAiSubtitlesUsage", () => {
  it("is pending until the usage arrives", () => {
    expect(
      readAiSubtitlesUsage({ data: undefined, isPending: true, isError: false, status: null }),
    ).toEqual({ state: "pending" })
  })

  it("asks for an upgrade on a free plan, or on the pre-launch server's 403", () => {
    expect(
      readAiSubtitlesUsage({ data: subtitlesUsage({ plan: "free" }), ...SETTLED, status: null }),
    ).toEqual({ state: "upgrade" })
    expect(
      readAiSubtitlesUsage({ data: undefined, isPending: false, isError: true, status: 403 }),
    ).toEqual({ state: "upgrade" })
  })

  it("is unavailable when the request failed otherwise", () => {
    expect(
      readAiSubtitlesUsage({ data: undefined, isPending: false, isError: true, status: 500 }),
    ).toEqual({ state: "unavailable" })
  })

  it("reads the monthly pool and leaves the launch gift out", () => {
    const reading = readAiSubtitlesUsage({ data: subtitlesUsage(), ...SETTLED, status: null })
    expect(reading).toEqual({ state: "remaining", percent: (340 / 600) * 100 })
  })

  it("reads the minute packs once the monthly pool is spent, and names them", () => {
    const [subscription] = subtitlesUsage().pools
    const reading = readAiSubtitlesUsage({
      data: subtitlesUsage({
        plan: "ultra",
        pools: [
          { ...subscription!, usedMinutes: 600, remainingMinutes: 0 },
          {
            id: "creditPack",
            usedMinutes: 80,
            limitMinutes: 900,
            remainingMinutes: 820,
            resetAt: null,
            expiresAt: "2027-12-16T00:00:00.000Z",
            source: "creditPack",
          },
        ],
      }),
      ...SETTLED,
      status: null,
    })
    expect(reading).toEqual({ state: "remaining", percent: (820 / 900) * 100, pool: "creditPack" })
  })

  it("reads the launch gift before the packs, as a job draws on it first", () => {
    const [subscription, launchBonus] = subtitlesUsage().pools
    const reading = readAiSubtitlesUsage({
      data: subtitlesUsage({
        pools: [
          { ...subscription!, usedMinutes: 600, remainingMinutes: 0 },
          launchBonus!,
          {
            id: "creditPack",
            usedMinutes: 0,
            limitMinutes: 300,
            remainingMinutes: 300,
            resetAt: null,
            expiresAt: "2027-12-16T00:00:00.000Z",
            source: "creditPack",
          },
        ],
      }),
      ...SETTLED,
      status: null,
    })
    expect(reading).toEqual({ state: "remaining", percent: 100, pool: "bonus" })
  })

  it("reads the spent monthly pool when no other pool has minutes left", () => {
    const [subscription, launchBonus] = subtitlesUsage().pools
    const reading = readAiSubtitlesUsage({
      data: subtitlesUsage({
        pools: [
          { ...subscription!, usedMinutes: 600, remainingMinutes: 0 },
          { ...launchBonus!, usedMinutes: 120, remainingMinutes: 0 },
        ],
      }),
      ...SETTLED,
      status: null,
    })
    expect(reading).toEqual({ state: "remaining", percent: 0 })
  })

  it("reads the totals of a server that predates pools", () => {
    const reading = readAiSubtitlesUsage({
      data: subtitlesUsage({ pools: undefined, limitMinutes: 600, remainingMinutes: 60 }),
      ...SETTLED,
      status: null,
    })
    expect(reading).toEqual({ state: "remaining", percent: 10 })
  })
})

describe("getRingPercent", () => {
  it("takes the smallest share left", () => {
    expect(
      getRingPercent([
        { state: "remaining", percent: 62 },
        { state: "remaining", percent: 57 },
      ]),
    ).toBe(57)
  })

  it("ignores readings without a number", () => {
    expect(getRingPercent([{ state: "remaining", percent: 35 }, { state: "upgrade" }])).toBe(35)
    expect(getRingPercent([{ state: "pending" }, { state: "unavailable" }])).toBeNull()
  })
})
