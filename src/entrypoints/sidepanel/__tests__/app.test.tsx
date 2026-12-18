// @vitest-environment jsdom

import type { SidePanelToolRequest } from "../tools"
import type { SidePanelAnalyticsEvent } from "@/types/analytics"
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react"
import { Provider } from "jotai"
import { useEffect } from "react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { fakeBrowser } from "wxt/testing/fake-browser"
import { storage } from "#imports"
import { DEFAULT_CONFIG } from "@/utils/constants/config"
import { SidePanelApp } from "../app"
import { browserPanelHost } from "../host/browser"
import { PanelHostContext } from "../host/context"

const { translateToolMounts, chatToolMounts, reviewDue, trackSidePanelEvent, requestedTool } =
  vi.hoisted(() => ({
    translateToolMounts: { count: 0 },
    chatToolMounts: { count: 0 },
    reviewDue: { status: "ready", count: 0 } as { status: "ready" | "guest"; count: number },
    trackSidePanelEvent: vi.fn<(event: SidePanelAnalyticsEvent) => void>(),
    requestedTool: { open: (_request: SidePanelToolRequest) => {} },
  }))

vi.mock("../review/review-tool", () => ({
  REVIEW_REFETCH_INTERVAL_MS: 60_000,
  ReviewTool: () => <div data-testid="review-tool" />,
}))

vi.mock("@/hooks/use-review-due-count", () => ({
  useReviewDue: () => ({ ...reviewDue, refetch: () => {} }),
}))

vi.mock("@/utils/analytics", () => ({ trackSidePanelEvent }))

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

// Its own test covers it; here it would reach for the extension's messaging. A test asks for a
// tool the way a shortcut or a follow-up does through `requestedTool.open`.
vi.mock("../host/hooks", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../host/hooks")>()),
  useRequestedTool: (_target: unknown, open: (request: SidePanelToolRequest) => void) => {
    requestedTool.open = open
  },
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
    vi.spyOn(fakeBrowser.windows, "getCurrent").mockResolvedValue({ id: 1 } as never)
    translateToolMounts.count = 0
    chatToolMounts.count = 0
    reviewDue.status = "ready"
    reviewDue.count = 0
    trackSidePanelEvent.mockReset()
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  /** The panel in a page, which the shell closes when told. */
  function renderInPage() {
    const close = vi.fn<() => void>()
    render(
      <Provider>
        <PanelHostContext value={{ ...browserPanelHost, kind: "page", close }}>
          <SidePanelApp />
        </PanelHostContext>
      </Provider>,
    )
    return close
  }

  it("has a close button on the rail in a page, where the browser draws none", () => {
    const close = renderInPage()

    fireEvent.click(screen.getByRole("button", { name: "sidePanel.close" }))
    expect(close).toHaveBeenCalledOnce()
  })

  it("leaves closing the browser's own panel to the browser's button", () => {
    render(
      <Provider>
        <SidePanelApp />
      </Provider>,
    )

    expect(screen.queryByRole("button", { name: "sidePanel.close" })).toBeNull()
  })

  it("hears the side panel's keys while it has the focus: one closes it, the other shows Translate", () => {
    const close = renderInPage()

    fireEvent.keyDown(document, { key: "L", code: "KeyL", altKey: true, shiftKey: true })
    expect(screen.getByTestId("translate-tool")).toHaveAttribute("data-shown", "true")
    expect(close).not.toHaveBeenCalled()

    fireEvent.keyDown(document, { key: "S", code: "KeyS", altKey: true, shiftKey: true })
    expect(close).toHaveBeenCalledOnce()
  })

  it("opens on Chat, with Translate mounted behind it", () => {
    render(
      <Provider>
        <SidePanelApp />
      </Provider>,
    )
    expect(screen.getByTestId("chat-tool")).toHaveAttribute("data-shown", "true")
    expect(screen.getByTestId("translate-tool")).toHaveAttribute("data-shown", "false")
  })

  it("keeps Translate mounted while another tool shows, so its cards don't translate again", () => {
    render(
      <Provider>
        <SidePanelApp />
      </Provider>,
    )
    const translateTool = screen.getByTestId("translate-tool")

    fireEvent.click(screen.getByRole("button", { name: "sidePanel.tools.translate" }))
    expect(translateTool).toHaveAttribute("data-shown", "true")
    expect(screen.getByTestId("chat-tool")).toHaveAttribute("data-shown", "false")

    fireEvent.click(screen.getByRole("button", { name: "sidePanel.tools.chat" }))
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
    expect(chatTool).toHaveAttribute("data-shown", "true")

    fireEvent.click(screen.getByRole("button", { name: "sidePanel.tools.review" }))
    expect(screen.getByTestId("review-tool")).toBeInTheDocument()
    expect(chatTool).toHaveAttribute("data-shown", "false")

    fireEvent.click(screen.getByRole("button", { name: "sidePanel.tools.chat" }))
    expect(screen.getByTestId("chat-tool")).toBe(chatTool)
    expect(chatTool).toHaveAttribute("data-shown", "true")
    expect(chatToolMounts.count).toBe(1)
  })

  it("doesn't follow the page while the panel is too narrow for its tools, and keeps Translate mounted", () => {
    // The panel's width, as the browser reports it: jsdom's own matchMedia
    // measures a 1024-pixel window that never resizes.
    let narrow = false
    const onChanges = new Set<() => void>()
    const resize = (toNarrow: boolean) => {
      narrow = toNarrow
      act(() => {
        for (const onChange of onChanges) onChange()
      })
    }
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
    fireEvent.click(screen.getByRole("button", { name: "sidePanel.tools.translate" }))
    expect(translateTool).toHaveAttribute("data-shown", "true")

    resize(true)
    expect(screen.getByText("sidePanel.tooNarrow.title")).toBeInTheDocument()
    expect(translateTool).toHaveAttribute("data-shown", "false")

    resize(false)
    expect(screen.queryByText("sidePanel.tooNarrow.title")).toBeNull()
    expect(screen.getByTestId("translate-tool")).toBe(translateTool)
    expect(translateTool).toHaveAttribute("data-shown", "true")
    expect(translateToolMounts.count).toBe(1)
  })

  // Two thirds of a window 481 px wide or narrower: only a wider window widens that panel.
  it("keeps a close button in a page while the panel is too narrow, with the rail out of sight", () => {
    vi.stubGlobal("matchMedia", (query: string) => ({
      matches: query === "(width < 320px)",
      addEventListener: () => {},
      removeEventListener: () => {},
    }))
    const close = renderInPage()

    expect(screen.getByText("sidePanel.tooNarrow.widenWindow")).toBeInTheDocument()
    expect(screen.queryByText("sidePanel.tooNarrow.description")).toBeNull()
    const buttons = screen.getAllByRole("button", { name: "sidePanel.close" })
    // The rail's is in the hidden part.
    const shown = buttons.filter((button) => !button.closest(".hidden"))
    expect(shown).toHaveLength(1)
    fireEvent.click(shown[0]!)
    expect(close).toHaveBeenCalledOnce()
  })

  it("asks for a wider panel, with no button, in the browser's own", () => {
    vi.stubGlobal("matchMedia", (query: string) => ({
      matches: query === "(width < 320px)",
      addEventListener: () => {},
      removeEventListener: () => {},
    }))
    render(
      <Provider>
        <SidePanelApp />
      </Provider>,
    )

    expect(screen.getByText("sidePanel.tooNarrow.description")).toBeInTheDocument()
    expect(screen.queryByRole("button", { name: "sidePanel.close" })).toBeNull()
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
    fireEvent.click(screen.getByRole("button", { name: "sidePanel.tools.translate" }))
    expect(translateTool).toHaveAttribute("data-shown", "true")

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

  it("doesn't count a shortcut to Translate while simple mode has taken it off the rail", async () => {
    await storage.setItem("local:config", {
      ...DEFAULT_CONFIG,
      translationHub: { ...DEFAULT_CONFIG.translationHub, enabled: false },
    })
    render(
      <Provider>
        <SidePanelApp />
      </Provider>,
    )
    await waitFor(() =>
      expect(screen.queryByRole("button", { name: "sidePanel.tools.translate" })).toBeNull(),
    )

    act(() => requestedTool.open({ tool: "translate", via: "shortcut" }))
    expect(screen.getByTestId("chat-tool")).toHaveAttribute("data-shown", "true")
    expect(trackSidePanelEvent).not.toHaveBeenCalled()

    act(() => requestedTool.open({ tool: "review", via: "shortcut" }))
    expect(trackSidePanelEvent).toHaveBeenCalledExactlyOnceWith({
      event: "side_panel_tool_opened",
      properties: { tool: "review", via: "shortcut", due_count: 0 },
    })
  })

  it("brings up Chat for a question asked under a selection card, and counts how", async () => {
    render(
      <Provider>
        <SidePanelApp />
      </Provider>,
    )
    fireEvent.click(screen.getByRole("button", { name: /sidePanel\.tools\.review/ }))
    trackSidePanelEvent.mockClear()

    act(() => requestedTool.open({ tool: "chat", via: "follow_up" }))

    expect(screen.getByTestId("chat-tool")).toHaveAttribute("data-shown", "true")
    expect(trackSidePanelEvent).toHaveBeenCalledExactlyOnceWith({
      event: "side_panel_tool_opened",
      properties: { tool: "chat", via: "follow_up" },
    })
  })

  it("puts the cards due on Review's rail button, for a signed-in user with cards due", () => {
    reviewDue.count = 32
    const { rerender } = render(
      <Provider>
        <SidePanelApp />
      </Provider>,
    )
    const review = screen.getByRole("button", { name: /sidePanel\.tools\.review/ })
    expect(review).toHaveTextContent("32")
    expect(review).toHaveTextContent("sidePanel.chat.reviewSummary.dueOther")

    reviewDue.count = 120
    rerender(
      <Provider>
        <SidePanelApp />
      </Provider>,
    )
    expect(review).toHaveTextContent("99+")

    reviewDue.status = "guest"
    reviewDue.count = 0
    rerender(
      <Provider>
        <SidePanelApp />
      </Provider>,
    )
    expect(review).not.toHaveTextContent("99+")
    expect(review).toHaveAccessibleName("sidePanel.tools.review")
  })

  it("counts a tool brought up from the rail, with Review's cards due, and not a click on the tool shown", () => {
    reviewDue.count = 5
    render(
      <Provider>
        <SidePanelApp />
      </Provider>,
    )
    fireEvent.click(screen.getByRole("button", { name: /sidePanel\.tools\.chat/ }))
    expect(trackSidePanelEvent).not.toHaveBeenCalled()

    fireEvent.click(screen.getByRole("button", { name: /sidePanel\.tools\.review/ }))
    expect(trackSidePanelEvent).toHaveBeenCalledWith({
      event: "side_panel_tool_opened",
      properties: { tool: "review", via: "rail", due_count: 5 },
    })

    fireEvent.click(screen.getByRole("button", { name: /sidePanel\.tools\.translate/ }))
    expect(trackSidePanelEvent).toHaveBeenLastCalledWith({
      event: "side_panel_tool_opened",
      properties: { tool: "translate", via: "rail" },
    })
  })
})
