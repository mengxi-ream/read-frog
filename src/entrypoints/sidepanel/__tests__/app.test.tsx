// @vitest-environment jsdom

import { fireEvent, render, screen, waitFor } from "@testing-library/react"
import { Provider } from "jotai"
import { useEffect } from "react"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { fakeBrowser } from "wxt/testing/fake-browser"
import { storage } from "#imports"
import { DEFAULT_CONFIG } from "@/utils/constants/config"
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

  it("keeps Translate mounted while simple mode turns the Translation Hub off and on", async () => {
    const setTranslationHub = (enabled: boolean) =>
      storage.setItem("local:config", {
        ...DEFAULT_CONFIG,
        translationHub: { ...DEFAULT_CONFIG.translationHub, enabled },
      })
    render(
      <Provider>
        <SidePanelApp />
      </Provider>,
    )
    const translateTool = screen.getByTestId("translate-tool")

    await setTranslationHub(false)
    await waitFor(() => expect(translateTool).toHaveAttribute("data-shown", "false"))
    expect(screen.queryByRole("button", { name: "sidePanel.tools.translate" })).toBeNull()

    await setTranslationHub(true)
    await waitFor(() => expect(translateTool).toHaveAttribute("data-shown", "true"))
    expect(screen.getByTestId("translate-tool")).toBe(translateTool)
    expect(translateToolMounts.count).toBe(1)
  })
})
