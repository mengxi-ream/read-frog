import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { fakeBrowser } from "wxt/testing/fake-browser"

type Call<Answer> = (input: unknown, options?: { signal: AbortSignal }) => Promise<Answer>

const { statusMock, usageMock, onMessageMock, session } = vi.hoisted(() => ({
  statusMock: vi.fn<Call<{ allowed: boolean }>>(),
  usageMock: vi.fn<Call<unknown>>(),
  onMessageMock: vi.fn<(type: string, handler: (message: unknown) => unknown) => void>(),
  session: { value: "session-1" },
}))

vi.mock("@/utils/orpc/background-client", () => ({
  backgroundOrpcClient: { manga: { usage: usageMock }, featureAccess: { status: statusMock } },
}))
vi.mock("@/utils/auth/api-session", () => ({
  mayBeSignedIn: async () => true,
  readApiSession: async () => session.value,
}))
vi.mock("../../analytics", () => ({ captureMangaEventInBackground: vi.fn<() => void>() }))
vi.mock("@/utils/message", () => ({ onMessage: onMessageMock }))
vi.mock("../canvas-recorder", () => ({ setupMangaCanvasRecorder: vi.fn<() => void>() }))

const { getMangaAccess, setupMangaHandlers } = await import("../index")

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

describe("an API that takes a question about the account and never answers", () => {
  const never: Call<never> = (_input, options) =>
    new Promise((_resolve, reject) => {
      options?.signal.addEventListener("abort", () => reject(options.signal.reason as Error))
    })
  let limits: { ms: number; controller: AbortController }[] = []

  beforeEach(() => {
    fakeBrowser.reset()
    limits = []
    vi.spyOn(AbortSignal, "timeout").mockImplementation((ms) => {
      const controller = new AbortController()
      limits.push({ ms, controller })
      return controller.signal
    })
  })
  afterEach(() => {
    vi.restoreAllMocks()
  })

  // The button waits for the answer, and takes no click meanwhile.
  it("is given up on after ten seconds, as one that can't be reached", async () => {
    usageMock.mockImplementation(never)
    setupMangaHandlers()
    const handler = onMessageMock.mock.calls.find(([type]) => type === "fetchMangaUsage")![1]
    const usage = handler({})
    statusMock.mockImplementation(never)
    const access = getMangaAccess(true)
    await vi.waitFor(() => expect(limits.map(({ ms }) => ms)).toEqual([10_000, 10_000]))
    for (const { controller } of limits) controller.abort(new DOMException("", "TimeoutError"))
    expect(await usage).toEqual({ kind: "unknown" })
    expect(await access).toBe("unknown")
  })
})
