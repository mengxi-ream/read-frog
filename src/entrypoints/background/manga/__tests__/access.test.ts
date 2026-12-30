import type { MangaPortRequest, MangaPortResponse } from "@/utils/manga/protocol"
import { ORPCError } from "@orpc/client"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { fakeBrowser } from "wxt/testing/fake-browser"
import { MANGA_PORT_NAME } from "@/utils/manga/protocol"

type Call<Answer> = (input: unknown, options?: { signal: AbortSignal }) => Promise<Answer>

const { statusMock, usageMock, translateMock, onMessageMock } = vi.hoisted(() => ({
  statusMock: vi.fn<Call<{ allowed: boolean }>>(),
  usageMock: vi.fn<Call<unknown>>(),
  translateMock: vi.fn<Call<unknown>>(),
  onMessageMock: vi.fn<(type: string, handler: (message: unknown) => unknown) => void>(),
}))
/** The session of whoever is logged in, null for nobody. */
const session = vi.hoisted((): { value: string | null } => ({ value: "session-1" }))

vi.mock("@/utils/orpc/background-client", () => ({
  backgroundOrpcClient: {
    manga: { usage: usageMock, translatePage: translateMock },
    featureAccess: { status: statusMock },
  },
}))
vi.mock("@/utils/auth/api-session", () => ({
  mayBeSignedIn: async () => session.value !== null,
  readApiSession: async () => session.value,
}))
vi.mock("../../analytics", () => ({ captureMangaEventInBackground: vi.fn<() => void>() }))
vi.mock("@/utils/message", () => ({ onMessage: onMessageMock }))
vi.mock("../canvas-recorder", () => ({ setupMangaCanvasRecorder: vi.fn<() => void>() }))
vi.mock("../page-source", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../page-source")>()),
  prepareMangaPage: async () => ({ fingerprint: "page-1", page: { kind: "image" }, pages: 1 }),
}))

const { getMangaAccess } = await import("../access")
const { dispatchMangaPort, setupMangaHandlers } = await import("../index")

const MINUTE = 60_000

/** The background's answer to `type`, as a page asks. */
function ask(type: string): unknown {
  setupMangaHandlers()
  return onMessageMock.mock.calls.findLast(([name]) => name === type)![1]({})
}

/** What becomes of a page sent over a chapter's port. */
function sendPage(): Promise<MangaPortResponse> {
  return new Promise((resolve) => {
    dispatchMangaPort({
      name: MANGA_PORT_NAME,
      onDisconnect: { addListener: () => {} },
      onMessage: {
        addListener: (listener: (message: MangaPortRequest) => void) =>
          listener({
            type: "translate",
            id: "page-1",
            source: { kind: "bytes", base64: "" },
            targetLanguage: "zh-Hans",
            priority: 0,
          }),
      },
      postMessage: (message: MangaPortResponse) => {
        if (message.type === "failure") resolve(message)
      },
    } as never)
  })
}

describe("whether the account may use manga", () => {
  beforeEach(() => {
    fakeBrowser.reset()
    vi.useFakeTimers()
    statusMock.mockReset()
    usageMock.mockReset()
    session.value = "session-1"
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  it("is asked again soon after a refusal, and seldom once the account is let in", async () => {
    statusMock.mockResolvedValue({ allowed: false })
    expect(await getMangaAccess()).toBe(false)
    vi.advanceTimersByTime(4 * MINUTE)
    expect(await getMangaAccess()).toBe(false)
    expect(statusMock).toHaveBeenCalledTimes(1)

    // Let in meanwhile: found out without a new login.
    statusMock.mockResolvedValue({ allowed: true })
    vi.advanceTimersByTime(2 * MINUTE)
    expect(await getMangaAccess()).toBe(true)
    vi.advanceTimersByTime(55 * MINUTE)
    expect(await getMangaAccess()).toBe(true)
    expect(statusMock).toHaveBeenCalledTimes(2)
  })

  it("is asked at once for another session, and when the answer has to be fresh", async () => {
    statusMock.mockResolvedValue({ allowed: false })
    expect(await getMangaAccess()).toBe(false)
    statusMock.mockResolvedValue({ allowed: true })
    expect(await getMangaAccess(true)).toBe(true)
    // The fresh answer is the one kept.
    expect(await getMangaAccess()).toBe(true)
    expect(statusMock).toHaveBeenCalledTimes(2)

    session.value = "session-2"
    statusMock.mockResolvedValue({ allowed: false })
    expect(await getMangaAccess()).toBe(false)
    expect(statusMock).toHaveBeenCalledTimes(3)
  })

  // Most readers of a manga site are: the server hasn't let them in, and isn't asked.
  it("is a no without a question for a reader who never logged in", async () => {
    session.value = null
    expect(await getMangaAccess()).toBe(false)
    expect(await getMangaAccess(true)).toBe(false)
    expect(statusMock).not.toHaveBeenCalled()
  })

  it.each([
    ["the reader logged out", null, null],
    ["the session ended", "session-1", new ORPCError("UNAUTHORIZED", { status: 401 })],
    ["the API can't be reached", "session-1", new TypeError("Failed to fetch")],
  ])("stays as the server last said once %s", async (_, next, error) => {
    for (const allowed of [true, false]) {
      session.value = "session-1"
      statusMock.mockResolvedValue({ allowed })
      expect(await getMangaAccess(true)).toBe(allowed)

      session.value = next
      if (error) statusMock.mockRejectedValue(error)
      vi.advanceTimersByTime(24 * 60 * MINUTE)
      expect(await getMangaAccess()).toBe(allowed)
      expect(await getMangaAccess(true)).toBe(allowed)
    }
  })

  // A page of each chapter would ask, for as long as the cookie of the ended session is there.
  it("isn't asked again and again about a session that ended", async () => {
    statusMock.mockRejectedValue(new ORPCError("UNAUTHORIZED", { status: 401 }))
    expect(await getMangaAccess()).toBe(false)
    vi.advanceTimersByTime(4 * MINUTE)
    expect(await getMangaAccess()).toBe(false)
    expect(statusMock).toHaveBeenCalledTimes(1)

    session.value = "session-2"
    statusMock.mockResolvedValue({ allowed: true })
    expect(await getMangaAccess()).toBe(true)
  })

  it("is asked again at once where the API couldn't be reached", async () => {
    statusMock.mockRejectedValue(new TypeError("Failed to fetch"))
    expect(await getMangaAccess()).toBe(false)
    statusMock.mockResolvedValue({ allowed: true })
    expect(await getMangaAccess()).toBe(true)
  })

  it.each([
    ["found the session ended", new ORPCError("UNAUTHORIZED", { status: 401 })],
    ["never reached the API", new TypeError("Failed to fetch")],
  ])("stays as another tab was told while a question that %s was under way", async (_, error) => {
    let fail = () => {}
    statusMock.mockImplementationOnce(
      () => new Promise((_resolve, reject) => (fail = () => reject(error))),
    )
    const slow = getMangaAccess()
    await vi.waitFor(() => expect(statusMock).toHaveBeenCalledTimes(1))
    session.value = "session-2"
    statusMock.mockResolvedValue({ allowed: true })
    expect(await getMangaAccess()).toBe(true)
    fail()
    expect(await slow).toBe(true)
    expect(await getMangaAccess()).toBe(true)
  })

  it.each([
    ["as it turned on", () => ask("fetchMangaUsage"), { kind: "restricted" }],
    ["for a page", sendPage, expect.objectContaining({ failure: { kind: "restricted" } })],
  ])("is a no from the moment manga translation was refused %s", async (_, use, refusal) => {
    statusMock.mockResolvedValue({ allowed: true })
    expect(await getMangaAccess()).toBe(true)
    const refused = new ORPCError("MANGA_BETA_RESTRICTED", { status: 403 })
    usageMock.mockRejectedValue(refused)
    translateMock.mockRejectedValue(refused)
    expect(await use()).toEqual(refusal)
    expect(await getMangaAccess()).toBe(false)
    expect(statusMock).toHaveBeenCalledTimes(1)
  })
})

describe("the pools an account's pages come from", () => {
  const PLAN = { id: "plan", source: "plan", limitPages: 20, usedPages: 20, remainingPages: 0 }
  const GIVEN = { id: "g1", source: "grant", limitPages: 500, usedPages: 500, remainingPages: 0 }
  const DATES = { resetAt: null, expiresAt: null }
  const expiresAt = "2027-01-30T00:00:00.000Z"
  const TOTALS = { plan: "free", limitPages: 520, remainingPages: 0, resetAt: null }

  it.each([
    [
      "given pages",
      [
        { ...GIVEN, ...DATES, expiresAt },
        { ...PLAN, ...DATES },
      ],
    ],
    ["a source added after this build", [{ ...GIVEN, ...DATES, source: "later" }]],
    ["none, from a server that predates them", undefined],
  ])("reach the page: %s", async (_, pools) => {
    const usage = { ...TOTALS, usedPages: 520, rate: { burst: 4, refillMs: 5_000 }, pools }
    usageMock.mockResolvedValue(usage)
    expect(await ask("fetchMangaUsage")).toEqual({ kind: "ok", usage })

    const data = { ...TOTALS, pages: 1, pools }
    translateMock.mockRejectedValue(new ORPCError("MANGA_QUOTA_EXCEEDED", { status: 429, data }))
    expect(await sendPage()).toMatchObject({ failure: { kind: "quota", data } })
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
    const usage = ask("fetchMangaUsage")
    statusMock.mockImplementation(never)
    const access = getMangaAccess(true)
    await vi.waitFor(() => expect(limits.map(({ ms }) => ms)).toEqual([10_000, 10_000]))
    for (const { controller } of limits) controller.abort(new DOMException("", "TimeoutError"))
    expect(await usage).toEqual({ kind: "unknown" })
    expect(await access).toBe(false)
  })
})
