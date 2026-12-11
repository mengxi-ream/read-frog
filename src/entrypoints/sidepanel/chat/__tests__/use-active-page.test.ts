// @vitest-environment jsdom

import type { Browser } from "#imports"
import { act, renderHook, waitFor } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { fakeBrowser } from "wxt/testing/fake-browser"
import { browser } from "#imports"
import { useActivePage, usePageSelection } from "../use-active-page"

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

beforeEach(() => {
  fakeBrowser.reset()
  activeTab = tab({})
  vi.spyOn(browser.tabs, "query").mockImplementation(async () => (activeTab ? [activeTab] : []))
})

afterEach(() => {
  vi.restoreAllMocks()
})

describe("useActivePage", () => {
  it("is the active tab of the panel's window", async () => {
    const { result } = renderHook(() => useActivePage(5))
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
    const { result } = renderHook(() => useActivePage(5))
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
    const { result } = renderHook(() => useActivePage(5))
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
      const { result } = renderHook(() => useActivePage(5))
      await waitFor(() => expect(browser.tabs.query).toHaveBeenCalled())
      expect(result.current).toBeNull()
    },
  )
})

describe("usePageSelection", () => {
  const page = { tabId: 1, title: "Goliath frog", url: "https://example.com/frog" }

  function selectionsOf(...frames: unknown[]) {
    return vi
      .spyOn(browser.scripting, "executeScript")
      .mockResolvedValue(frames.map((result) => ({ result })) as never)
  }

  it("reads what is selected in the tab, whichever frame it is in", async () => {
    const executeScript = selectionsOf("", "  ephemeral engineering ")
    const { result } = renderHook(() => usePageSelection(page))
    await waitFor(() => expect(result.current).toBe("ephemeral engineering"))
    expect(executeScript.mock.calls[0]![0]).toMatchObject({ target: { tabId: 1, allFrames: true } })
  })

  it("reads it again when the user comes to the panel", async () => {
    const executeScript = selectionsOf("first")
    const { result } = renderHook(() => usePageSelection(page))
    await waitFor(() => expect(result.current).toBe("first"))

    executeScript.mockResolvedValue([{ result: "second" }] as never)
    act(() => {
      window.dispatchEvent(new Event("focus"))
    })
    await waitFor(() => expect(result.current).toBe("second"))
  })

  it("has none on a page the browser keeps extensions out of", async () => {
    vi.spyOn(browser.scripting, "executeScript").mockRejectedValue(new Error("Cannot access"))
    const { result } = renderHook(() => usePageSelection(page))
    await waitFor(() => expect(browser.scripting.executeScript).toHaveBeenCalled())
    expect(result.current).toBe("")
  })

  it("forgets a selection read on another page", async () => {
    selectionsOf("first")
    const { result, rerender } = renderHook(({ current }) => usePageSelection(current), {
      initialProps: { current: page },
    })
    await waitFor(() => expect(result.current).toBe("first"))

    vi.mocked(browser.scripting.executeScript).mockReturnValue(new Promise(() => {}) as never)
    rerender({ current: { ...page, url: "https://example.com/toad" } })
    expect(result.current).toBe("")
  })
})
