// @vitest-environment jsdom

import type { Browser } from "#imports"
import { act, renderHook, waitFor } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { fakeBrowser } from "wxt/testing/fake-browser"
import { browser } from "#imports"
import { useActivePage } from "../../host/hooks"
import { usePageState } from "../use-active-page"

const mocks = vi.hoisted(() => ({
  sendMessage: vi.fn<(type: string, data: unknown, target: unknown) => Promise<unknown>>(),
}))

vi.mock("@/utils/message", () => ({ sendMessage: mocks.sendMessage }))

const tab = (overrides: Partial<Browser.tabs.Tab>): Browser.tabs.Tab =>
  ({
    id: 1,
    windowId: 5,
    active: true,
    title: "Goliath frog",
    url: "https://example.com/frog",
    ...overrides,
  }) as Browser.tabs.Tab

let activeTab: Browser.tabs.Tab | undefined

/** The browser's own panel in window 5. */
const window5 = { kind: "window", windowId: 5 } as const

beforeEach(() => {
  fakeBrowser.reset()
  // A page Read Frog does not run in has nobody to answer.
  mocks.sendMessage.mockRejectedValue(new Error("Could not establish connection"))
  activeTab = tab({})
  vi.spyOn(browser.tabs, "query").mockImplementation(async () => (activeTab ? [activeTab] : []))
})

afterEach(() => {
  vi.restoreAllMocks()
})

describe("useActivePage", () => {
  it("is the active tab of the panel's window", async () => {
    const { result } = renderHook(() => useActivePage(window5))
    await waitFor(() =>
      expect(result.current).toEqual({
        tabId: 1,
        title: "Goliath frog",
        url: "https://example.com/frog",
      }),
    )
    expect(browser.tabs.query).toHaveBeenCalledWith({ active: true, windowId: 5 })
  })

  it("follows the user to another tab of that window, and ignores other windows", async () => {
    const { result } = renderHook(() => useActivePage(window5))
    await waitFor(() => expect(result.current?.tabId).toBe(1))

    activeTab = tab({ id: 2, title: "Tree frog", url: "https://example.com/tree-frog" })
    await act(async () => {
      await fakeBrowser.tabs.onActivated.trigger({ tabId: 9, windowId: 6 })
    })
    expect(result.current?.tabId).toBe(1)

    await act(async () => {
      await fakeBrowser.tabs.onActivated.trigger({ tabId: 2, windowId: 5 })
    })
    await waitFor(() => expect(result.current).toMatchObject({ tabId: 2, title: "Tree frog" }))
  })

  it("follows the tab as it goes to another page", async () => {
    const { result } = renderHook(() => useActivePage(window5))
    await waitFor(() => expect(result.current?.tabId).toBe(1))

    const next = tab({ title: "Toad", url: "https://example.com/toad" })
    await act(async () => {
      await fakeBrowser.tabs.onUpdated.trigger(1, { url: next.url }, next)
    })
    expect(result.current).toMatchObject({ title: "Toad", url: "https://example.com/toad" })

    // A tab in the background changing says nothing of the page beside the panel.
    await act(async () => {
      await fakeBrowser.tabs.onUpdated.trigger(
        3,
        { title: "Elsewhere" },
        tab({ id: 3, active: false, title: "Elsewhere" }),
      )
    })
    expect(result.current).toMatchObject({ title: "Toad" })
  })

  it.each(["chrome://extensions/", "about:blank", "chrome-extension://abc/options.html"])(
    "has no page on %s, which Chat cannot read",
    async (url) => {
      activeTab = tab({ url })
      const { result } = renderHook(() => useActivePage(window5))
      await waitFor(() => expect(browser.tabs.query).toHaveBeenCalled())
      expect(result.current).toBeNull()
    },
  )
})

describe("usePageState", () => {
  const page = { tabId: 1, title: "Goliath frog", url: "https://example.com/frog" }

  /** What the script finds in each frame, the page itself first: its selection, in an HTML page. */
  const framesWith = (selections: string[], contentType = "text/html") =>
    selections.map((selection, frameId) => ({ frameId, result: { selection, contentType } }))

  function selectionsOf(...selections: string[]) {
    return vi
      .spyOn(browser.scripting, "executeScript")
      .mockResolvedValue(framesWith(selections) as never)
  }

  it("reads what is selected in the tab, whichever frame it is in", async () => {
    const executeScript = selectionsOf("", "  ephemeral engineering ")
    const { result } = renderHook(() => usePageState(page))
    await waitFor(() =>
      expect(result.current).toEqual({
        readable: true,
        selection: "ephemeral engineering",
        highlights: [],
      }),
    )
    expect(executeScript.mock.calls[0]![0]).toMatchObject({ target: { tabId: 1, allFrames: true } })
  })

  it("reads it again when the user comes to the panel", async () => {
    const executeScript = selectionsOf("first")
    const { result } = renderHook(() => usePageState(page))
    await waitFor(() => expect(result.current.selection).toBe("first"))

    executeScript.mockResolvedValue(framesWith(["second"]) as never)
    act(() => {
      window.dispatchEvent(new Event("focus"))
    })
    await waitFor(() => expect(result.current.selection).toBe("second"))
  })

  it("says a page with nothing selected can be read", async () => {
    selectionsOf("", "")
    const { result } = renderHook(() => usePageState(page))
    await waitFor(() => expect(browser.scripting.executeScript).toHaveBeenCalled())
    expect(result.current).toEqual({ readable: true, selection: "", highlights: [] })
  })

  it("says a file the browser shows in its own viewer cannot be read", async () => {
    vi.spyOn(browser.scripting, "executeScript").mockResolvedValue(
      framesWith(["The goliath frog."], "application/pdf") as never,
    )
    const { result } = renderHook(() => usePageState(page))
    await waitFor(() =>
      expect(result.current).toEqual({ readable: false, selection: "", highlights: [] }),
    )
  })

  it("says a page with a PDF in a frame of it can be read", async () => {
    vi.spyOn(browser.scripting, "executeScript").mockResolvedValue([
      { frameId: 0, result: { selection: "", contentType: "text/html" } },
      { frameId: 4, result: { selection: "", contentType: "application/pdf" } },
    ] as never)
    const { result } = renderHook(() => usePageState(page))
    await waitFor(() => expect(browser.scripting.executeScript).toHaveBeenCalled())
    expect(result.current).toEqual({ readable: true, selection: "", highlights: [] })
  })

  it("says a page the browser keeps extensions out of cannot be read, and has no selection", async () => {
    vi.spyOn(browser.scripting, "executeScript").mockRejectedValue(new Error("Cannot access"))
    const { result } = renderHook(() => usePageState(page))
    // Until it is read, a page is taken to be readable.
    expect(result.current).toEqual({ readable: true, selection: "", highlights: [] })
    await waitFor(() =>
      expect(result.current).toEqual({ readable: false, selection: "", highlights: [] }),
    )
  })

  it("reads the words annotated on the page from its top frame", async () => {
    selectionsOf("")
    const highlights = [{ id: "h1", text: "aplomb", shown: "poise", sentence: "Avec aplomb." }]
    mocks.sendMessage.mockResolvedValue(highlights)
    const { result } = renderHook(() => usePageState(page))
    await waitFor(() =>
      expect(result.current).toEqual({ readable: true, selection: "", highlights }),
    )
    expect(mocks.sendMessage).toHaveBeenCalledWith("getPageHighlights", undefined, {
      tabId: 1,
      frameId: 0,
    })
  })

  it("reads them again when the user comes to the panel", async () => {
    selectionsOf("")
    mocks.sendMessage.mockResolvedValue([])
    const { result } = renderHook(() => usePageState(page))
    await waitFor(() => expect(mocks.sendMessage).toHaveBeenCalledOnce())
    expect(result.current.highlights).toEqual([])

    const highlights = [{ id: "h2", text: "désormais", sentence: "Désormais, oui." }]
    mocks.sendMessage.mockResolvedValue(highlights)
    act(() => {
      window.document.documentElement.dispatchEvent(new Event("pointerenter"))
    })
    await waitFor(() => expect(result.current.highlights).toEqual(highlights))
  })

  it("has none on a page that cannot be read", async () => {
    vi.spyOn(browser.scripting, "executeScript").mockRejectedValue(new Error("Cannot access"))
    mocks.sendMessage.mockResolvedValue([{ id: "h1", text: "aplomb", sentence: "Avec aplomb." }])
    const { result } = renderHook(() => usePageState(page))
    await waitFor(() =>
      expect(result.current).toEqual({ readable: false, selection: "", highlights: [] }),
    )
  })

  it("forgets a selection read on another page", async () => {
    selectionsOf("first")
    const { result, rerender } = renderHook(({ current }) => usePageState(current), {
      initialProps: { current: page },
    })
    await waitFor(() => expect(result.current.selection).toBe("first"))

    vi.mocked(browser.scripting.executeScript).mockReturnValue(new Promise(() => {}) as never)
    rerender({ current: { ...page, url: "https://example.com/toad" } })
    expect(result.current).toEqual({ readable: true, selection: "", highlights: [] })
  })
})
