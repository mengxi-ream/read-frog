import type { CreditPackOffer } from "@read-frog/api-contract"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import {
  canBuyCreditPack,
  formatCreditPackTokens,
  resetCreditPackOffersCache,
} from "../credit-packs"

const { mockListCreditPacks } = vi.hoisted(() => ({
  mockListCreditPacks: vi.fn<() => Promise<{ packs: CreditPackOffer[]; planEndsAt: null }>>(),
}))

vi.mock("@/utils/orpc/client", () => ({
  orpcClient: { billing: { listCreditPacks: mockListCreditPacks } },
}))

function offers(...buyable: CreditPackOffer["id"][]) {
  return {
    packs: (["aiCredit", "subtitleMinutes"] as const).map((id) => ({
      id,
      buyable: buyable.includes(id),
      blockedReason: buyable.includes(id) ? null : ("ultraRequired" as const),
      balance: null,
    })),
    planEndsAt: null,
  }
}

describe("canBuyCreditPack", () => {
  beforeEach(() => {
    mockListCreditPacks.mockReset()
    resetCreditPackOffersCache()
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it("says which packs the server lets the account buy now", async () => {
    mockListCreditPacks.mockResolvedValue(offers("aiCredit"))

    await expect(canBuyCreditPack("aiCredit")).resolves.toBe(true)
    await expect(canBuyCreditPack("subtitleMinutes")).resolves.toBe(false)
  })

  it("counts a list it can't read, as from a server without packs, as none", async () => {
    mockListCreditPacks.mockRejectedValue(new Error("Not Found"))

    await expect(canBuyCreditPack("aiCredit")).resolves.toBe(false)
  })

  it("reads the list once for questions that arrive together or within a minute", async () => {
    vi.useFakeTimers()
    mockListCreditPacks.mockResolvedValue(offers("aiCredit"))

    await Promise.all([canBuyCreditPack("aiCredit"), canBuyCreditPack("subtitleMinutes")])
    vi.advanceTimersByTime(59_000)
    await canBuyCreditPack("aiCredit")
    expect(mockListCreditPacks).toHaveBeenCalledOnce()

    // After a minute it reads again: the account may have upgraded, or paid its renewal.
    mockListCreditPacks.mockResolvedValue(offers("aiCredit", "subtitleMinutes"))
    vi.advanceTimersByTime(2_000)
    await expect(canBuyCreditPack("subtitleMinutes")).resolves.toBe(true)
    expect(mockListCreditPacks).toHaveBeenCalledTimes(2)
  })
})

describe("formatCreditPackTokens", () => {
  it("writes a pack's tokens compactly, as the website does", () => {
    expect(formatCreditPackTokens("en")).toBe("22M")
    expect(formatCreditPackTokens("zh-CN")).toBe("2200万")
    expect(formatCreditPackTokens("ja")).toBe("2200万")
  })
})
