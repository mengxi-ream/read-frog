// @vitest-environment jsdom

import { act, fireEvent, render, screen, waitFor } from "@testing-library/react"
import { Provider } from "jotai"
import { useEffect } from "react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { fakeBrowser } from "wxt/testing/fake-browser"
import { storage } from "#imports"
import { DEFAULT_CONFIG } from "@/utils/constants/config"
import { SidePanelApp } from "../app"

const { translateToolMounts, chatToolMounts } = vi.hoisted(() => ({
  translateToolMounts: { count: 0 },
  chatToolMounts: { count: 0 },
}))

vi.mock("../translate/translate-tool", () => ({
  TranslateTool: ({ shown }: { shown: boolean }) => {
    useEffect(() => {
      translateToolMounts.count += 1
    }, [])
    return <div data-testid="translate-tool" data-shown={String(shown)} />
  },
}))

vi.mock("../chat/chat-tool", () => ({
  ChatTool: ({ shown }: { shown: boolean }) => {
    useEffect(() => {
      chatToolMounts.count += 1
    }, [])
    return <div data-testid="chat-tool" data-shown={String(shown)} />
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
    chatToolMounts.count = 0
  })

  afterEach(() => {
    vi.unstubAllGlobals()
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
    expect(screen.getByTestId("chat-tool")).toHaveAttribute("data-shown", "true")
    expect(translateTool).toHaveAttribute("data-shown", "false")

    fireEvent.click(screen.getByRole("button", { name: "sidePanel.tools.translate" }))
    expect(screen.getByTestId("translate-tool")).toBe(translateTool)
    expect(translateTool).toHaveAttribute("data-shown", "true")
    expect(translateToolMounts.count).toBe(1)
  })

  it("keeps Chat mounted while another tool shows, so its conversation stays where it was", () => {
    render(
      <Provider>
        <SidePanelApp />
      </Provider>,
    )
    const chatTool = screen.getByTestId("chat-tool")
    expect(chatTool).toHaveAttribute("data-shown", "false")

    fireEvent.click(screen.getByRole("button", { name: "sidePanel.tools.chat" }))
    expect(chatTool).toHaveAttribute("data-shown", "true")

    fireEvent.click(screen.getByRole("button", { name: "sidePanel.tools.review" }))
    expect(screen.getByText("sidePanel.comingSoon")).toBeInTheDocument()
    expect(chatTool).toHaveAttribute("data-shown", "false")

    fireEvent.click(screen.getByRole("button", { name: "sidePanel.tools.chat" }))
    expect(screen.getByTestId("chat-tool")).toBe(chatTool)
    expect(chatToolMounts.count).toBe(1)
  })

  it("doesn't follow the page while the panel is too narrow for its tools, and keeps Translate mounted", () => {
    // jsdom has no matchMedia: the panel's width, as the browser reports it.
    let narrow = true
    const onChanges = new Set<() => void>()
    vi.stubGlobal("matchMedia", (query: string) => ({
      matches: query === "(width < 320px)" && narrow,
      addEventListener: (_type: string, onChange: () => void) => onChanges.add(onChange),
      removeEventListener: (_type: string, onChange: () => void) => onChanges.delete(onChange),
    }))
    render(
      <Provider>
        <SidePanelApp />
      </Provider>,
    )
    const translateTool = screen.getByTestId("translate-tool")
    expect(screen.getByText("sidePanel.tooNarrow.title")).toBeInTheDocument()
    expect(translateTool).toHaveAttribute("data-shown", "false")

    narrow = false
    act(() => {
      for (const onChange of onChanges) onChange()
    })
    expect(screen.queryByText("sidePanel.tooNarrow.title")).toBeNull()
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
    // The panel goes to the first tool that is left.
    expect(screen.getByTestId("chat-tool")).toHaveAttribute("data-shown", "true")

    await setTranslationHub(true)
    await waitFor(() => expect(translateTool).toHaveAttribute("data-shown", "true"))
    expect(screen.getByTestId("translate-tool")).toBe(translateTool)
    expect(translateToolMounts.count).toBe(1)
  })
})
