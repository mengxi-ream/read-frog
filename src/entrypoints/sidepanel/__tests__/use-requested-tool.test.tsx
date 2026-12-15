// @vitest-environment jsdom
import type { SidePanelToolRequest } from "../tools"
import { renderHook, waitFor } from "@testing-library/react"
import { afterEach, describe, expect, it, vi } from "vitest"
import { onMessage, sendMessage } from "@/utils/message"
import { useRequestedTool } from "../use-requested-tool"

const listeners = vi.hoisted(() => new Map<string, () => void>())

vi.mock("@/utils/message", () => ({
  sendMessage: vi.fn<(...args: any[]) => any>(),
  onMessage: vi.fn<(...args: any[]) => any>((type: string, listener: () => void) => {
    listeners.set(type, listener)
    return () => listeners.delete(type)
  }),
}))

afterEach(() => {
  vi.mocked(sendMessage).mockReset()
  listeners.clear()
})

describe("useRequestedTool", () => {
  it("shows the tool a shortcut asked for as the panel loads, and when told while open", async () => {
    vi.mocked(sendMessage)
      .mockResolvedValueOnce({ tool: "translate", via: "shortcut" })
      .mockResolvedValueOnce(null)
    const show = vi.fn<(request: SidePanelToolRequest) => void>()

    renderHook(() => useRequestedTool(456, show))

    expect(sendMessage).toHaveBeenCalledWith("takeSidePanelTool", { windowId: 456 })
    await waitFor(() => expect(show).toHaveBeenCalledWith({ tool: "translate", via: "shortcut" }))
    expect(onMessage).toHaveBeenCalledWith("sidePanelToolRequested", expect.any(Function))

    // Another window's request: nothing for this panel.
    listeners.get("sidePanelToolRequested")?.()
    await waitFor(() => expect(sendMessage).toHaveBeenCalledTimes(2))
    expect(show).toHaveBeenCalledOnce()
  })

  it("shows Chat for a question asked under a selection card while the panel is open", async () => {
    vi.mocked(sendMessage)
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce({ tool: "chat", via: "follow_up" })
    const show = vi.fn<(request: SidePanelToolRequest) => void>()

    renderHook(() => useRequestedTool(456, show))
    await waitFor(() => expect(sendMessage).toHaveBeenCalledOnce())

    listeners.get("sidePanelToolRequested")?.()
    await waitFor(() => expect(show).toHaveBeenCalledWith({ tool: "chat", via: "follow_up" }))
  })

  it("waits for the panel's window before asking", () => {
    renderHook(() => useRequestedTool(null, vi.fn<(request: SidePanelToolRequest) => void>()))

    expect(sendMessage).not.toHaveBeenCalled()
    expect(listeners.size).toBe(0)
  })
})
