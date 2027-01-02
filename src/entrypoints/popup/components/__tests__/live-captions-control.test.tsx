// @vitest-environment jsdom
import type { PopupHost } from "../../host/types"
import type { LiveCaptionsState } from "@/utils/live-captions/protocol"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { fireEvent, render, screen, waitFor } from "@testing-library/react"
import { createStore, Provider } from "jotai"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { isCurrentSiteInBlacklistAtom } from "../../atoms/site-control"
import { popupHost, setPopupHost } from "../../host"
import { LiveCaptionsControl } from "../live-captions-control"

const mocks = vi.hoisted(() => ({
  send: vi.fn<(type: string, data?: unknown) => Promise<unknown>>(),
  granted: { current: false },
  setWanted: vi.fn<(value: boolean) => Promise<void>>(async () => {}),
  openInNewTab: vi.fn<(url: string) => Promise<void>>(async () => {}),
  audience: { current: undefined } as { current: string | null | undefined },
}))

vi.mock("@/utils/live-captions/messages", () => ({ sendLiveCaptionsMessage: mocks.send }))
vi.mock("@/components/user-account-menu/shared", () => ({
  useAccountAudience: () => mocks.audience.current,
}))
vi.mock("@/utils/subtitles/ai/quota-action", () => ({
  getAiSubtitlesQuotaAction: async () => ({ label: "more minutes", url: "https://example.com" }),
}))
vi.mock("@/utils/i18n", () => ({
  getUiLocale: () => "en",
  i18n: { t: (key: string, values?: unknown[]) => [key, ...(values ?? [])].join(" ") },
}))

vi.mock("@/utils/live-captions/microphone", () => ({
  HAS_LIVE_CAPTIONS_MICROPHONE: true,
  getMicrophonePageUrl: () => "chrome-extension://id/microphone.html",
  isMicrophoneGranted: async () => mocks.granted.current,
  isMicrophoneWanted: {
    getValue: async () => false,
    setValue: mocks.setWanted,
    watch: () => () => {},
  },
}))
vi.mock("@/utils/navigation", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  openInNewTab: mocks.openInNewTab,
}))

let session: LiveCaptionsState | null
let startAnswer: unknown
let lastNotice: string | null
const toolbar = popupHost()

beforeEach(() => {
  vi.clearAllMocks()
  session = null
  lastNotice = null
  mocks.audience.current = "pro"
  startAnswer = { ok: true }
  setPopupHost({ kind: "toolbar", readTab: async () => ({ id: 1, url: "" }) } as PopupHost)
  mocks.send.mockImplementation(async (type) => {
    if (type === "liveCaptionsState") return session
    if (type === "liveCaptionsLastNotice") return lastNotice
    if (type === "liveCaptionsStart") return startAnswer
    return undefined
  })
})
afterEach(() => setPopupHost(toolbar))

const running = (over: Partial<LiveCaptionsState> = {}): LiveCaptionsState => ({
  tabId: 1,
  phase: "listening",
  silent: false,
  remainingSec: 725,
  ...over,
})

function renderControl(store = createStore()) {
  return render(
    <QueryClientProvider client={new QueryClient()}>
      <Provider store={store}>
        <LiveCaptionsControl />
      </Provider>
    </QueryClientProvider>,
  )
}

describe("LiveCaptionsControl", () => {
  it("has the connection made while the popup is open, for an account that can start", async () => {
    renderControl()
    await waitFor(() => expect(mocks.send).toHaveBeenCalledWith("liveCaptionsWarm", { tabId: 1 }))
  })

  it.each(["guest", "free", undefined])("connects nothing for %s", async (audience) => {
    mocks.audience.current = audience
    renderControl()
    await waitFor(() => expect(mocks.send).toHaveBeenCalledWith("liveCaptionsState"))
    expect(mocks.send).not.toHaveBeenCalledWith("liveCaptionsWarm", { tabId: 1 })
  })

  it("shows that it is listening, the minutes left, and a stop button", async () => {
    session = running()
    renderControl()
    expect(
      await screen.findByText(
        "popup.liveCaptions.status.listening · popup.liveCaptions.status.remaining 12",
      ),
    ).toBeInTheDocument()
    fireEvent.click(screen.getByRole("button", { name: "popup.liveCaptions.stop" }))
    await waitFor(() => expect(mocks.send).toHaveBeenCalledWith("liveCaptionsStop"))
  })

  it.each([
    [{ silent: true }, "popup.liveCaptions.status.silent"],
    [{ phase: "reconnecting" }, "popup.liveCaptions.status.reconnecting"],
    [{ tabId: 2 }, "popup.liveCaptions.status.otherTab"],
  ] as const)("says what is going on for %o", async (over, text) => {
    session = running(over)
    renderControl()
    expect(await screen.findByText(text)).toBeInTheDocument()
  })

  it("can't be started where Read Frog is off for the site, but can be stopped", async () => {
    const store = createStore()
    store.set(isCurrentSiteInBlacklistAtom, true)
    const { unmount } = renderControl(store)
    expect(await screen.findByRole("button", { name: "popup.liveCaptions.start" })).toBeDisabled()
    unmount()

    session = running()
    renderControl(store)
    expect(await screen.findByRole("button", { name: "popup.liveCaptions.stop" })).toBeEnabled()
  })

  it("says why it did not start", async () => {
    startAnswer = { ok: false, error: "failed" }
    renderControl()
    fireEvent.click(await screen.findByRole("button", { name: "popup.liveCaptions.start" }))
    expect(await screen.findByText("liveCaptions.notice.failed")).toBeInTheDocument()
    expect(screen.getByRole("button", { name: "popup.liveCaptions.start" })).toBeEnabled()
  })

  it.each([
    ["guest", "signed_out", "account.login"],
    ["free", "membership_required", "action.upgrade"],
  ])("tells a %s account what it needs before anything is started", async (who, notice, label) => {
    mocks.audience.current = who
    renderControl()
    expect(await screen.findByText(`liveCaptions.notice.${notice}`)).toBeInTheDocument()
    expect(await screen.findByRole("button", { name: label })).toBeInTheDocument()
  })

  it("offers to start while the account is not known", async () => {
    mocks.audience.current = undefined
    renderControl()
    expect(await screen.findByRole("button", { name: "popup.liveCaptions.start" })).toBeEnabled()
  })

  it("says why captions stopped while the popup was closed, and what to do", async () => {
    lastNotice = "quota_exhausted"
    renderControl()
    expect(await screen.findByText("liveCaptions.notice.quota_exhausted")).toBeInTheDocument()
    expect(await screen.findByRole("button", { name: "more minutes" })).toBeInTheDocument()
  })

  it("turns the microphone on, and starts again what runs on this tab", async () => {
    mocks.granted.current = true
    session = running()
    renderControl()
    await screen.findByRole("button", { name: "popup.liveCaptions.stop" })
    fireEvent.click(screen.getByRole("switch"))
    await waitFor(() => expect(mocks.setWanted).toHaveBeenCalledWith(true))
    await waitFor(() => expect(mocks.send).toHaveBeenCalledWith("liveCaptionsStart", { tabId: 1 }))
  })

  it("has a page of ours ask for a microphone that is not allowed yet", async () => {
    mocks.granted.current = false
    renderControl()
    fireEvent.click(await screen.findByRole("switch"))
    await waitFor(() =>
      expect(mocks.openInNewTab).toHaveBeenCalledWith("chrome-extension://id/microphone.html"),
    )
    expect(mocks.setWanted).not.toHaveBeenCalled()
  })

  it("says so when the captions that run don't hear the microphone", async () => {
    session = running({ microphone: "unavailable" })
    renderControl()
    expect(await screen.findByText("liveCaptions.microphone.unavailable")).toBeInTheDocument()
  })
})
