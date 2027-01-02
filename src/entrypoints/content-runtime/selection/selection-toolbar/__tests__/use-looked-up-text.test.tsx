// @vitest-environment jsdom
import { fireEvent, render, screen } from "@testing-library/react"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { SelectionPopover } from "@/components/ui/selection-popover"
import { keepAboveWindow } from "@/components/ui/selection-popover/keep-above-window"
import { useLookedUpText } from "../use-looked-up-text"

vi.mock("@/components/ui/selection-popover/keep-above-window", () => ({
  keepAboveWindow: vi.fn<typeof keepAboveWindow>(() => () => {}),
}))

function PinnedWindow() {
  const { takeSelection, lookedUpText } = useLookedUpText("action", true)
  const lookUp = () => {
    const text = screen.getByText("winter").firstChild!
    takeSelection({
      text: "winter",
      ranges: [{ startContainer: text, startOffset: 0, endContainer: text, endOffset: 6 }],
    })
  }
  // As in Firefox, which has no range for it.
  const lookUpInTextBox = () => {
    const element = screen.getByRole<HTMLInputElement>("textbox")
    const { value } = element
    takeSelection({
      text: value,
      ranges: [],
      textControl: { element, value, selectionStart: 0, selectionEnd: value.length },
    })
  }
  return (
    <>
      <p>winter</p>
      <input defaultValue="cabins" />
      <button type="button" data-testid="look-up" onClick={lookUp} />
      <button type="button" data-testid="look-up-in-text-box" onClick={lookUpInTextBox} />
      <SelectionPopover.Root open anchor={{ x: 0, y: 0 }}>
        <SelectionPopover.Content lookedUpText={lookedUpText}>
          <SelectionPopover.Body>The answer</SelectionPopover.Body>
        </SelectionPopover.Content>
      </SelectionPopover.Root>
    </>
  )
}

beforeEach(() => {
  vi.spyOn(navigator, "userAgent", "get").mockReturnValue(
    "Mozilla/5.0 (Android 16; Mobile; rv:162.0) Gecko/162.0 Firefox/162.0",
  )
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  )
})

afterEach(() => {
  vi.mocked(keepAboveWindow).mockClear()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

// A scroll of the reader's ends the one before.
it("keeps the text in sight anew when a pinned window is run on the same text again", () => {
  render(<PinnedWindow />)
  fireEvent.click(screen.getByTestId("look-up"))
  fireEvent.click(screen.getByTestId("look-up"))
  expect(vi.mocked(keepAboveWindow).mock.calls.map(([, { node }]) => node.textContent)).toEqual([
    "winter",
    "winter",
  ])
})

it("keeps text in sight that a text box holds", () => {
  render(<PinnedWindow />)
  const input = screen.getByRole("textbox")
  input.getBoundingClientRect = () => new DOMRect(12, 300, 388, 42)
  fireEvent.click(screen.getByTestId("look-up-in-text-box"))
  const [, text] = vi.mocked(keepAboveWindow).mock.lastCall!
  expect(text.node).toBe(input)
  expect(text.measure()).toEqual({ top: 300, bottom: 342 })
})
