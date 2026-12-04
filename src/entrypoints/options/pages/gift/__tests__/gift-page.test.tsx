// @vitest-environment jsdom
import type { ReactNode } from "react"
import { cleanup, render, screen } from "@testing-library/react"
import { afterEach, describe, expect, it, vi } from "vitest"
import { GiftPage } from ".."

let giftStatusResult: { status: unknown; isPending: boolean; isError: boolean }

vi.mock("#imports", () => ({
  i18n: { t: (key: string) => key },
}))

vi.mock("react-router", () => ({
  Navigate: ({ to }: { to: string }) => <div data-testid="navigate" data-to={to} />,
}))

vi.mock("../../../components/page-layout", () => ({
  PageLayout: ({ title, children }: { title: string; children: ReactNode }) => (
    <main>
      <h1>{title}</h1>
      {children}
    </main>
  ),
}))

vi.mock("../use-gift-status", () => ({
  useGiftStatus: () => giftStatusResult,
}))

afterEach(cleanup)

describe("GiftPage", () => {
  it("says the slots could not load, rather than sending a member home, when the request fails", () => {
    giftStatusResult = { status: undefined, isPending: false, isError: true }
    render(<GiftPage />)
    expect(screen.getByTestId("gift-load-error").textContent).toBe("options.gift.loadError")
    expect(screen.queryByTestId("navigate")).toBeNull()
  })

  it("sends anyone who cannot gift to the settings home", () => {
    giftStatusResult = { status: { eligible: false }, isPending: false, isError: false }
    render(<GiftPage />)
    expect(screen.getByTestId("navigate").dataset.to).toBe("/")
  })
})
