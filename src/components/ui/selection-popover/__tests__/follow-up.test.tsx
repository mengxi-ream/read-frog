// @vitest-environment jsdom
import type { SelectionFollowUp } from "../follow-up"
import type { ChatFollowUpRequest, ChatFollowUpResult } from "@/utils/chat/types"
import { act, fireEvent, render, screen } from "@testing-library/react"
import { afterEach, describe, expect, it, vi } from "vitest"
import { toastManager } from "@/components/ui/base-ui/toast"
import { TooltipProvider } from "@/components/ui/base-ui/tooltip"
import { SIDE_PANEL_COMMANDS } from "@/utils/constants/side-panel-commands"
import { sendMessage } from "@/utils/message"
import { SelectionToolbarFooterContent } from "../selection-toolbar-footer-content"

const mocks = vi.hoisted(() => ({ close: vi.fn<() => void>() }))

vi.mock("@/components/ui/selection-popover", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/components/ui/selection-popover")>()),
  useSelectionPopoverClose: () => mocks.close,
}))

vi.mock("@/utils/message", () => ({ sendMessage: vi.fn<(...args: any[]) => any>() }))

// Keeps the substitutions, which the shared mock drops: the waiting note puts key caps in one.
vi.mock("@/utils/i18n", () => ({
  i18n: {
    t: (key: string, substitutions?: unknown[]) =>
      substitutions?.length ? `${key}(${substitutions.join(",")})` : key,
  },
  getUiLocale: () => "en",
}))

const card: ChatFollowUpRequest["card"] = {
  source: { kind: "translation" },
  name: "Translation",
  targetCode: "zh-Hans",
  selection: "consolidates",
  answer: "巩固",
  provider: "Microsoft Translator",
}

/** Answers the follow-up with `result`, once `answer` is called. */
function mockFollowUp() {
  let answer!: (result: ChatFollowUpResult) => void
  vi.mocked(sendMessage).mockImplementation(async (type: string) => {
    if (type === "getSidePanelCommands") {
      return [{ name: SIDE_PANEL_COMMANDS.panel, shortcut: "Alt+Shift+S" }]
    }
    return await new Promise<ChatFollowUpResult>((resolve) => {
      answer = resolve
    })
  })
  return { answer: async (result: ChatFollowUpResult) => await act(async () => answer(result)) }
}

function renderFooter(followUp: Partial<SelectionFollowUp> = {}) {
  const onPageKeyDown = vi.fn<() => void>()
  const props = {
    pending: false,
    sessionKey: "1",
    getCard: () => card,
    ...followUp,
  }
  const view = render(
    <TooltipProvider>
      {/* The page around the popover: no key of the question may reach it. */}
      <div onKeyDown={onPageKeyDown}>
        <SelectionToolbarFooterContent
          start={<button type="button">Provider picker</button>}
          followUp={props}
          paragraphsText={null}
          titleText=""
          onRegenerate={vi.fn<() => void>()}
        />
      </div>
    </TooltipProvider>,
  )
  const rerender = (next: Partial<SelectionFollowUp>) =>
    view.rerender(
      <TooltipProvider>
        <div onKeyDown={onPageKeyDown}>
          <SelectionToolbarFooterContent
            start={<button type="button">Provider picker</button>}
            followUp={{ ...props, ...next }}
            paragraphsText={null}
            titleText=""
            onRegenerate={vi.fn<() => void>()}
          />
        </div>
      </TooltipProvider>,
    )
  return { onPageKeyDown, rerender }
}

const askButton = () => screen.getByRole("button", { name: "action.askFollowUp" })
const questionBox = () => screen.getByRole("textbox", { name: "action.followUpPlaceholder" })

function ask(question: string) {
  fireEvent.click(askButton())
  fireEvent.change(questionBox(), { target: { value: question } })
}

afterEach(() => {
  vi.mocked(sendMessage).mockReset()
  mocks.close.mockReset()
  vi.restoreAllMocks()
})

describe("Ask follow-up", () => {
  it("takes the provider picker's place, and turns the footer into a question box when pressed", () => {
    renderFooter()

    expect(screen.queryByRole("button", { name: "Provider picker" })).not.toBeInTheDocument()
    expect(screen.getByRole("button", { name: "action.regenerate" })).toBeInTheDocument()

    fireEvent.click(askButton())

    expect(questionBox()).toHaveFocus()
    expect(screen.getByRole("button", { name: "action.followUpBack" })).toBeInTheDocument()
    expect(screen.getByRole("button", { name: "action.followUpSend" })).toHaveAttribute(
      "aria-disabled",
      "true",
    )
    expect(screen.queryByRole("button", { name: "action.regenerate" })).not.toBeInTheDocument()
  })

  it("sends the question and the card on Enter, before anything is awaited, and closes once the panel shows it", async () => {
    const followUp = mockFollowUp()
    const { onPageKeyDown } = renderFooter()
    ask("  What does it mean here? ")

    fireEvent.keyDown(questionBox(), { key: "Enter" })

    // In the key's own handling: Chrome opens the side panel only then.
    expect(sendMessage).toHaveBeenCalledWith("chatFollowUp", {
      question: "What does it mean here?",
      card,
    })
    expect(onPageKeyDown).not.toHaveBeenCalled()
    expect(mocks.close).not.toHaveBeenCalled()

    await followUp.answer({ ok: true, shown: true })
    expect(mocks.close).toHaveBeenCalledOnce()
  })

  it("starts a new line on Shift+Enter, and goes back without closing the popover on Escape", () => {
    const { onPageKeyDown } = renderFooter()
    ask("Why")

    fireEvent.keyDown(questionBox(), { key: "Enter", shiftKey: true })
    expect(sendMessage).not.toHaveBeenCalled()

    fireEvent.keyDown(questionBox(), { key: "Escape" })
    expect(onPageKeyDown).not.toHaveBeenCalled()
    expect(askButton()).toHaveFocus()
    expect(mocks.close).not.toHaveBeenCalled()

    // The question is still there to go back to.
    fireEvent.click(askButton())
    expect(questionBox()).toHaveValue("Why")
  })

  it("waits for the card's answer", () => {
    const { rerender } = renderFooter({ pending: true })
    expect(askButton()).toBeDisabled()

    rerender({ pending: false })
    ask("Why?")
    rerender({ pending: true })
    fireEvent.keyDown(questionBox(), { key: "Enter" })

    expect(sendMessage).not.toHaveBeenCalled()
  })

  it("says how to get to the answer when the side panel can't show it, with the panel's keys", async () => {
    const followUp = mockFollowUp()
    renderFooter()
    ask("Why?")
    fireEvent.click(screen.getByRole("button", { name: "action.followUpSend" }))

    await followUp.answer({ ok: true, shown: false })

    const note = await screen.findByRole("status")
    expect(note).toHaveTextContent("action.followUpWaitingShortcut(")
    expect(note.querySelectorAll("kbd[data-slot='kbd']").length).toBeGreaterThan(0)
    expect(mocks.close).not.toHaveBeenCalled()
  })

  it("keeps the question and says so when it could not be sent", async () => {
    const add = vi.spyOn(toastManager, "add")
    const followUp = mockFollowUp()
    renderFooter()
    ask("Why?")
    fireEvent.keyDown(questionBox(), { key: "Enter" })

    await followUp.answer({ ok: false })

    expect(add).toHaveBeenCalledWith({ type: "error", title: "action.followUpFailed" })
    expect(questionBox()).toHaveValue("Why?")
    expect(screen.getByRole("button", { name: "action.followUpSend" })).toHaveAttribute(
      "aria-disabled",
      "false",
    )
  })

  it("starts over when the popover shows another selection", () => {
    const { rerender } = renderFooter()
    ask("Why?")

    rerender({ sessionKey: "2" })

    expect(askButton()).toBeInTheDocument()
    expect(screen.queryByRole("textbox")).not.toBeInTheDocument()
  })
})
