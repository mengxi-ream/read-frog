import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { readChatPlan } from "../plan"

const billingStatus = vi.hoisted(() => vi.fn<(signal?: AbortSignal) => Promise<{ plan: string }>>())

vi.mock("@/utils/orpc/background-client", () => ({
  backgroundOrpcClient: {
    billing: {
      status: (_input?: undefined, options?: { signal?: AbortSignal }) =>
        billingStatus(options?.signal),
    },
  },
}))

beforeEach(() => {
  billingStatus.mockReset()
})

afterEach(() => {
  vi.useRealTimers()
})

describe("readChatPlan", () => {
  it.each(["free", "pro", "ultra"])("reads the %s plan", async (plan) => {
    billingStatus.mockResolvedValue({ plan })
    expect(await readChatPlan()).toBe(plan)
  })

  // Offline or signed out. That is no answer about the plan: taken for Free,
  // it would have a paid plan's conversation summarized to Free's size.
  it("says nothing of the plan of an account that cannot be read", async () => {
    billingStatus.mockRejectedValue(new Error("Failed to fetch"))
    expect(await readChatPlan()).toBeNull()
  })

  it("counts a plan this build has no size for as Free", async () => {
    billingStatus.mockResolvedValue({ plan: "team" })
    expect(await readChatPlan()).toBe("free")
  })

  it("does not hold a turn for a plan that never comes", async () => {
    vi.useFakeTimers()
    billingStatus.mockImplementation(
      (signal) =>
        new Promise((_resolve, reject) => {
          signal?.addEventListener("abort", () => reject(new Error("aborted")))
        }),
    )
    const plan = readChatPlan()
    await vi.advanceTimersByTimeAsync(3_000)
    expect(await plan).toBeNull()
  })
})
