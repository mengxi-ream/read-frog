// @vitest-environment jsdom
import type { SidePanelToolRequest } from "../../tools"
import type { PanelTarget } from "../types"
import { renderHook, waitFor } from "@testing-library/react"
import { afterEach, describe, expect, it, vi } from "vitest"
import { fakeBrowser } from "wxt/testing/fake-browser"
import { browser } from "#imports"
import { onMessage, sendMessage } from "@/utils/message"
import { createBrowserPanelHost } from "../browser"
import { usePageSelection, usePanelSide, usePanelTarget, useRequestedTool } from "../hooks"

type Listener = (message: {
  data: { text: string }
  sender: { tab?: { windowId?: number } }
}) => void

const listeners = vi.hoisted(() => new Map<string, Listener>())

vi.mock("@/utils/message", () => ({
  sendMessage: vi.fn<(...args: any[]) => any>(),
  onMessage: vi.fn<(...args: any[]) => any>((type: string, listener: Listener) => {
    listeners.set(type, listener)
    return () => listeners.delete(type)
  }),
}))

afterEach(() => {
  vi.mocked(sendMessage).mockReset()
  listeners.clear()
  fakeBrowser.reset()
  vi.restoreAllMocks()
  Reflect.deleteProperty(browser, "sidePanel")
})

const window3: PanelTarget = { kind: "window", windowId: 3 }

function selectIn(windowId: number | undefined, text: string) {
  listeners.get("sidePanelSelectionChanged")?.({
    data: { text },
    sender: { tab: windowId === undefined ? undefined : { windowId } },
  })
}

describe("the browser's own panel", () => {
  it("belongs to the window it is in, once the browser says which", async () => {
    vi.spyOn(browser.windows, "getCurrent").mockResolvedValue({ id: 3 } as never)

    const { result } = renderHook(() => usePanelTarget())

    await waitFor(() => expect(result.current).toEqual({ kind: "window", windowId: 3 }))
  })

  it("is on the side Chrome says, and on the right where it doesn't say", async () => {
    const host = createBrowserPanelHost()
    await expect(host.readSide()).resolves.toBe("right")

    Object.assign(browser, { sidePanel: { getLayout: async () => ({ side: "left" }) } })
    await expect(host.readSide()).resolves.toBe("left")
    const { result } = renderHook(() => usePanelSide())
    await waitFor(() => expect(result.current).toBe("left"))
  })

  it("follows what is selected in the tabs of its own window, and leaves other windows to theirs", () => {
    const follow = vi.fn<(text: string) => void>()

    renderHook(() => usePageSelection(window3, follow))
    selectIn(3, "aplomb")
    selectIn(4, "panache")
    selectIn(undefined, "from no tab")

    expect(follow).toHaveBeenCalledExactlyOnceWith("aplomb")
  })

  it("follows nothing before it knows its window", () => {
    renderHook(() => usePageSelection(null, vi.fn<(text: string) => void>()))

    expect(listeners.size).toBe(0)
  })

  it("shows the tool a shortcut asked for as the panel loads, and when told while open", async () => {
    vi.mocked(sendMessage)
      .mockResolvedValueOnce({ tool: "translate", via: "shortcut" })
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce({ tool: "chat", via: "follow_up" })
    const show = vi.fn<(request: SidePanelToolRequest) => void>()

    renderHook(() => useRequestedTool(window3, show))

    expect(sendMessage).toHaveBeenCalledWith("takeSidePanelTool", { windowId: 3 })
    await waitFor(() => expect(show).toHaveBeenCalledWith({ tool: "translate", via: "shortcut" }))
    expect(onMessage).toHaveBeenCalledWith("sidePanelToolRequested", expect.any(Function))

    // Another window's request: nothing for this panel.
    listeners.get("sidePanelToolRequested")?.(undefined as never)
    await waitFor(() => expect(sendMessage).toHaveBeenCalledTimes(2))
    expect(show).toHaveBeenCalledOnce()

    listeners.get("sidePanelToolRequested")?.(undefined as never)
    await waitFor(() => expect(show).toHaveBeenLastCalledWith({ tool: "chat", via: "follow_up" }))
  })

  it("waits for the panel's window before asking for a tool", () => {
    renderHook(() => useRequestedTool(null, vi.fn<(request: SidePanelToolRequest) => void>()))

    expect(sendMessage).not.toHaveBeenCalled()
    expect(listeners.size).toBe(0)
  })

  it("says its window as it is right-clicked, so that the menu's item comes back to it", () => {
    vi.mocked(sendMessage).mockResolvedValue(undefined)
    const stop = createBrowserPanelHost().watchMenuAction(window3, vi.fn<() => void>())
    const text = document.body.appendChild(document.createElement("p"))
    // A part of the panel that keeps the event to itself doesn't keep the browser's menu shut.
    text.addEventListener("contextmenu", (event) => event.stopPropagation())

    text.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true }))
    stop()
    text.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true }))
    text.remove()

    expect(sendMessage).toHaveBeenCalledExactlyOnceWith("sidePanelMenuOpened", { windowId: 3 })
  })
})
