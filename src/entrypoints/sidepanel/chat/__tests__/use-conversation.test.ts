// @vitest-environment jsdom

import { act, renderHook, waitFor } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { fakeBrowser } from "wxt/testing/fake-browser"
import { storage } from "#imports"
import { useCurrentConversation } from "../../host/hooks"

const keyOf = (windowId: number) => `session:sidePanelChat:${windowId}` as const

/** The browser's own panel in a window, one object per window as the panel's target is. */
const windows = new Map<number, { kind: "window"; windowId: number }>()
function inWindow(windowId: number) {
  if (!windows.has(windowId)) windows.set(windowId, { kind: "window", windowId })
  return windows.get(windowId)!
}

async function loadPanel(windowId: number) {
  const panel = renderHook(() => useCurrentConversation(inWindow(windowId)))
  await waitFor(() => expect(panel.result.current.chatId).not.toBeNull())
  return panel
}

beforeEach(() => {
  fakeBrowser.reset()
})

afterEach(() => {
  vi.restoreAllMocks()
})

describe("useCurrentConversation", () => {
  // A panel that is closed and opened again is a new page.
  it("comes back to a window's first conversation when the panel loads again", async () => {
    const first = await loadPanel(5)
    const chatId = first.result.current.chatId
    await waitFor(async () => expect(await storage.getItem(keyOf(5))).toBe(chatId))

    first.unmount()
    const again = await loadPanel(5)
    expect(again.result.current.chatId).toBe(chatId)
  })

  it("shows the conversation the window was in", async () => {
    await storage.setItem(keyOf(5), "chat-kept")
    const setItem = vi.spyOn(storage, "setItem")
    const panel = await loadPanel(5)
    expect(panel.result.current.chatId).toBe("chat-kept")
    expect(setItem).not.toHaveBeenCalled()
  })

  it("goes to the conversation a question asked on the page started, in its window only", async () => {
    const panel = await loadPanel(5)
    const other = await loadPanel(6)
    const otherChat = other.result.current.chatId

    await act(async () => {
      await storage.setItem(keyOf(5), "chat-follow-up")
    })

    await waitFor(() => expect(panel.result.current.chatId).toBe("chat-follow-up"))
    expect(other.result.current.chatId).toBe(otherChat)
  })

  it("keeps each window's conversation apart", async () => {
    const one = await loadPanel(5)
    const other = await loadPanel(6)
    expect(other.result.current.chatId).not.toBe(one.result.current.chatId)
  })

  it("keeps a conversation that was opened, and a new one", async () => {
    const panel = await loadPanel(5)

    act(() => panel.result.current.open("chat-from-history"))
    expect(panel.result.current.chatId).toBe("chat-from-history")
    await waitFor(async () => expect(await storage.getItem(keyOf(5))).toBe("chat-from-history"))

    act(() => panel.result.current.startNew())
    const started = panel.result.current.chatId
    expect(started).not.toBe("chat-from-history")
    await waitFor(async () => expect(await storage.getItem(keyOf(5))).toBe(started))
  })

  it("keeps the conversation opened while the window's was still being read", async () => {
    await storage.setItem(keyOf(5), "chat-kept")
    let finishRead!: (stored: string | null) => void
    vi.spyOn(storage, "getItem").mockImplementationOnce(
      async () => await new Promise((resolve) => (finishRead = resolve as typeof finishRead)),
    )
    const panel = renderHook(() => useCurrentConversation(inWindow(5)))

    act(() => panel.result.current.open("chat-from-history"))
    await act(async () => finishRead("chat-kept"))

    expect(panel.result.current.chatId).toBe("chat-from-history")
    await waitFor(async () => expect(await storage.getItem(keyOf(5))).toBe("chat-from-history"))
  })

  it("still starts a conversation when the window's cannot be read", async () => {
    vi.spyOn(storage, "getItem").mockRejectedValueOnce(new Error("storage is gone"))
    const panel = await loadPanel(5)
    await waitFor(async () =>
      expect(await storage.getItem(keyOf(5))).toBe(panel.result.current.chatId),
    )
  })
})
