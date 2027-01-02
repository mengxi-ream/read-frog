// @vitest-environment jsdom
import { fireEvent, render, screen } from "@testing-library/react"
import { expect, it, vi } from "vitest"
import { ImportFileButton } from "../import-file-button"

// On a phone a tap lands on the button, whatever is inside it, and so does a key everywhere.
it("opens the file picker from the button itself", () => {
  const openPicker = vi.spyOn(HTMLInputElement.prototype, "click").mockImplementation(() => {})
  render(
    <ImportFileButton accept=".json" onFile={() => {}}>
      Import
    </ImportFileButton>,
  )
  fireEvent.click(screen.getByRole("button"))
  expect(openPicker).toHaveBeenCalledOnce()
})
