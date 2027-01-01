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
  const { takeSelection, lookedUpRange } = useLookedUpText("action", true)
  const lookUp = () => {
    const text = screen.getByText("winter").firstChild!
    takeSelection([{ startContainer: text, startOffset: 0, endContainer: text, endOffset: 6 }])
  }
  return (
    <>
      <p>winter</p>
      <button type="button" data-testid="look-up" onClick={lookUp} />
      <SelectionPopover.Root open anchor={{ x: 0, y: 0 }}>
        <SelectionPopover.Content lookedUpRange={lookedUpRange}>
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
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

// A scroll of the reader's ends the one before.
it("keeps the text in sight anew when a pinned window is run on the same text again", () => {
  render(<PinnedWindow />)
  fireEvent.click(screen.getByTestId("look-up"))
  fireEvent.click(screen.getByTestId("look-up"))
  expect(vi.mocked(keepAboveWindow).mock.calls.map(([, range]) => String(range))).toEqual([
    "winter",
    "winter",
  ])
})
