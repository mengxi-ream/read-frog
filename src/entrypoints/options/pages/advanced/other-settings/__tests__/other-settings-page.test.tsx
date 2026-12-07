// @vitest-environment jsdom
import type { ReactNode } from "react"
import { fireEvent, render, screen } from "@testing-library/react"
import { atom, createStore, Provider } from "jotai"
import { describe, expect, it, vi } from "vitest"
import { analyticsEnabledAtom } from "@/utils/atoms/analytics"
import { OtherSettingsPage } from ".."

vi.mock("@/utils/i18n", () => ({
  i18n: { t: (key: string) => key },
}))

vi.mock("@/components/help-tooltip", () => ({
  HelpTooltip: ({ children }: { children: ReactNode }) => <span>{children}</span>,
}))

vi.mock("@/utils/atoms/analytics", () => {
  const enabledAtom = atom(true)
  return {
    analyticsEnabledAtom: atom(
      (get) => get(enabledAtom),
      (_get, set, next: boolean) => {
        set(enabledAtom, next)
      },
    ),
  }
})

vi.mock("../../../components/page-layout", () => ({
  PageLayout: ({
    title,
    description,
    children,
  }: {
    title: ReactNode
    description?: ReactNode
    children: ReactNode
  }) => (
    <div>
      <h1>{title}</h1>
      <p>{description}</p>
      {children}
    </div>
  ),
}))

describe("OtherSettingsPage", () => {
  it("renders the analytics toggle under Advanced -> Other settings", () => {
    const store = createStore()
    render(
      <Provider store={store}>
        <OtherSettingsPage />
      </Provider>,
    )

    expect(
      screen.getByRole("heading", { name: "options.advanced.otherSettings.title" }),
    ).toBeInTheDocument()
    const toggle = screen.getByRole("switch", {
      name: "options.advanced.otherSettings.userExperience.analytics.title",
    })
    expect(toggle).toHaveAttribute("aria-checked", "true")

    fireEvent.click(toggle)

    expect(store.get(analyticsEnabledAtom)).toBe(false)
    expect(toggle).toHaveAttribute("aria-checked", "false")
  })
})
