import { describe, expect, it, vi } from "vitest"
import { getPanelCloser } from "../panel-api"

describe("getPanelCloser", () => {
  it("closes Chrome's and Edge's side panel in the panel's window", async () => {
    const close = vi.fn<(options: { windowId: number }) => Promise<void>>().mockResolvedValue()
    const closer = getPanelCloser({ sidePanel: { close } })

    expect(closer?.needsWindow).toBe(true)
    if (closer?.needsWindow) await closer.close(7)
    expect(close).toHaveBeenCalledWith({ windowId: 7 })
  })

  it("closes Firefox's sidebar with no window to name", async () => {
    const close = vi.fn<() => Promise<void>>().mockResolvedValue()
    const closer = getPanelCloser({ sidebarAction: { close } })

    expect(closer?.needsWindow).toBe(false)
    if (closer && !closer.needsWindow) await closer.close()
    expect(close).toHaveBeenCalledOnce()
  })

  it("has no closer where the browser can't close its panel (Chrome before 141)", () => {
    expect(getPanelCloser({ sidePanel: { open: vi.fn<() => void>() } })).toBeNull()
    expect(getPanelCloser({})).toBeNull()
  })
})
