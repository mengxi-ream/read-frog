// @vitest-environment jsdom
import { renderHook } from "@testing-library/react"
import { describe, expect, it, vi } from "vitest"

describe("useSelectionFollowUpOn", () => {
  it("offers Ask follow-up only where the panel can open for the page's tab", async () => {
    vi.resetModules()
    const { useSelectionFollowUpOn } = await import("../follow-up")
    const sidePanel = await import("@/utils/side-panel")
    const { result, rerender } = renderHook(() => useSelectionFollowUpOn())
    expect(result.current).toBe(true)

    // The background said the tab is in a popup window.
    sidePanel.noteSidePanelCannotOpenHere()
    rerender()
    expect(result.current).toBe(false)
  })
})
