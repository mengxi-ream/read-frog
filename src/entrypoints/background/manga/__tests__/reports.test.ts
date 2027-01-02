import type { MangaReportInput } from "@read-frog/api-contract"
import type { MangaPageRead } from "@/utils/manga/protocol"
import { MangaReportInputSchema } from "@read-frog/api-contract"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { fakeBrowser } from "wxt/testing/fake-browser"

type Handler = (message: { data: unknown; sender: unknown }) => unknown

const { onMessageMock, reportMock } = vi.hoisted(() => ({
  onMessageMock: vi.fn<(type: string, handler: Handler) => void>(),
  reportMock: vi.fn<(input: unknown) => Promise<void>>(),
}))

vi.mock("@/utils/orpc/background-client", () => ({
  backgroundOrpcClient: { manga: { report: reportMock } },
}))
vi.mock("@/utils/message", () => ({ onMessage: onMessageMock }))
vi.mock("../../analytics", () => ({ captureMangaEventInBackground: vi.fn<() => void>() }))
vi.mock("../canvas-recorder", () => ({ setupMangaCanvasRecorder: () => {} }))

const { setupMangaHandlers } = await import("../index")

const PAGE = "https://comics.readfrog.app:8443/read/some-title/12?p=3"
const SITE = "comics.readfrog.app"

/** A page at `url` tells the background, from a private window if `incognito`. */
async function tell(type: string, data: unknown, url = PAGE, incognito = false) {
  const sender = { url, tab: { id: 1, url: "https://elsewhere.readfrog.app/", incognito } }
  await onMessageMock.mock.calls.findLast(([name]) => name === type)![1]({ data, sender })
}

const READ: MangaPageRead = {
  ruleId: "manga-one",
  adapted: false,
  pagePerAddress: false,
  why: "late",
  seconds: 3.4,
  end: "translated",
  cached: false,
}

const read = (of: Partial<MangaPageRead> = {}, ...from: [url?: string, incognito?: boolean]) =>
  tell("reportMangaPageRead", { ...READ, ...of }, ...from)

const adapt = (result: string, ruleId: string | null, ...from: [string?, boolean?]) =>
  tell("reportMangaAdaptation", { result, ruleId }, ...from)

/** What each request brought, once it was time for the last. */
async function sent(): Promise<MangaReportInput["reports"][]> {
  await vi.runAllTimersAsync()
  // As the API checks it: it refuses all of a request for one report.
  return reportMock.mock.calls.map(([input]) => MangaReportInputSchema.parse(input).reports)
}

beforeEach(async () => {
  vi.useFakeTimers()
  fakeBrowser.reset()
  await fakeBrowser.storage.local.set({ analyticsEnabled: true })
  reportMock.mockReset().mockResolvedValue()
  setupMangaHandlers()
})

afterEach(() => {
  vi.useRealTimers()
})

describe("what came of a site none of our rules works on", () => {
  it("says which site it is, but where the reader said it is no manga", async () => {
    await adapt("started", null)
    await adapt("translated", "manga-one")
    await adapt("declined", "manga-one")
    await expect(sent()).resolves.toEqual([
      [
        { kind: "adaptation", site: SITE, ruleId: null, result: "started" },
        { kind: "adaptation", site: SITE, ruleId: "manga-one", result: "translated" },
        { kind: "adaptation", result: "declined" },
      ],
    ])
  })
})

describe("the pages that were read", () => {
  it("say which site they were on, and nothing else of their address", async () => {
    await read()
    await expect(sent()).resolves.toEqual([[{ kind: "page", site: SITE, ...READ }]])
  })

  it("go in one request with those that follow soon, and each only once", async () => {
    await read({ seconds: 1 })
    await vi.advanceTimersByTimeAsync(15_000)
    await read({ seconds: 2 })
    await vi.advanceTimersByTimeAsync(15_000)
    await read({ seconds: 3 })
    await expect(sent()).resolves.toMatchObject([
      [{ seconds: 1 }, { seconds: 2 }],
      [{ seconds: 3 }],
    ])
  })

  it("are lost when a request fails, and the next ones still go", async () => {
    reportMock.mockRejectedValueOnce(new Error("offline"))
    await read({ seconds: 1 })
    await vi.runAllTimersAsync()
    await read({ seconds: 2 })
    await expect(sent()).resolves.toMatchObject([[{ seconds: 1 }], [{ seconds: 2 }]])
  })
})

describe("nothing is reported", () => {
  it("while the reader has the switch for usage data off", async () => {
    await fakeBrowser.storage.local.set({ analyticsEnabled: false })
    await read()
    await adapt("translated", null)
    await expect(sent()).resolves.toEqual([])
  })

  it.each([
    ["a private window", PAGE, true],
    ["this computer", "http://localhost:8080/c/1", false],
    ["a computer on their network", "http://192.168.1.20/c/1", false],
    ["a name on their network", "http://nas.local/c/1", false],
    // The API refuses these, and with them all that goes in the same request.
    ["a server without a name", "http://203.0.113.5/c/1", false],
    ["a page without an address", "about:blank", false],
  ])("of %s", async (_, url, incognito) => {
    await read({}, url, incognito)
    await adapt("translated", null, url, incognito)
    await read({ seconds: 7 })
    await expect(sent()).resolves.toMatchObject([[{ seconds: 7 }]])
  })
})
