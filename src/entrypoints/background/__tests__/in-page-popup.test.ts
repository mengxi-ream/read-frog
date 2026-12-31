import { beforeEach, describe, expect, it, vi } from "vitest"
import { fakeBrowser } from "wxt/testing/fake-browser"
import { storage } from "#imports"
import { sendMessage } from "@/utils/message"
import { setPageTranslationEnabled } from "@/utils/page-translation-state"
import { setupInPagePopupMessageHandler } from "../in-page-popup"

vi.mock("@/utils/message", () => ({
  sendMessage: vi.fn<(...args: any[]) => any>(),
}))

const openKey = (tabId: number) => `session:inPagePopup:${tabId}` as const
const tab = { id: 7, windowId: 3, url: "https://www.lemonde.fr/article" }

beforeEach(() => {
  fakeBrowser.reset()
  vi.mocked(sendMessage).mockReset()
})

function setup() {
  const handlers = new Map<string, (message: any) => any>()
  const removed: Array<(tabId: number) => void> = []
  setupInPagePopupMessageHandler({
    registerMessageHandler: ((type: string, handler: (message: any) => any) => {
      handlers.set(type, handler)
    }) as any,
    windows: { get: async () => ({ type: "popup" }) },
    tabs: { onRemoved: { addListener: (listener) => removed.push(listener) } },
  })
  const ask = (type: string, sender: object, data?: unknown) =>
    handlers.get(type)?.({ sender, data })
  return { ask, removed }
}

describe("the popup in a page", () => {
  it("keeps the token of a popup opened again when the one before it says it closed", async () => {
    const { ask } = setup()
    const first = await ask("openInPagePopup", { tab, frameId: 0 })
    const second = await ask("openInPagePopup", { tab, frameId: 0 })
    expect(second).not.toBe(first)

    await ask("inPagePopupClosed", { tab, frameId: 0 }, { token: first })
    await expect(storage.getItem(openKey(7))).resolves.toBe(second)
    await ask("inPagePopupClosed", { tab, frameId: 0 }, { token: second })
    await expect(storage.getItem(openKey(7))).resolves.toBeNull()
  })

  it("keeps the token of a popup opened again while the one before it is still closing", async () => {
    const { ask } = setup()
    const first = await ask("openInPagePopup", { tab, frameId: 0 })

    const [, second] = await Promise.all([
      ask("inPagePopupClosed", { tab, frameId: 0 }, { token: first }),
      ask("openInPagePopup", { tab, frameId: 0 }),
    ])
    await expect(storage.getItem(openKey(7))).resolves.toBe(second)
  })

  it("opens one only for a tab's top frame", async () => {
    const { ask } = setup()
    await expect(ask("openInPagePopup", { tab, frameId: 2 })).resolves.toBeNull()
    await expect(storage.getItem(openKey(7))).resolves.toBeNull()
  })

  it("tells the popup in a page about its tab while the tab's popup is open, as Firefox lets it read none of it", async () => {
    const { ask, removed } = setup()
    await expect(ask("getInPagePopupHost", { tab, frameId: 4 })).resolves.toBeNull()

    const token = await ask("openInPagePopup", { tab, frameId: 0 })
    await setPageTranslationEnabled(7, true)
    await expect(ask("getInPagePopupHost", { tab, frameId: 4 })).resolves.toEqual({
      tabId: 7,
      windowId: 3,
      windowType: "popup",
      url: "https://www.lemonde.fr/article",
      pageTranslationEnabled: true,
      token,
    })

    for (const listener of removed) listener(7)
    await vi.waitFor(async () => expect(await storage.getItem(openKey(7))).toBeNull())
  })

  it("asks the top frame of the popup's own tab what the popup can't ask it in Firefox and Safari", async () => {
    const { ask } = setup()
    vi.mocked(sendMessage).mockResolvedValue({ enabled: true, count: 12 })

    await expect(ask("getOwnTabDifficultWordsState", { tab, frameId: 4 })).resolves.toEqual({
      enabled: true,
      count: 12,
    })
    expect(sendMessage).toHaveBeenLastCalledWith("getDifficultWordsState", undefined, {
      tabId: 7,
      frameId: 0,
    })
    await ask("setOwnTabDifficultWordsEnabled", { tab, frameId: 4 }, { enabled: false })
    expect(sendMessage).toHaveBeenLastCalledWith(
      "setDifficultWordsEnabled",
      { enabled: false },
      { tabId: 7, frameId: 0 },
    )
    vi.mocked(sendMessage).mockResolvedValue({ available: true, enabled: false, adapted: false })
    await expect(ask("getOwnTabMangaState", { tab, frameId: 4 })).resolves.toEqual({
      available: true,
      enabled: false,
      adapted: false,
    })
    expect(sendMessage).toHaveBeenLastCalledWith("getMangaTabState", undefined, {
      tabId: 7,
      frameId: 0,
    })
    await ask("setOwnTabMangaEnabled", { tab, frameId: 4 }, { enabled: true })
    expect(sendMessage).toHaveBeenLastCalledWith(
      "setMangaEnabled",
      { enabled: true },
      { tabId: 7, frameId: 0 },
    )
    await ask("undoOwnTabMangaAdaptation", { tab, frameId: 4 })
    expect(sendMessage).toHaveBeenLastCalledWith("undoMangaAdaptation", undefined, {
      tabId: 7,
      frameId: 0,
    })
    await ask("toggleOwnTabPageTranslationDiagnostics", { tab, frameId: 4 })
    expect(sendMessage).toHaveBeenLastCalledWith("togglePageTranslationDiagnostics", undefined, {
      tabId: 7,
      frameId: 0,
    })

    expect(() => ask("getOwnTabDifficultWordsState", {})).toThrow("The popup's tab is unknown")
    expect(() => ask("getOwnTabMangaState", {})).toThrow("The popup's tab is unknown")
  })
})
