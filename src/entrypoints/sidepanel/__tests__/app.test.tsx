// @vitest-environment jsdom

import { fireEvent, render, screen } from "@testing-library/react"
import { Provider } from "jotai"
import { useEffect } from "react"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { fakeBrowser } from "wxt/testing/fake-browser"
import { SidePanelApp } from "../app"

const { translateToolMounts } = vi.hoisted(() => ({ translateToolMounts: { count: 0 } }))

vi.mock("../translate/translate-tool", () => ({
  TranslateTool: ({ shown }: { shown: boolean }) => {
    useEffect(() => {
      translateToolMounts.count += 1
    }, [])
    return <div data-testid="translate-tool" data-shown={String(shown)} />
  },
}))

vi.mock("../panel-api", () => ({
  useCurrentWindowId: () => 1,
  usePanelClose: () => null,
  usePanelSide: () => "right",
}))

vi.mock("@/components/user-account-menu", () => ({
  UserAccountMenuSidePanel: () => null,
}))

vi.mock("@/utils/i18n", () => ({
  i18n: { t: (key: string) => key },
  getUiLocale: () => "en",
}))

describe("SidePanelApp", () => {
  beforeEach(() => {
    fakeBrowser.reset()
    translateToolMounts.count = 0
  })

  it("keeps Translate mounted while another tool shows, so its cards don't translate again", () => {
    render(
      <Provider>
        <SidePanelApp />
      </Provider>,
    )
    const translateTool = screen.getByTestId("translate-tool")
    expect(translateTool).toHaveAttribute("data-shown", "true")

    fireEvent.click(screen.getByRole("button", { name: "sidePanel.tools.chat" }))
    expect(screen.getByText("sidePanel.comingSoon")).toBeInTheDocument()
    expect(translateTool).toHaveAttribute("data-shown", "false")

    fireEvent.click(screen.getByRole("button", { name: "sidePanel.tools.translate" }))
    expect(screen.getByTestId("translate-tool")).toBe(translateTool)
    expect(translateTool).toHaveAttribute("data-shown", "true")
    expect(translateToolMounts.count).toBe(1)
  })
})
