// @vitest-environment jsdom
import type { Config } from "@/types/config/config"
import { pageToolsExtensionMessageSchema } from "@read-frog/definitions"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { getLocalConfig } from "@/utils/config/storage"
import { DEFAULT_CONFIG } from "@/utils/constants/config"
import { setFeatureOn } from "@/utils/features"
import { sendMessage } from "@/utils/message"
import { onPageToolsRequest } from "@/utils/page-tools"
import { handlePageToolsRequest, parsePageToolsRequest, readPageToolsFeatures } from "./page-tools"

const mocks = vi.hoisted(() => ({ highlightApi: true }))

vi.mock("@/utils/annotate/marks", () => ({ supportsHighlightApi: () => mocks.highlightApi }))
vi.mock("@/utils/config/storage", () => ({
  getLocalConfig: vi.fn<() => Promise<Config | null>>(),
}))
vi.mock("@/utils/message", () => ({ sendMessage: vi.fn<(...args: any[]) => any>() }))

const pageWindow = {}
const askMessage = (question = "Why is it B?") => ({
  source: "read-frog-page",
  protocolVersion: 1,
  type: "pageAskChat",
  data: { requestId: "r1", question },
})

function stored(config: Config | null) {
  vi.mocked(getLocalConfig).mockResolvedValue(config)
}

/** The default config with a feature's switch turned off. */
function without(feature: Parameters<typeof setFeatureOn>[0]): Config {
  const merge = (base: any, patch: any): any =>
    typeof patch === "object"
      ? {
          ...base,
          ...Object.fromEntries(Object.keys(patch).map((k) => [k, merge(base[k], patch[k])])),
        }
      : patch
  return merge(DEFAULT_CONFIG, setFeatureOn(feature, false))
}

const saveMessage = {
  source: "read-frog-page",
  protocolVersion: 1,
  type: "pageSaveWords",
  data: {
    requestId: "r2",
    words: [
      {
        id: "00000000-0000-4000-8000-000000000001",
        text: "suit",
        sentence: "The suit was dropped.",
        origin: { url: "https://readfrog.app/zh/kaoyan", title: "2010" },
      },
    ],
  },
}

/** Asks Chat as the page does, and gives what the page is told. */
async function ask(question?: string) {
  const posted = vi.spyOn(window, "postMessage").mockImplementation(() => {})
  await handlePageToolsRequest(
    parsePageToolsRequest({ source: pageWindow, data: askMessage(question) }, pageWindow)!,
  )
  expect(posted).toHaveBeenCalledOnce()
  return pageToolsExtensionMessageSchema.parse(posted.mock.calls[0]![0]).data
}

beforeEach(() => {
  stored(DEFAULT_CONFIG)
  vi.stubGlobal("navigator", { userAgent: "Chrome", userActivation: { isActive: true } })
  vi.mocked(sendMessage)
    .mockReset()
    .mockResolvedValue({ ok: true, shown: true } as never)
})

afterEach(() => {
  mocks.highlightApi = true
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe("what a page can ask for", () => {
  it.each([
    ["nothing switched off", DEFAULT_CONFIG, ["difficultWords", "marks", "chat"]],
    ["no settings stored yet", null, ["difficultWords", "marks", "chat"]],
    ["the scan off", without("difficultWords"), ["marks", "chat"]],
    // Highlights, their meanings and saved words are the page's, not the toolbar's.
    ["annotation off", without("selectionToolbar.annotation"), ["difficultWords", "marks", "chat"]],
    ["the toolbar off", without("selectionToolbar"), ["difficultWords", "marks", "chat"]],
    ["the side panel off", without("sidePanel"), ["difficultWords", "marks"]],
  ])("with %s", async (_, config, features) => {
    stored(config)
    expect(await readPageToolsFeatures()).toEqual(features)
  })

  it("is nothing on a site the extension is turned off for", async () => {
    stored({
      ...DEFAULT_CONFIG,
      siteControl: { ...DEFAULT_CONFIG.siteControl, blacklistPatterns: [location.hostname] },
    })
    expect(await readPageToolsFeatures()).toEqual([])
  })

  it("leaves out the scan where the browser can't paint its marks, and Chat on a phone", async () => {
    mocks.highlightApi = false
    vi.stubGlobal("navigator", { userAgent: "Mozilla/5.0 (Linux; Android 16) Firefox/160" })
    expect(await readPageToolsFeatures()).toEqual(["marks"])
  })

  it("is nothing when the settings can't be read: the page still gets its answer", async () => {
    vi.mocked(getLocalConfig).mockRejectedValue(new Error("Extension context invalidated."))
    expect(await readPageToolsFeatures()).toEqual([])
  })
})

describe("parsePageToolsRequest", () => {
  it("reads the page's own requests, and no other window's, other messages or a newer protocol", () => {
    const data = askMessage()
    expect(parsePageToolsRequest({ source: pageWindow, data }, pageWindow)).toEqual(data)
    expect(parsePageToolsRequest({ source: {}, data }, pageWindow)).toBeNull()
    for (const other of [
      { ...data, protocolVersion: 2 },
      { ...data, source: "read-frog-ext" },
      { source: "read-frog-page", type: "getPinState" },
      null,
    ]) {
      expect(parsePageToolsRequest({ source: pageWindow, data: other }, pageWindow)).toBeNull()
    }
  })
})

describe("a question from a page", () => {
  it("goes to Chat, and the page hears whether the panel shows it", async () => {
    vi.mocked(sendMessage).mockResolvedValue({ ok: true, shown: false })
    expect(await ask()).toEqual({ requestId: "r1", sent: true, shown: false })
    expect(sendMessage).toHaveBeenCalledExactlyOnceWith("chatFollowUp", {
      question: "Why is it B?",
    })
  })

  it("is refused without the reader's press, with the side panel off since, and when blank", async () => {
    vi.stubGlobal("navigator", { userAgent: "Chrome", userActivation: { isActive: false } })
    expect(await ask()).toEqual({ requestId: "r1", sent: false, shown: false })
    vi.mocked(window.postMessage).mockClear()

    vi.stubGlobal("navigator", { userAgent: "Chrome", userActivation: { isActive: true } })
    stored(without("sidePanel"))
    expect(await ask()).toEqual({ requestId: "r1", sent: false, shown: false })
    vi.mocked(window.postMessage).mockClear()

    stored(DEFAULT_CONFIG)
    expect(await ask("  ")).toEqual({ requestId: "r1", sent: false, shown: false })
    expect(sendMessage).not.toHaveBeenCalled()
  })

  it("is answered when the background can't be reached", async () => {
    vi.mocked(sendMessage).mockRejectedValue(new Error("no receiver"))
    expect(await ask()).toEqual({ requestId: "r1", sent: false, shown: false })
  })
})

describe("words to save", () => {
  const send = async () => {
    const posted = vi.spyOn(window, "postMessage").mockImplementation(() => {})
    const handle = vi.fn<(request: unknown) => void>()
    const stop = onPageToolsRequest("pageSaveWords", handle)
    await handlePageToolsRequest(
      parsePageToolsRequest({ source: pageWindow, data: saveMessage }, pageWindow)!,
    )
    stop()
    return {
      handle,
      told: posted.mock.calls.map(([message]) => pageToolsExtensionMessageSchema.parse(message)),
    }
  }

  it("go to the content runtime on the reader's press", async () => {
    const { handle, told } = await send()
    expect(handle).toHaveBeenCalledExactlyOnceWith(saveMessage)
    expect(told).toEqual([])
  })

  it("are refused without it: each one costs the reader", async () => {
    vi.stubGlobal("navigator", { userAgent: "Chrome", userActivation: { isActive: false } })
    const { handle, told } = await send()
    expect(handle).not.toHaveBeenCalled()
    expect(told.map(({ data }) => data)).toEqual([
      { requestId: "r2", status: "blocked", saved: [], failed: [] },
    ])
  })
})
