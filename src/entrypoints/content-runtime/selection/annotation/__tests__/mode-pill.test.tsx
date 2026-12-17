// @vitest-environment jsdom
import type { ChatHighlightsOpenResult } from "@/utils/chat/types"
import { act, fireEvent, render, screen } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { toastManager } from "@/components/ui/base-ui/toast"
import { SIDE_PANEL_COMMANDS } from "@/utils/constants/side-panel-commands"
import { sendMessage } from "@/utils/message"
import { formatBrowserShortcut, readSidePanelShortcuts } from "@/utils/side-panel-shortcuts"
import { AnnotationModePill } from "../mode-pill"

const mocks = vi.hoisted(() => ({
  count: 2,
  sidePanel: true,
  /** Whether the panel can open for this tab: not in a popup window. */
  openHere: true,
  /** The panel key's shortcut, as the browser lists it: "" for none set. */
  panelKey: "Alt+Shift+S",
}))

vi.mock("../provider", () => ({
  useAnnotation: () => ({ mode: true, setMode: () => {}, count: mocks.count }),
}))

vi.mock("@/utils/atoms/config", async () => {
  const { atom } = await import("jotai")
  return { configFieldsAtomMap: { sidePanel: atom({}) } }
})

// Whether this browser has a side panel for Chat, and simple mode has not turned it off.
vi.mock("@/utils/side-panel", () => ({
  isSidePanelEnabled: () => mocks.sidePanel,
  canSidePanelOpenHere: () => mocks.openHere,
}))

vi.mock("@/utils/message", () => ({ sendMessage: vi.fn<(...args: any[]) => any>() }))

// Keeps the substitutions, which the shared mock drops: the waiting note has the keys in one.
vi.mock("@/utils/i18n", () => ({
  i18n: {
    t: (key: string, substitutions?: unknown[]) =>
      substitutions?.length ? `${key}(${substitutions.join(",")})` : key,
  },
  getUiLocale: () => "en",
}))

const ASK_CHAT = "annotation.askChat"

/** Answers Ask Chat with `result`, once `answer` is called. */
function mockOpenChat() {
  let answer!: (result: ChatHighlightsOpenResult | Error) => void
  vi.mocked(sendMessage).mockImplementation(async (type: string) => {
    if (type === "getSidePanelCommands") {
      return [{ name: SIDE_PANEL_COMMANDS.panel, shortcut: mocks.panelKey }]
    }
    const result = await new Promise<ChatHighlightsOpenResult | Error>((resolve) => {
      answer = resolve
    })
    if (result instanceof Error) throw result
    return result
  })
  return {
    answer: async (result: ChatHighlightsOpenResult | Error) =>
      await act(async () => answer(result)),
  }
}

/** The pill, once it has read the panel's keys. */
async function renderPill() {
  render(<AnnotationModePill />)
  await act(async () => {})
}

const toasts = () => vi.mocked(toastManager.add).mock.calls.map(([toast]) => toast)

beforeEach(() => {
  mocks.count = 2
  mocks.sidePanel = true
  mocks.openHere = true
  mocks.panelKey = "Alt+Shift+S"
  vi.mocked(sendMessage).mockReset()
  vi.spyOn(toastManager, "add").mockReturnValue("toast")
})

afterEach(() => {
  vi.restoreAllMocks()
})

describe("Ask Chat in annotation mode's pill", () => {
  it("is offered once a word is annotated, where there is a side panel for Chat", async () => {
    mockOpenChat()
    mocks.count = 0
    const { rerender } = render(<AnnotationModePill />)
    expect(screen.queryByRole("button", { name: ASK_CHAT })).not.toBeInTheDocument()

    mocks.count = 1
    rerender(<AnnotationModePill />)
    expect(screen.getByRole("button", { name: ASK_CHAT })).toBeInTheDocument()

    mocks.sidePanel = false
    rerender(<AnnotationModePill />)
    expect(screen.queryByRole("button", { name: ASK_CHAT })).not.toBeInTheDocument()

    mocks.sidePanel = true
    mocks.openHere = false
    rerender(<AnnotationModePill />)
    expect(screen.queryByRole("button", { name: ASK_CHAT })).not.toBeInTheDocument()
    await act(async () => {})
  })

  it("asks for Chat as the click is handled, and says nothing more once the panel shows it", async () => {
    const chat = mockOpenChat()
    await renderPill()

    fireEvent.click(screen.getByRole("button", { name: ASK_CHAT }))
    expect(sendMessage).toHaveBeenLastCalledWith("openChatWithHighlights", { count: 2 })

    await chat.answer({ ok: true, shown: true })
    expect(toasts()).toEqual([])
  })

  it("says how to open the sidebar when the browser would not open it for the page", async () => {
    const chat = mockOpenChat()
    await renderPill()

    fireEvent.click(screen.getByRole("button", { name: ASK_CHAT }))
    await chat.answer({ ok: true, shown: false })

    const keys = formatBrowserShortcut(
      readSidePanelShortcuts([{ name: SIDE_PANEL_COMMANDS.panel, shortcut: "Alt+Shift+S" }]).panel,
    )
    expect(keys).not.toBe("")
    expect(toasts()).toEqual([{ type: "info", title: `annotation.chatWaitingShortcut(${keys})` }])
  })

  it("says only to open the sidebar when no key is set for it", async () => {
    mocks.panelKey = ""
    const chat = mockOpenChat()
    await renderPill()

    fireEvent.click(screen.getByRole("button", { name: ASK_CHAT }))
    await chat.answer({ ok: true, shown: false })

    expect(toasts()).toEqual([{ type: "info", title: "annotation.chatWaiting" }])
  })

  it("says so when Chat could not be opened", async () => {
    const refused = mockOpenChat()
    await renderPill()
    fireEvent.click(screen.getByRole("button", { name: ASK_CHAT }))
    await refused.answer({ ok: false })

    const lost = mockOpenChat()
    fireEvent.click(screen.getByRole("button", { name: ASK_CHAT }))
    await lost.answer(new Error("Could not establish connection"))

    expect(toasts()).toEqual([
      { type: "error", title: "annotation.chatFailed" },
      { type: "error", title: "annotation.chatFailed" },
    ])
  })
})
