// @vitest-environment jsdom
import type { PopupHost } from "../../host/types"
import type { LiveCaptionsState } from "@/utils/live-captions/protocol"
import { fireEvent, render, screen, waitFor } from "@testing-library/react"
import { createStore, Provider } from "jotai"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { isCurrentSiteInBlacklistAtom } from "../../atoms/site-control"
import { popupHost, setPopupHost } from "../../host"
import { LiveCaptionsControl } from "../live-captions-control"

const mocks = vi.hoisted(() => ({
  send: vi.fn<(type: string, data?: unknown) => Promise<unknown>>(),
  toast: vi.fn<(toast: { title: string }) => void>(),
}))

vi.mock("@/utils/live-captions/messages", () => ({ sendLiveCaptionsMessage: mocks.send }))
vi.mock("@/components/ui/base-ui/toast", () => ({ toastManager: { add: mocks.toast } }))
vi.mock("@/utils/i18n", () => ({
  getUiLocale: () => "en",
  i18n: { t: (key: string, values?: unknown[]) => [key, ...(values ?? [])].join(" ") },
}))

let session: LiveCaptionsState | null
let startAnswer: unknown
const toolbar = popupHost()

beforeEach(() => {
  vi.clearAllMocks()
  session = null
  startAnswer = { ok: true }
  setPopupHost({ kind: "toolbar", readTab: async () => ({ id: 1, url: "" }) } as PopupHost)
  mocks.send.mockImplementation(async (type) => {
    if (type === "liveCaptionsState") return session
    if (type === "liveCaptionsStart") return startAnswer
    return undefined
  })
})
afterEach(() => setPopupHost(toolbar))

const running = (over: Partial<LiveCaptionsState> = {}): LiveCaptionsState => ({
  tabId: 1,
  language: "en",
  phase: "listening",
  silent: false,
  remainingSec: 725,
  ...over,
})

describe("LiveCaptionsControl", () => {
  it("shows that it is listening, the minutes left, and a stop button", async () => {
    session = running()
    render(<LiveCaptionsControl />)
    expect(await screen.findByText("popup.liveCaptions.status.listening")).toBeInTheDocument()
    expect(screen.getByText("popup.liveCaptions.status.remaining 12")).toBeInTheDocument()
    fireEvent.click(screen.getByRole("button", { name: "popup.liveCaptions.stop" }))
    await waitFor(() => expect(mocks.send).toHaveBeenCalledWith("liveCaptionsStop"))
  })

  it.each([
    [{ silent: true }, "popup.liveCaptions.status.silent"],
    [{ phase: "reconnecting" }, "popup.liveCaptions.status.reconnecting"],
    [{ tabId: 2 }, "popup.liveCaptions.status.otherTab"],
  ] as const)("says what is going on for %o", async (over, text) => {
    session = running(over)
    render(<LiveCaptionsControl />)
    expect(await screen.findByText(text)).toBeInTheDocument()
  })

  it("can't be started where Read Frog is off for the site, but can be stopped", async () => {
    const store = createStore()
    store.set(isCurrentSiteInBlacklistAtom, true)
    const ui = (
      <Provider store={store}>
        <LiveCaptionsControl />
      </Provider>
    )
    const { unmount } = render(ui)
    expect(await screen.findByRole("button", { name: "popup.liveCaptions.start" })).toBeDisabled()
    unmount()

    session = running()
    render(ui)
    expect(await screen.findByRole("button", { name: "popup.liveCaptions.stop" })).toBeEnabled()
  })

  it("says why it did not start", async () => {
    startAnswer = { ok: false, error: "failed" }
    render(<LiveCaptionsControl />)
    fireEvent.click(await screen.findByRole("button", { name: "popup.liveCaptions.start" }))
    await waitFor(() =>
      expect(mocks.toast).toHaveBeenCalledWith({
        type: "error",
        title: "liveCaptions.notice.failed",
      }),
    )
  })
})
