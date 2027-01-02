import { beforeEach, describe, expect, it, onTestFinished, vi } from "vitest"
import { fakeBrowser } from "wxt/testing/fake-browser"
import { storage } from "#imports"
import { readPageState } from "@/utils/chat/page-state"
import { sendMessage } from "@/utils/message"
import { createInPagePanels, setupInPagePanelMessageHandler } from "../in-page-panel"

vi.mock("@/utils/message", () => ({
  sendMessage: vi.fn<(...args: any[]) => any>(),
}))

vi.mock("@/utils/chat/page-state", () => ({
  readPageState: vi.fn<(tabId: number) => Promise<unknown>>(async () => ({
    readable: true,
    selection: "aplomb",
    highlights: [],
  })),
}))

const TOP_FRAME = { tabId: 7, frameId: 0 }
const openKey = (tabId: number) => `session:inPagePanel:${tabId}` as const
const NEXT_PAGE = { url: "https://www.liberation.fr/", reloaded: false }
const chatKey = (tabId: number) => `session:inPagePanelChat:${tabId}` as const

beforeEach(() => {
  fakeBrowser.reset()
  vi.mocked(sendMessage).mockReset()
})

describe("the panels in pages", () => {
  it("opens a tab's panel with a token kept before the page is told, and forgets it when the panel closes", async () => {
    const panels = createInPagePanels()
    const kept: Array<string | null> = []
    vi.mocked(sendMessage).mockImplementation(async () => {
      // The panel the page loads asks for the token straight away.
      kept.push(await storage.getItem<string>(openKey(7)))
      return kept.length === 1 ? "opened" : "closed"
    })

    await expect(panels.toggle(7)).resolves.toEqual({ ok: true, action: "opened" })
    const token = kept[0]
    expect(token).toMatch(/^[\da-f-]{36}$/)
    expect(sendMessage).toHaveBeenLastCalledWith("toggleInPagePanel", { token }, TOP_FRAME)
    await expect(storage.getItem(openKey(7))).resolves.toBe(token)

    await expect(panels.toggle(7)).resolves.toEqual({ ok: true, action: "closed" })
    expect(sendMessage).toHaveBeenLastCalledWith("toggleInPagePanel", { token }, TOP_FRAME)
    await expect(storage.getItem(openKey(7))).resolves.toBeNull()
  })

  it("forgets a new token where the page can't show the panel, as a page the browser keeps extensions out of", async () => {
    const panels = createInPagePanels()
    vi.mocked(sendMessage).mockRejectedValueOnce(
      new Error("Could not establish connection. Receiving end does not exist."),
    )

    await expect(panels.toggle(7)).resolves.toEqual({ ok: false, reason: "toggle-failed" })
    await expect(storage.getItem(openKey(7))).resolves.toBeNull()

    vi.mocked(sendMessage).mockResolvedValueOnce(undefined)
    await expect(panels.toggle(7)).resolves.toEqual({ ok: false, reason: "toggle-failed" })
    await expect(panels.show(7)).resolves.toBe(false)
    await expect(storage.getItem(openKey(7))).resolves.toBeNull()
  })

  it("keeps an open panel's token when its page doesn't answer, for the tab's next page to open it again", async () => {
    const panels = createInPagePanels()
    await storage.setItem(openKey(7), "the-token")
    vi.mocked(sendMessage).mockRejectedValue(new Error("The page is unloading"))

    await expect(panels.toggle(7)).resolves.toEqual({ ok: false, reason: "toggle-failed" })
    await expect(panels.show(7)).resolves.toBe(false)
    await expect(storage.getItem(openKey(7))).resolves.toBe("the-token")
  })

  it("shows a tab's panel with what it is handed, opening it if it is closed", async () => {
    const panels = createInPagePanels()
    await storage.setItem(openKey(7), "the-token")
    vi.mocked(sendMessage).mockResolvedValue(true)
    const pushes = [
      { kind: "tool" as const, request: { tool: "translate" as const, via: "shortcut" as const } },
    ]

    await expect(panels.show(7, pushes)).resolves.toBe(true)
    expect(sendMessage).toHaveBeenCalledWith(
      "showInPagePanel",
      { token: "the-token", pushes },
      TOP_FRAME,
    )
  })

  it("hands a push only to a tab whose panel is open, and doesn't mind a page that is gone", async () => {
    const panels = createInPagePanels()
    const push = { kind: "selection" as const, text: "aplomb" }

    await panels.push(7, push)
    expect(sendMessage).not.toHaveBeenCalled()

    await storage.setItem(openKey(7), "the-token")
    vi.mocked(sendMessage).mockRejectedValue(new Error("No tab with id: 7"))
    await expect(panels.push(7, push)).resolves.toBeUndefined()
    expect(sendMessage).toHaveBeenCalledWith("pushToInPagePanel", push, TOP_FRAME)
  })

  it("keeps the conversation a tab's panel is to show", async () => {
    await createInPagePanels().showConversation(7, "chat-1")

    await expect(storage.getItem(chatKey(7))).resolves.toBe("chat-1")
  })

  // A held Translate key: two shows before the first is answered.
  it("gives a tab's shows and toggles that overlap one token, which the panel connects with", async () => {
    const panels = createInPagePanels()
    vi.mocked(sendMessage).mockImplementation(async (type) =>
      type === "toggleInPagePanel" ? "opened" : true,
    )
    const tool = {
      kind: "tool" as const,
      request: { tool: "translate" as const, via: "shortcut" as const },
    }

    await Promise.all([panels.toggle(7), panels.show(7, [tool]), panels.show(7, [tool])])

    const tokens = vi
      .mocked(sendMessage)
      .mock.calls.map(([, data]) => (data as { token: string }).token)
    expect(tokens).toHaveLength(3)
    expect(new Set(tokens).size).toBe(1)
    await expect(storage.getItem(openKey(7))).resolves.toBe(tokens[0])
  })

  it("opens nothing while simple mode has the side panel off, and forgets the tab's panel", async () => {
    const panels = createInPagePanels({ sidePanelOn: async () => false })
    await storage.setItem(openKey(7), "the-token")

    await expect(panels.toggle(7)).resolves.toEqual({ ok: false, reason: "toggle-failed" })
    await expect(panels.show(7)).resolves.toBe(false)
    expect(sendMessage).not.toHaveBeenCalled()
    await expect(storage.getItem(openKey(7))).resolves.toBeNull()
  })

  it("has the tab's next page open its panel again, until simple mode turns the side panel off", async () => {
    let on = true
    const panels = createInPagePanels({ sidePanelOn: async () => on })
    await storage.setItem(openKey(7), "the-token")

    await expect(panels.reopenToken(7, NEXT_PAGE)).resolves.toBe("the-token")
    on = false
    await expect(panels.reopenToken(7, NEXT_PAGE)).resolves.toBeNull()
    await expect(storage.getItem(openKey(7))).resolves.toBeNull()
  })

  // Tabs moved into a browser window, whose own panel serves them now.
  it("takes the open panels of the tabs it is given off their pages, and forgets them", async () => {
    const panels = createInPagePanels()
    await storage.setItem(openKey(7), "the-token")
    await storage.setItem(openKey(9), "another-token")
    vi.mocked(sendMessage)
      .mockResolvedValue(undefined)
      .mockRejectedValueOnce(new Error("The page is unloading"))

    await panels.giveWay([7, 8, 9])

    expect(vi.mocked(sendMessage).mock.calls).toEqual([
      ["closeInPagePanel", undefined, TOP_FRAME],
      ["closeInPagePanel", undefined, { tabId: 9, frameId: 0 }],
    ])
    await expect(storage.getItem(openKey(7))).resolves.toBeNull()
    await expect(storage.getItem(openKey(9))).resolves.toBeNull()
    // The next page of the tab doesn't open it again.
    await expect(panels.reopenToken(7, NEXT_PAGE)).resolves.toBeNull()
  })
})

describe("what the shells and the panels in pages ask the background", () => {
  function setup() {
    const handlers = new Map<string, (message: any) => any>()
    const updated: Array<(tabId: number, changeInfo: object, tab: object) => void> = []
    const removed: Array<(tabId: number) => void> = []
    const panels = createInPagePanels()
    const show = vi.spyOn(panels, "show").mockResolvedValue(true)
    const push = vi.spyOn(panels, "push").mockResolvedValue()
    setupInPagePanelMessageHandler({
      panels,
      registerMessageHandler: ((type: string, handler: (message: any) => any) => {
        handlers.set(type, handler)
      }) as any,
      tabs: {
        onUpdated: {
          addListener: (listener) => updated.push(listener),
        },
        onRemoved: { addListener: (listener) => removed.push(listener) },
      },
    })
    const ask = (type: string, sender: object, data?: unknown) =>
      handlers.get(type)?.({ sender, data })
    return { ask, show, push, updated, removed }
  }

  const tab = { id: 7, windowId: 3, title: "Le Monde", url: "https://www.lemonde.fr/" }

  it("tells the panel in a page which tab it is in, while that tab's panel is open", async () => {
    const { ask } = setup()
    await expect(ask("getInPagePanelHost", { tab, frameId: 4 })).resolves.toBeNull()

    await storage.setItem(openKey(7), "the-token")
    await expect(ask("getInPagePanelHost", { tab, frameId: 4 })).resolves.toEqual({
      tabId: 7,
      windowId: 3,
      token: "the-token",
      page: { title: "Le Monde", url: "https://www.lemonde.fr/" },
    })
    await expect(ask("getInPagePanelHost", { tab: { id: 7 } })).resolves.toBeNull()
  })

  it("tells only the tab's top frame to open its panel again on the tab's next page", async () => {
    const { ask } = setup()
    await storage.setItem(openKey(7), "the-token")
    const reopen = (frameId: number) =>
      ask("getInPagePanelToReopen", { tab, frameId }, { reloaded: false })

    await expect(reopen(0)).resolves.toBe("the-token")
    await expect(reopen(2)).resolves.toBeNull()
  })

  it("opens a phone's panel again on the page it was open on, and on no other, which it would cover", async () => {
    vi.stubGlobal("navigator", { userAgent: "Mozilla/5.0 (Android 16; Mobile; rv:162.0)" })
    onTestFinished(() => {
      vi.unstubAllGlobals()
    })
    const { ask } = setup()
    const reopen = (url: string, reloaded = false) =>
      ask("getInPagePanelToReopen", { tab: { ...tab, url }, frameId: 0 }, { reloaded })
    const open = async (url: string) => {
      await storage.setItem(openKey(7), "the-token")
      await ask("getInPagePanelHost", { tab: { ...tab, url }, frameId: 4 })
    }

    // The browser let go of the tab while another app was in front, and loads it again.
    await open(tab.url)
    await expect(reopen(tab.url)).resolves.toBe("the-token")
    // The page moved on by itself under the panel, and was then reloaded.
    await expect(reopen("https://www.lemonde.fr/article", true)).resolves.toBe("the-token")

    await expect(reopen("https://www.liberation.fr/")).resolves.toBeNull()
    await expect(reopen(tab.url)).resolves.toBeNull()
  })

  it("forgets a panel the page closed", async () => {
    const { ask } = setup()
    await storage.setItem(openKey(7), "the-token")

    await ask("inPagePanelClosed", { tab, frameId: 0 })
    await expect(storage.getItem(openKey(7))).resolves.toBeNull()
  })

  it("keeps each tab's conversation apart", async () => {
    const { ask } = setup()

    await ask("setInPagePanelChat", { tab }, { chatId: "chat-1" })
    await expect(ask("getInPagePanelChat", { tab })).resolves.toBe("chat-1")
    await expect(ask("getInPagePanelChat", { tab: { ...tab, id: 8 } })).resolves.toBeNull()
  })

  it("reads the page of the panel's own tab", async () => {
    const { ask } = setup()

    await expect(ask("readInPagePanelPageState", { tab })).resolves.toEqual({
      readable: true,
      selection: "aplomb",
      highlights: [],
    })
    expect(readPageState).toHaveBeenCalledWith(7)
    await expect(ask("readInPagePanelPageState", {})).rejects.toThrow("The panel's tab is unknown")
  })

  it("hands a page's selection to the panel of its tab", async () => {
    const { ask, push } = setup()

    await ask("sidePanelSelectionChanged", { tab, frameId: 5 }, { text: "aplomb" })
    expect(push).toHaveBeenCalledWith(7, { kind: "selection", text: "aplomb" })
  })

  it("tells the panel where its tab went, and forgets the tab once it closes", async () => {
    const { updated, removed, push } = setup()

    updated[0]?.(7, { status: "loading" }, tab)
    expect(push).not.toHaveBeenCalled()
    updated[0]?.(
      7,
      { url: "https://www.liberation.fr/" },
      { title: "", url: "https://www.liberation.fr/" },
    )
    updated[0]?.(
      7,
      { title: "Libération" },
      { title: "Libération", url: "https://www.liberation.fr/" },
    )
    expect(push.mock.calls).toEqual([
      [7, { kind: "page", page: { title: "", url: "https://www.liberation.fr/" } }],
      [7, { kind: "page", page: { title: "Libération", url: "https://www.liberation.fr/" } }],
    ])

    await storage.setItem(openKey(7), "the-token")
    await storage.setItem(chatKey(7), "chat-1")
    removed[0]?.(7)
    await vi.waitFor(async () => {
      await expect(storage.getItem(openKey(7))).resolves.toBeNull()
      await expect(storage.getItem(chatKey(7))).resolves.toBeNull()
    })
  })
})
