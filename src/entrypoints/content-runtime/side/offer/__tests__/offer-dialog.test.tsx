// @vitest-environment jsdom
import { fireEvent, render, screen } from "@testing-library/react"
import { describe, expect, it, vi } from "vitest"
import { OfferDialog } from "../offer-dialog"

vi.mock("@/utils/i18n", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/utils/i18n")>()),
  getUiLocale: () => "en",
}))

const offer = { sample: "advanced", title: "Title", description: "", buttons: null } as const

describe("the picture in an offer", () => {
  it("keeps the arrow keys that move its divider from the page under it", async () => {
    const pageTurned = vi.fn<(key: string) => void>()
    const onKeyDown = (event: KeyboardEvent) => pageTurned(event.key)
    document.addEventListener("keydown", onKeyDown)
    const container = document.body.appendChild(document.createElement("div"))
    render(<OfferDialog offer={offer} onClose={() => {}} container={container} />, { container })

    const divider = await screen.findByRole("slider")
    const before = Number(divider.getAttribute("aria-valuenow"))
    fireEvent.keyDown(divider, { key: "ArrowLeft" })

    expect(Number(divider.getAttribute("aria-valuenow"))).toBe(before - 5)
    expect(pageTurned).not.toHaveBeenCalled()
    document.removeEventListener("keydown", onKeyDown)
  })

  it("goes, and leaves the offer, on a page that doesn't let it load", async () => {
    render(<OfferDialog offer={offer} onClose={() => {}} container={document.body} />)
    const dialog = await screen.findByRole("dialog")
    fireEvent.error(dialog.querySelector("img")!)
    expect(screen.queryByRole("slider")).not.toBeInTheDocument()
    expect(screen.getByText("Title")).toBeInTheDocument()
  })
})
