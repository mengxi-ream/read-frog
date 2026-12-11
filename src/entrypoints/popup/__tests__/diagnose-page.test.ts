// @vitest-environment jsdom
import type { Config } from "@/types/config/config"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { browser } from "#imports"
import { DEFAULT_CONFIG } from "@/utils/constants/config"
import { diagnoseCurrentPage } from "../diagnose-page"

const mocks = vi.hoisted(() => ({
  sendMessage: vi.fn<(...args: any[]) => Promise<unknown>>(),
  toastAdd: vi.fn<(toast: any) => string>(() => "toast"),
  getLocalConfig: vi.fn<() => Promise<Config | null>>(),
}))

vi.mock("@/utils/message", () => ({ sendMessage: mocks.sendMessage }))
vi.mock("@/components/ui/base-ui/toast", () => ({ toastManager: { add: mocks.toastAdd } }))
vi.mock("@/utils/i18n", () => ({ i18n: { t: (key: string) => key } }))
vi.mock("@/utils/config/storage", () => ({ getLocalConfig: mocks.getLocalConfig }))

const TAB = { id: 7, url: "https://x.com/jack/status/20" }
// What Chrome answers when no script in the tab listens, e.g. one open since an update.
const NO_RECEIVER = new Error("Could not establish connection. Receiving end does not exist.")

function blacklisting(pattern: string): Config {
  return {
    ...DEFAULT_CONFIG,
    siteControl: { ...DEFAULT_CONFIG.siteControl, mode: "blacklist", blacklistPatterns: [pattern] },
  }
}

let closeSpy: ReturnType<typeof vi.spyOn>

beforeEach(() => {
  vi.spyOn(browser.tabs, "query").mockResolvedValue([TAB] as any)
  vi.spyOn(browser.tabs, "reload").mockResolvedValue(undefined)
  vi.spyOn(browser.scripting, "executeScript").mockResolvedValue([] as any)
  closeSpy = vi.spyOn(window, "close").mockImplementation(() => {})
  mocks.getLocalConfig.mockResolvedValue(DEFAULT_CONFIG)
})

afterEach(() => {
  vi.restoreAllMocks()
  vi.clearAllMocks()
})

describe("diagnoseCurrentPage", () => {
  it("opens the panel in the top frame and closes the popup", async () => {
    mocks.sendMessage.mockResolvedValue(undefined)

    await diagnoseCurrentPage()

    expect(mocks.sendMessage).toHaveBeenCalledExactlyOnceWith(
      "togglePageTranslationDiagnostics",
      undefined,
      { tabId: 7, frameId: 0 },
    )
    expect(closeSpy).toHaveBeenCalledOnce()
    expect(mocks.toastAdd).not.toHaveBeenCalled()
  })

  it("offers a refresh where Read Frog can run but nothing on the page answered", async () => {
    mocks.sendMessage.mockRejectedValue(NO_RECEIVER)

    await diagnoseCurrentPage()

    expect(browser.scripting.executeScript).toHaveBeenCalledWith(
      expect.objectContaining({ target: { tabId: 7, frameIds: [0] } }),
    )
    expect(mocks.toastAdd).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        type: "error",
        title: "pageDiagnosis.refreshNeeded",
        actionProps: expect.objectContaining({ children: "pageDiagnosis.refresh" }),
      }),
    )
    expect(closeSpy).not.toHaveBeenCalled()

    mocks.toastAdd.mock.calls[0]![0].actionProps.onClick()
    expect(browser.tabs.reload).toHaveBeenCalledExactlyOnceWith(7)
    await vi.waitFor(() => expect(closeSpy).toHaveBeenCalledOnce())
  })

  it("says Read Frog can't run where the browser keeps extensions out", async () => {
    mocks.sendMessage.mockRejectedValue(NO_RECEIVER)
    vi.mocked(browser.scripting.executeScript).mockRejectedValue(
      new Error("The extensions gallery cannot be scripted."),
    )

    await diagnoseCurrentPage()

    expect(mocks.toastAdd).toHaveBeenCalledExactlyOnceWith({
      type: "error",
      title: "pageDiagnosis.unavailable",
    })
  })

  it("says Read Frog can't run on a site the user turned it off for", async () => {
    mocks.sendMessage.mockRejectedValue(NO_RECEIVER)
    mocks.getLocalConfig.mockResolvedValue(blacklisting("x.com"))

    await diagnoseCurrentPage()

    expect(browser.scripting.executeScript).not.toHaveBeenCalled()
    expect(mocks.toastAdd).toHaveBeenCalledExactlyOnceWith({
      type: "error",
      title: "pageDiagnosis.unavailable",
    })
  })

  it("says Read Frog can't run when there is no tab to diagnose", async () => {
    vi.mocked(browser.tabs.query).mockResolvedValue([] as any)

    await diagnoseCurrentPage()

    expect(mocks.sendMessage).not.toHaveBeenCalled()
    expect(mocks.toastAdd).toHaveBeenCalledExactlyOnceWith({
      type: "error",
      title: "pageDiagnosis.unavailable",
    })
  })
})
