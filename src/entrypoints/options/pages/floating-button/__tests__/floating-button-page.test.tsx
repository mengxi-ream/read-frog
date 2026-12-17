// @vitest-environment jsdom

import type { ReactNode } from "react"
import { render, screen } from "@testing-library/react"
import { createStore, Provider } from "jotai"
import { afterEach, describe, expect, it, vi } from "vitest"
import { configAtom } from "@/utils/atoms/config"
import { DEFAULT_CONFIG } from "@/utils/constants/config"
import { FloatingButtonPage } from ".."

vi.mock("../../../components/page-layout", () => ({
  PageLayout: ({ description, children }: { description: ReactNode; children: ReactNode }) => (
    <div>
      <p>{description}</p>
      {children}
    </div>
  ),
}))
vi.mock("../floating-button-preview", () => ({ FloatingButtonPreview: () => null }))
vi.mock("../display", () => ({ DisplaySection: () => <section>display</section> }))
vi.mock("../click-action", () => ({ ClickActionSection: () => <section>click action</section> }))

function renderFloatingButtonPage(sidePanelOn: boolean) {
  const store = createStore()
  store.set(configAtom, {
    ...DEFAULT_CONFIG,
    sidePanel: { ...DEFAULT_CONFIG.sidePanel, enabled: sidePanelOn },
  })

  return render(
    <Provider store={store}>
      <FloatingButtonPage />
    </Provider>,
  )
}

describe("floating button page", () => {
  afterEach(() => {
    vi.unstubAllEnvs()
  })

  it.each(["chrome", "edge", "firefox"])(
    "hides click action in %s while simple mode turned the side panel off",
    (target) => {
      vi.stubEnv("BROWSER", target)
      renderFloatingButtonPage(false)

      expect(screen.queryByText("click action")).toBeNull()
      expect(screen.getByText("display")).toBeInTheDocument()
      expect(
        screen.getByText("options.floatingButton.pageDescriptionWithoutClickAction"),
      ).toBeInTheDocument()
    },
  )

  it.each(["chrome", "edge"])(
    "lets a click open the side panel in %s while the side panel is on",
    (target) => {
      vi.stubEnv("BROWSER", target)
      renderFloatingButtonPage(true)

      expect(screen.getByText("click action")).toBeInTheDocument()
      expect(screen.getByText("options.floatingButton.pageDescription")).toBeInTheDocument()
    },
  )

  // Safari has no side panel, and Firefox opens its sidebar from no click in the page.
  it.each(["safari", "firefox"])(
    "has no click action to set in %s, even with the side panel switch on",
    (target) => {
      vi.stubEnv("BROWSER", target)
      renderFloatingButtonPage(true)

      expect(screen.queryByText("click action")).toBeNull()
      expect(screen.getByText("display")).toBeInTheDocument()
      expect(
        screen.getByText("options.floatingButton.pageDescriptionWithoutClickAction"),
      ).toBeInTheDocument()
    },
  )
})
