// @vitest-environment jsdom
import type { DifficultWordsSurface } from "@/utils/difficult-words/types"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { difficultWordsTab } from "@/utils/difficult-words/tab-state"
import { deliverPageToolsRequest } from "@/utils/page-tools"
import { bindPageButton } from "../page-button"

const mocks = vi.hoisted(() => ({ origins: [] as string[] }))

vi.mock("@/env", () => ({
  env: {
    get WXT_OFFICIAL_SITE_ORIGINS() {
      return mocks.origins
    },
  },
}))
vi.mock("@/utils/message", () => ({ sendMessage: vi.fn<() => void>() }))

const setEnabled = vi.fn<(enabled: boolean, surface: DifficultWordsSurface) => Promise<void>>()
let told: unknown[]
let unbind = () => {}

const press = (enabled?: boolean) =>
  deliverPageToolsRequest({
    source: "read-frog-page",
    protocolVersion: 1,
    type: "pageDifficultWords",
    data: { enabled },
  })
const settle = async () => await new Promise((resolve) => setTimeout(resolve))

beforeEach(() => {
  mocks.origins = [location.origin]
  told = []
  vi.spyOn(window, "postMessage").mockImplementation((message) => {
    told.push(message.data)
  })
  setEnabled.mockReset().mockImplementation(async (enabled) => {
    await Promise.resolve()
    difficultWordsTab.update({ enabled, count: 0 })
  })
})

afterEach(() => {
  unbind()
  difficultWordsTab.update({ enabled: false, count: 0 })
  delete window.__READ_FROG_PAGE_TOOLS__
  vi.restoreAllMocks()
})

describe("a page's own button for marking", () => {
  it("switches marking, also when pressed before the scan had loaded, and answers once it has", async () => {
    press(true)
    unbind = bindPageButton(setEnabled)
    expect(setEnabled).toHaveBeenCalledExactlyOnceWith(true, "website")
    expect(told).toEqual([])
    await settle()
    expect(told.at(-1)).toEqual({ enabled: true, count: 0 })
  })

  it("answers a press that changed nothing, as from a reader who has to sign in first", async () => {
    setEnabled.mockResolvedValue(undefined)
    unbind = bindPageButton(setEnabled)
    press(true)
    await settle()
    expect(told).toEqual([{ enabled: false, count: 0 }])
  })

  it("only answers when only asked, and tells of every change, whoever makes it", async () => {
    unbind = bindPageButton(setEnabled)
    press()
    await settle()
    expect(setEnabled).not.toHaveBeenCalled()

    difficultWordsTab.update({ enabled: true, count: 0 })
    difficultWordsTab.update({ count: 12 })
    difficultWordsTab.update({ enabled: false, count: 0 })
    expect(told).toEqual([
      { enabled: false, count: 0 },
      { enabled: true, count: 0 },
      { enabled: true, count: 12 },
      { enabled: false, count: 0 },
    ])
  })

  it("is not there on any other site: nothing is posted to its pages", () => {
    mocks.origins = ["https://www.readfrog.app"]
    unbind = bindPageButton(setEnabled)
    difficultWordsTab.update({ enabled: true, count: 3 })
    expect(told).toEqual([])
  })
})
