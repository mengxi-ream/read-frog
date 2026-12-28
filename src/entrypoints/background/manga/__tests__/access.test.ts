import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { fakeBrowser } from "wxt/testing/fake-browser"

const { statusMock, session } = vi.hoisted(() => ({
  statusMock: vi.fn<() => Promise<{ allowed: boolean }>>(),
  session: { value: "session-1" },
}))

vi.mock("@/utils/orpc/background-client", () => ({
  backgroundOrpcClient: { manga: {}, featureAccess: { status: statusMock } },
}))
vi.mock("@/utils/auth/api-session", () => ({
  mayBeSignedIn: async () => true,
  readApiSession: async () => session.value,
}))
vi.mock("../../analytics", () => ({ captureMangaEventInBackground: vi.fn<() => void>() }))
vi.mock("@/utils/message", () => ({ onMessage: vi.fn<() => void>() }))

const { getMangaAccess } = await import("../index")

const MINUTE = 60_000

describe("whether the account may use manga", () => {
  beforeEach(() => {
    fakeBrowser.reset()
    vi.useFakeTimers()
    statusMock.mockReset()
    session.value = "session-1"
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  it("is asked again soon after a refusal, and seldom once the account is let in", async () => {
    statusMock.mockResolvedValue({ allowed: false })
    expect(await getMangaAccess()).toBe("denied")
    vi.advanceTimersByTime(4 * MINUTE)
    expect(await getMangaAccess()).toBe("denied")
    expect(statusMock).toHaveBeenCalledTimes(1)

    // Let in meanwhile: found out without a new login.
    statusMock.mockResolvedValue({ allowed: true })
    vi.advanceTimersByTime(2 * MINUTE)
    expect(await getMangaAccess()).toBe("allowed")
    vi.advanceTimersByTime(55 * MINUTE)
    expect(await getMangaAccess()).toBe("allowed")
    expect(statusMock).toHaveBeenCalledTimes(2)
  })

  it("is asked at once for another session, and when the answer has to be fresh", async () => {
    statusMock.mockResolvedValue({ allowed: false })
    expect(await getMangaAccess()).toBe("denied")
    statusMock.mockResolvedValue({ allowed: true })
    expect(await getMangaAccess(true)).toBe("allowed")
    // The fresh answer is the one kept.
    expect(await getMangaAccess()).toBe("allowed")
    expect(statusMock).toHaveBeenCalledTimes(2)

    session.value = "session-2"
    statusMock.mockResolvedValue({ allowed: false })
    expect(await getMangaAccess()).toBe("denied")
    expect(statusMock).toHaveBeenCalledTimes(3)
  })
})
