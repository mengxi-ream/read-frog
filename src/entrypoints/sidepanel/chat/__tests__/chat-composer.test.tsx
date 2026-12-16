// @vitest-environment jsdom

import { fireEvent, render, screen } from "@testing-library/react"
import { describe, expect, it, vi } from "vitest"
import { ChatComposer } from "../chat-composer"

vi.mock("@/components/llm-providers/use-feature-providers", () => ({
  useFeatureProvider: () => ({ providers: [], providerId: "p1", setProviderId: () => {} }),
}))

vi.mock("@/components/llm-providers/provider-selector", () => ({ default: () => null }))

vi.mock("@/utils/atoms/config", async () => {
  const { atom } = await import("jotai")
  const chat = atom({ providerId: "p1", webAccess: true })
  return {
    configFieldsAtomMap: {
      chat: atom(
        (get) => get(chat),
        (get, set, update: { webAccess?: boolean }) => set(chat, { ...get(chat), ...update }),
      ),
    },
  }
})

vi.mock("@/utils/i18n", () => ({
  i18n: { t: (key: string) => key },
  getUiLocale: () => "en",
}))

const page = { tabId: 7, title: "Goliath frog", url: "https://example.com/frog" }

function renderComposer(overrides: Partial<Parameters<typeof ChatComposer>[0]> = {}) {
  const props = {
    busy: false,
    onSend: vi.fn<(text: string) => void>(),
    onStop: vi.fn<() => void>(),
    page,
    pageAttached: true,
    onPageAttachedChange: vi.fn<(attached: boolean) => void>(),
    selection: "",
    onDismissSelection: vi.fn<() => void>(),
    highlights: [],
    onDismissHighlights: vi.fn<() => void>(),
    onLeaveOutHighlight: vi.fn<(id: string) => void>(),
    ...overrides,
  }
  render(<ChatComposer {...props} />)
  return props
}

const input = () => screen.getByRole<HTMLTextAreaElement>("textbox")

describe("ChatComposer", () => {
  it("sends on Enter, without the spaces around the message, and empties the box", () => {
    const { onSend } = renderComposer()
    fireEvent.change(input(), { target: { value: "  What is this page about?\n" } })
    fireEvent.keyDown(input(), { key: "Enter" })
    expect(onSend).toHaveBeenCalledWith("What is this page about?")
    expect(input().value).toBe("")
  })

  it("leaves Shift+Enter to break the line, and an input method's Enter to the input method", () => {
    const { onSend } = renderComposer()
    fireEvent.change(input(), { target: { value: "你好" } })
    fireEvent.keyDown(input(), { key: "Enter", shiftKey: true })
    fireEvent.keyDown(input(), { key: "Enter", isComposing: true })
    expect(onSend).not.toHaveBeenCalled()
    expect(input().value).toBe("你好")
  })

  it("sends nothing when there is nothing written", () => {
    const { onSend } = renderComposer()
    fireEvent.change(input(), { target: { value: "   " } })
    fireEvent.keyDown(input(), { key: "Enter" })
    fireEvent.click(screen.getByRole("button", { name: "sidePanel.chat.send" }))
    expect(onSend).not.toHaveBeenCalled()
  })

  it("turns the send button into stop while an answer is written, and keeps what is typed", () => {
    const { onSend, onStop } = renderComposer({ busy: true })
    fireEvent.change(input(), { target: { value: "One more thing" } })
    fireEvent.keyDown(input(), { key: "Enter" })
    expect(onSend).not.toHaveBeenCalled()
    expect(input().value).toBe("One more thing")

    expect(screen.queryByRole("button", { name: "sidePanel.chat.send" })).toBeNull()
    fireEvent.click(screen.getByRole("button", { name: "sidePanel.chat.stop" }))
    expect(onStop).toHaveBeenCalledOnce()
  })

  it("shows the page that goes with the message, and lets the user leave it out", () => {
    const { onPageAttachedChange } = renderComposer()
    expect(screen.getByText("Goliath frog")).toBeInTheDocument()
    expect(input()).toHaveAttribute("placeholder", "sidePanel.chat.placeholder")

    fireEvent.click(screen.getByRole("button", { name: "sidePanel.chat.context.detachPage" }))
    expect(onPageAttachedChange).toHaveBeenCalledWith(false)
  })

  it("offers to attach the page again once it was left out", () => {
    const { onPageAttachedChange } = renderComposer({ pageAttached: false })
    expect(screen.queryByText("Goliath frog")).toBeNull()
    expect(input()).toHaveAttribute("placeholder", "sidePanel.chat.placeholderNoPage")

    fireEvent.click(screen.getByRole("button", { name: "sidePanel.chat.context.attachPage" }))
    expect(onPageAttachedChange).toHaveBeenCalledWith(true)
  })

  it("has no page to attach on a tab Chat cannot read", () => {
    renderComposer({ page: null })
    expect(screen.queryByRole("button", { name: /sidePanel\.chat\.context/ })).toBeNull()
    expect(input()).toHaveAttribute("placeholder", "sidePanel.chat.placeholderNoPage")
  })

  it("shows the selection that goes with the message, and lets the user take it off", () => {
    const { onDismissSelection } = renderComposer({ selection: "ephemeral engineering" })
    expect(screen.getByText("ephemeral engineering")).toBeInTheDocument()
    fireEvent.click(screen.getByRole("button", { name: "sidePanel.chat.context.detachSelection" }))
    expect(onDismissSelection).toHaveBeenCalledOnce()
  })

  describe("the words annotated on the page", () => {
    const highlights = [
      { id: "h1", text: "aplomb", shown: "poise", sentence: "Avec un aplomb de voyageuse." },
      { id: "h2", text: "feu de paille", sentence: "Un feu de paille." },
    ]

    it("go as one chip, whose ✕ leaves them all out", () => {
      const { onDismissHighlights } = renderComposer({ highlights })
      expect(screen.getByText("sidePanel.chat.context.highlightsOther")).toBeInTheDocument()
      fireEvent.click(
        screen.getByRole("button", { name: "sidePanel.chat.context.detachHighlights" }),
      )
      expect(onDismissHighlights).toHaveBeenCalledOnce()
    })

    it("are listed when the chip is pressed, each with its meaning, and one can be left out", async () => {
      const { onLeaveOutHighlight, onDismissHighlights } = renderComposer({ highlights })
      fireEvent.click(
        screen.getByRole("button", { name: "sidePanel.chat.context.highlightsOther" }),
      )
      expect(await screen.findByText("sidePanel.chat.context.highlightsTitle")).toBeInTheDocument()
      expect(screen.getByText("aplomb")).toBeInTheDocument()
      expect(screen.getByText("· poise")).toBeInTheDocument()
      // Its sentence shows on hover.
      expect(screen.getByText("feu de paille").parentElement).toHaveAttribute(
        "title",
        "Un feu de paille.",
      )

      const leaveOut = screen.getAllByRole("button", {
        name: "sidePanel.chat.context.detachHighlight",
      })
      expect(leaveOut).toHaveLength(2)
      fireEvent.click(leaveOut[1]!)
      expect(onLeaveOutHighlight).toHaveBeenCalledWith("h2")
      expect(onDismissHighlights).not.toHaveBeenCalled()
    })

    it("says one word as one", () => {
      renderComposer({ highlights: highlights.slice(0, 1) })
      expect(screen.getByText("sidePanel.chat.context.highlightsOne")).toBeInTheDocument()
    })

    it("have no chip when there are none", () => {
      renderComposer({ page: null })
      expect(screen.queryByText(/sidePanel\.chat\.context\.highlights/)).toBeNull()
    })
  })

  it("turns Chat's web access off and on again with the globe beside the model", () => {
    renderComposer()
    const globe = screen.getByRole("button", { name: "sidePanel.chat.webAccess.label" })
    expect(globe).toHaveAttribute("aria-pressed", "true")
    expect(globe).toHaveAttribute("title", "sidePanel.chat.webAccess.turnedOn")

    fireEvent.click(globe)
    expect(globe).toHaveAttribute("aria-pressed", "false")
    expect(globe).toHaveAttribute("title", "sidePanel.chat.webAccess.turnedOff")

    fireEvent.click(globe)
    expect(globe).toHaveAttribute("aria-pressed", "true")
  })
})
