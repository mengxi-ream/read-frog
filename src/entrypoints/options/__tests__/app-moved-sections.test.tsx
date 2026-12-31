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
vi.mock("../pages/shortcuts", () => ({
  ShortcutsPage: () => <LocationProbe page="shortcuts" />,
}))
vi.mock("../pages/preference/config/manual-sync", () => ({
  ManualSyncPage: () => <LocationProbe page="manual-sync" />,
}))
vi.mock("../pages/advanced/site-rules", () => ({
  SiteRulesPage: () => <LocationProbe page="site-rules" />,
}))
vi.mock("../pages/file-translation", () => ({
  FileTranslationPage: () => <LocationProbe page="file-translation" />,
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

  for (const sectionId of ["google-drive-sync", "manual-config-sync"]) {
    it(`sends an old ${sectionId} link to the Manual sync page`, async () => {
      renderAt(`/preference?section=${sectionId}`)

      expect((await screen.findByTestId("page")).textContent).toBe(
        `manual-sync /preference/manual-sync?section=${sectionId}`,
      )
    })
  }

  for (const sectionId of ["beta-experience", "toString", "constructor", "__proto__"]) {
    it(`keeps Preferences for section=${sectionId}`, async () => {
      renderAt(`/preference?section=${sectionId}`)

      expect((await screen.findByTestId("page")).textContent).toBe(
        `preference /preference?section=${sectionId}`,
      )
    })
  }
})

describe("the Shortcuts page, which moved into Preferences", () => {
  for (const [entry, landsOn] of [
    ["/shortcuts", "/preference/shortcuts"],
    [
      "/shortcuts?section=input-translation-hotkey",
      "/preference/shortcuts?section=input-translation-hotkey",
    ],
  ] as const) {
    it(`sends an old link (${entry}) to its new place`, async () => {
      renderAt(entry)

      expect((await screen.findByTestId("page")).textContent).toBe(`shortcuts ${landsOn}`)
    })
  }
})

describe("the Site rules page, which moved from Page Translation to Advanced", () => {
  for (const search of ["", "?section=site-rules-user-rules"]) {
    it(`sends an old link (${search || "to the page"}) to its new place`, async () => {
      renderAt(`/page-translation/translation-control/site-rules${search}`)

      expect((await screen.findByTestId("page")).textContent).toBe(
        `site-rules /advanced/site-rules${search}`,
      )
    })
  }
})

describe("the PDFs and Ebooks pages, which became File Translation", () => {
  for (const [entry, landsOn] of [
    ["/pdf", "/file-translation"],
    ["/ebooks", "/file-translation"],
    ["/pdf?section=pdf-viewer-button", "/file-translation?section=pdf-viewer-button"],
    ["/ebooks?section=ebook-translation", "/file-translation?section=ebook-translation"],
  ] as const) {
    it(`sends an old link (${entry}) to its new place`, async () => {
      renderAt(entry)

      expect((await screen.findByTestId("page")).textContent).toBe(`file-translation ${landsOn}`)
    })
  }
})
