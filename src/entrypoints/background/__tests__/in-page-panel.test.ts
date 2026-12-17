import type { InPagePanels } from "../in-page-panel"
import { beforeEach, describe, expect, it, vi } from "vitest"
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
})

describe("what the shells and the panels in pages ask the background", () => {
  function setup() {
    const handlers = new Map<string, (message: any) => any>()
    const updated: Array<(tabId: number, changeInfo: object, tab: object) => void> = []
    const removed: Array<(tabId: number) => void> = []
    const panels = {
      show: vi.fn<InPagePanels["show"]>(async () => true),
      push: vi.fn<InPagePanels["push"]>(async () => {}),
    }
    setupInPagePanelMessageHandler({
      panels: panels as unknown as InPagePanels,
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
    return { ask, panels, updated, removed }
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

    await expect(ask("getInPagePanelToReopen", { tab, frameId: 0 })).resolves.toBe("the-token")
    await expect(ask("getInPagePanelToReopen", { tab, frameId: 2 })).resolves.toBeNull()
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

  it("opens the panel in the tab the popup names", async () => {
    const { ask, panels } = setup()

    await expect(ask("openInPagePanel", {}, { tabId: 7 })).resolves.toBe(true)
    expect(panels.show).toHaveBeenCalledWith(7)
  })

  it("hands a page's selection to the panel of its tab", async () => {
    const { ask, panels } = setup()

    await ask("sidePanelSelectionChanged", { tab, frameId: 5 }, { text: "aplomb" })
    expect(panels.push).toHaveBeenCalledWith(7, { kind: "selection", text: "aplomb" })
  })

  it("tells the panel where its tab went, and forgets the tab once it closes", async () => {
    const { updated, removed, panels } = setup()

    updated[0]?.(7, { status: "loading" }, tab)
    expect(panels.push).not.toHaveBeenCalled()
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
    expect(panels.push.mock.calls).toEqual([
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
