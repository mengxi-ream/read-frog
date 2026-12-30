// @vitest-environment jsdom
import { fireEvent, render, screen } from "@testing-library/react"
import { expect, it, vi } from "vitest"
import { MangaButton } from "../manga-button"

const { controller, snapshot } = vi.hoisted(() => ({
  controller: {
    setButtonMounted: () => {},
    onButtonClick: () => {},
    hideHint: vi.fn<(action: "close" | "open" | null) => void>(),
  },
  snapshot: { available: true, enabled: true, starting: false, hint: false },
}))

vi.mock("../../controller", () => ({ getMangaController: () => controller }))
vi.mock("../use-manga", () => ({ useMangaSnapshot: () => snapshot }))
vi.mock("../../../main", () => ({ shadowWrapper: null }))

// A browser focuses a button as the mouse goes down on it, and Space then clicks it again.
it.each([
  ["by itself", false],
  ["with its hint", true],
])("leaves the site's focus alone when it is clicked, %s", (_, hint) => {
  snapshot.hint = hint
  render(<MangaButton side="right" />)
  const isFocused = fireEvent.mouseDown(screen.getByTestId("manga-button"))
  expect(isFocused).toBe(false)
})

it("lets a reader on the keyboard past its hint", () => {
  snapshot.hint = true
  render(<MangaButton side="right" />)
  const guards = [...document.querySelectorAll<HTMLElement>("[data-base-ui-focus-guard]")]
  const isBeforeButton = (guard: HTMLElement) =>
    guard.compareDocumentPosition(screen.getByTestId("manga-button")) &
    Node.DOCUMENT_POSITION_FOLLOWING
  fireEvent.focus(guards.find(isBeforeButton)!)
  expect(controller.hideHint).toHaveBeenCalledWith(null)
})
