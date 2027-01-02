import type {
  LiveCaptionsNotice,
  LiveCaptionsStartResponse,
  LiveCaptionsState,
} from "@/utils/live-captions/protocol"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { fakeBrowser } from "wxt/testing/fake-browser"
import { browser } from "#imports"

type Handler = (message: { data?: unknown; sender: { tab?: { id: number } } }) => unknown

const mocks = vi.hoisted(() => ({
  send: vi.fn<(type: string, data?: unknown, target?: unknown) => Promise<unknown>>(),
  handlers: new Map<string, unknown>(),
  ensureOffscreenDocument: vi.fn<() => Promise<void>>(async () => {}),
}))

vi.mock("@/utils/live-captions/messages", () => ({
  sendLiveCaptionsMessage: mocks.send,
  onLiveCaptionsMessage: (type: string, handler: unknown) => mocks.handlers.set(type, handler),
}))
vi.mock("@/utils/live-captions/support", () => ({ HAS_LIVE_CAPTIONS: true }))
vi.mock("../offscreen-document", () => ({
  ensureOffscreenDocument: mocks.ensureOffscreenDocument,
}))

vi.mock("@/utils/config/storage", () => ({
  getLocalConfig: async () => ({ language: { targetCode: "zh-Hans" } }),
}))

const getMediaStreamId = vi.fn<(options: { targetTabId: number }) => Promise<string>>()
let committed: (details: { tabId: number; frameId: number }) => void
let command: (command: string, tab: { id: number }) => void
let session: LiveCaptionsState | null
let canShow: boolean

function ask(type: string, data?: unknown, tabId?: number) {
  const handler = mocks.handlers.get(type) as Handler
  return handler({ data, sender: { tab: tabId === undefined ? undefined : { id: tabId } } })
}
const start = (tabId: number) =>
  ask("liveCaptionsStart", { tabId }) as Promise<LiveCaptionsStartResponse>
const takeNotice = (tabId: number) =>
  ask("liveCaptionsTakeNotice", undefined, tabId) as Promise<LiveCaptionsNotice | null>
const notices = () =>
  mocks.send.mock.calls
    .filter(([type]) => type === "liveCaptionsNotice")
    .map(([, data, target]) => ({ ...(data as object), ...(target as object) }))

beforeEach(async () => {
  fakeBrowser.reset()
  vi.clearAllMocks()
  mocks.handlers.clear()
  session = null
  canShow = true
  getMediaStreamId.mockResolvedValue("stream")
  mocks.send.mockImplementation(async (type, data) => {
    if (type === "liveCaptionsCanShow" || type === "liveCaptionsEvent") {
      if (!canShow) throw new Error("Receiving end does not exist")
      return type === "liveCaptionsCanShow" ? true : undefined
    }
    if (type === "liveCaptionsOffscreenState") return session
    if (type === "liveCaptionsOffscreenStop") session = null
    if (type === "liveCaptionsOffscreenStart") {
      const { tabId } = data as LiveCaptionsState
      session = { tabId, phase: "listening", silent: false, remainingSec: 600 }
      return { ok: true }
    }
    return undefined
  })
  vi.stubGlobal("browser", browser)
  Object.assign(browser, {
    tabCapture: { getMediaStreamId },
    cookies: {
      getAll: async () => [
        { name: "better-auth.session_token", value: "signed.value" },
        { name: "theme", value: "dark" },
      ],
    },
    webNavigation: {
      onCommitted: { addListener: (listener: typeof committed) => (committed = listener) },
    },
    commands: { onCommand: { addListener: (listener: typeof command) => (command = listener) } },
  })
  const { setupLiveCaptions } = await import("../live-captions")
  setupLiveCaptions()
})

describe("live captions in the background", () => {
  it("starts on a tab and says it is running", async () => {
    expect(await start(1)).toEqual({ ok: true })
    expect(mocks.send).toHaveBeenCalledWith("liveCaptionsOffscreenStart", {
      tabId: 1,
      sessionTokens: ["signed.value"],
      translateTo: "zh",
      streamId: "stream",
    })
    expect(await ask("liveCaptionsState")).toMatchObject({ tabId: 1, phase: "listening" })
  })

  it("has the reader heard too once that is turned on, and passes a mute on", async () => {
    const { isMicrophoneWanted } = await import("@/utils/live-captions/microphone")
    await isMicrophoneWanted.setValue(true)
    await start(1)
    expect(mocks.send).toHaveBeenCalledWith(
      "liveCaptionsOffscreenStart",
      expect.objectContaining({ tabId: 1, microphone: true }),
    )
    await ask("liveCaptionsMuteMicrophone", { isMuted: true })
    expect(mocks.send).toHaveBeenCalledWith("liveCaptionsOffscreenMuteMicrophone", {
      isMuted: true,
    })
  })

  it("connects ahead of a start on a tab that plays, and only with nothing running", async () => {
    const warmed = () =>
      mocks.send.mock.calls.filter(([type]) => type === "liveCaptionsOffscreenWarm")
    const get = vi.fn<() => Promise<{ audible: boolean }>>(async () => ({ audible: false }))
    Object.assign(browser.tabs, { get })
    await ask("liveCaptionsWarm", { tabId: 1 })
    expect(warmed()).toEqual([])

    get.mockResolvedValue({ audible: true })
    await ask("liveCaptionsWarm", { tabId: 1 })
    const expected = { sessionTokens: ["signed.value"], translateTo: "zh" }
    expect(warmed()).toEqual([["liveCaptionsOffscreenWarm", expected]])

    await start(1)
    await ask("liveCaptionsWarm", { tabId: 1 })
    expect(warmed()).toHaveLength(1)
  })

  it("stops", async () => {
    await start(1)
    await ask("liveCaptionsStop")
    expect(session).toBeNull()
    expect(notices()).toEqual([])
  })

  it("stops when asked during a start", async () => {
    const started = start(1)
    const stopped = ask("liveCaptionsStop")
    await Promise.all([started, stopped])
    expect(session).toBeNull()
  })

  it("runs on one tab at a time, and tells the first", async () => {
    await Promise.all([start(1), start(2)])
    expect(session).toMatchObject({ tabId: 2 })
    expect(notices()).toEqual([{ notice: "replaced", tabId: 1, frameId: 0 }])
  })

  it("leaves the running tab alone when another can't be captured", async () => {
    await start(1)
    getMediaStreamId.mockRejectedValueOnce(new Error("not invoked"))
    expect(await start(2)).toEqual({ ok: false, error: "failed" })
    expect(session).toMatchObject({ tabId: 1 })
  })

  it("stops when the page reloads or changes, and the next page says so once", async () => {
    await start(1)
    committed({ tabId: 1, frameId: 0 })
    // Asked at once: the new page may be faster than the stop.
    expect(await takeNotice(1)).toBe("navigated")
    expect(session).toBeNull()
    expect(await takeNotice(1)).toBeNull()
  })

  it("captures nothing for a page that can't show captions", async () => {
    canShow = false
    expect(await start(1)).toEqual({ ok: false, error: "page_unreachable" })
    expect(getMediaStreamId).not.toHaveBeenCalled()
    expect(session).toBeNull()
  })

  it("stops when the page no longer takes captions", async () => {
    await start(1)
    canShow = false
    ask("liveCaptionsRelay", { tabId: 1, event: { kind: "listening", resumed: false } })
    await vi.waitFor(() => expect(session).toBeNull())
    expect(mocks.send).toHaveBeenCalledWith("liveCaptionsOffscreenStop", {
      reason: "page_unreachable",
    })
  })

  it("goes on when another tab or a frame in the page navigates", async () => {
    await start(1)
    committed({ tabId: 2, frameId: 0 })
    committed({ tabId: 1, frameId: 5 })
    expect(await takeNotice(1)).toBeNull()
    expect(session).toMatchObject({ tabId: 1 })
  })

  it("toggles by key, and says in the page why it did not start", async () => {
    command("toggle-live-captions", { id: 1 })
    await takeNotice(1)
    expect(session).toMatchObject({ tabId: 1 })
    command("toggle-live-captions", { id: 1 })
    await takeNotice(1)
    expect(session).toBeNull()

    getMediaStreamId.mockRejectedValueOnce(new Error("not invoked"))
    command("toggle-live-captions", { id: 1 })
    await takeNotice(1)
    expect(notices()).toEqual([{ notice: "not_granted", tabId: 1, frameId: 0 }])
  })

  it("passes events to the top page, with a notice only for an end the reader did not ask for", async () => {
    ask("liveCaptionsRelay", { tabId: 1, event: { kind: "ended", reason: "quota_exhausted" } })
    ask("liveCaptionsRelay", { tabId: 1, event: { kind: "ended", reason: "stopped" } })
    expect(mocks.send).toHaveBeenCalledWith(
      "liveCaptionsEvent",
      { kind: "ended", reason: "quota_exhausted" },
      { tabId: 1, frameId: 0 },
    )
    expect(notices()).toEqual([{ notice: "quota_exhausted", tabId: 1, frameId: 0 }])
  })

  it("remembers why captions stopped on a tab until they start again or its page changes", async () => {
    const last = (tabId: number) => ask("liveCaptionsLastNotice", { tabId })
    const lose = () =>
      ask("liveCaptionsRelay", { tabId: 1, event: { kind: "ended", reason: "connection_lost" } })

    lose()
    await vi.waitFor(async () => expect(await last(1)).toBe("connection_lost"))
    expect(await last(2)).toBeNull()
    await start(1)
    expect(await last(1)).toBeNull()

    lose()
    await vi.waitFor(async () => expect(await last(1)).toBe("connection_lost"))
    committed({ tabId: 1, frameId: 0 })
    await vi.waitFor(async () => expect(await last(1)).toBeNull())
  })

  it("starts again on the tab whose page asks, and says there why it could not", async () => {
    ask("liveCaptionsRestart", undefined, 3)
    await vi.waitFor(() => expect(session).toMatchObject({ tabId: 3 }))

    await ask("liveCaptionsStop")
    getMediaStreamId.mockRejectedValueOnce(new Error("not invoked"))
    ask("liveCaptionsRestart", undefined, 3)
    await vi.waitFor(() =>
      expect(notices()).toEqual([{ notice: "not_granted", tabId: 3, frameId: 0 }]),
    )
  })
})
