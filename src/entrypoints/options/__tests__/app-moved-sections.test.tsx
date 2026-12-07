// @vitest-environment jsdom
import { render, screen } from "@testing-library/react"
import { MemoryRouter, useLocation } from "react-router"
import { describe, expect, it, vi } from "vitest"
import App from "../app"

function LocationProbe({ page }: { page: string }) {
  const location = useLocation()
  return <div data-testid="page">{`${page} ${location.pathname}${location.search}`}</div>
}

vi.mock("../pages/preference", () => ({
  PreferencePage: () => <LocationProbe page="preference" />,
}))
vi.mock("../pages/advanced/other-settings", () => ({
  OtherSettingsPage: () => <LocationProbe page="other-settings" />,
}))

function renderAt(entry: string) {
  render(
    <MemoryRouter initialEntries={[entry]}>
      <App />
    </MemoryRouter>,
  )
}

describe("options sections that moved off Preferences", () => {
  for (const entry of ["/preference?section=analytics", "/?section=analytics"]) {
    it(`sends an old analytics link (${entry}) to Other settings`, async () => {
      renderAt(entry)

      expect((await screen.findByTestId("page")).textContent).toBe(
        "other-settings /advanced/other-settings?section=analytics",
      )
    })
  }

  it("keeps Preferences for its own sections", async () => {
    renderAt("/preference?section=beta-experience")

    expect((await screen.findByTestId("page")).textContent).toBe(
      "preference /preference?section=beta-experience",
    )
  })
})
