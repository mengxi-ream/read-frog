// @vitest-environment jsdom

import { fireEvent, render, screen } from "@testing-library/react"
import { describe, expect, it, vi } from "vitest"
import { SidePanelRail } from "../components/rail"
import { SIDE_PANEL_TOOLS } from "../tools"

vi.mock("@/components/user-account-menu", () => ({
  UserAccountMenuSidePanel: () => null,
}))

vi.mock("@/utils/i18n", () => ({
  i18n: { t: (key: string) => key },
  getUiLocale: () => "en",
}))

function renderRail(overrides: Partial<Parameters<typeof SidePanelRail>[0]> = {}) {
  const props = {
    tools: SIDE_PANEL_TOOLS,
    activeToolId: "translate" as const,
    onToolChange: vi.fn<(id: string) => void>(),
    onClose: null,
    side: "right" as const,
    ...overrides,
  }
  render(<SidePanelRail {...props} />)
  return props
}

describe("SidePanelRail", () => {
  it("marks the open tool, and switches tools on a click", () => {
    const { onToolChange } = renderRail()

    expect(screen.getByRole("button", { name: "sidePanel.tools.translate" })).toHaveAttribute(
      "aria-current",
      "page",
    )
    expect(screen.getByRole("button", { name: "sidePanel.tools.chat" })).not.toHaveAttribute(
      "aria-current",
    )

    fireEvent.click(screen.getByRole("button", { name: "sidePanel.tools.review" }))
    expect(onToolChange).toHaveBeenCalledWith("review")
  })

  it("offers close only where the browser can close the panel", () => {
    renderRail()
    expect(screen.queryByRole("button", { name: "sidePanel.close" })).toBeNull()
  })

  it("closes the panel from its close button", () => {
    const onClose = vi.fn<() => void>()
    renderRail({ onClose })

    fireEvent.click(screen.getByRole("button", { name: "sidePanel.close" }))
    expect(onClose).toHaveBeenCalledOnce()
  })

  it("draws its border on the tool's side when the panel is on the left", () => {
    renderRail({ side: "left" })
    expect(screen.getByRole("navigation")).toHaveClass("border-r")
  })
})
