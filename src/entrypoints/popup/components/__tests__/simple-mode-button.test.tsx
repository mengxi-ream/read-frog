// @vitest-environment jsdom
import { fireEvent, render, screen } from "@testing-library/react"
import { describe, expect, it, vi } from "vitest"
import { TooltipProvider } from "@/components/ui/base-ui/tooltip"
import { SimpleModeButton } from "../simple-mode-button"

vi.mock("@/utils/i18n", () => ({ i18n: { t: (key: string) => key } }))
vi.mock("@/components/feature-switch", () => ({
  FeatureSwitch: ({ id }: { id: string }) => <input type="checkbox" aria-label={id} />,
}))

function renderButton() {
  return render(
    <TooltipProvider>
      <SimpleModeButton />
    </TooltipProvider>,
  )
}

function simpleModeButton() {
  return screen.getByRole("button", { name: "options.simpleMode.title" })
}

describe("SimpleModeButton", () => {
  it("is an icon named by its label, so the header has room for the account name", () => {
    renderButton()
    expect(simpleModeButton()).toHaveTextContent("")
  })

  it("shows its label on hover", async () => {
    renderButton()
    fireEvent.mouseEnter(simpleModeButton())
    fireEvent.mouseMove(simpleModeButton())

    expect(
      (await screen.findByText("options.simpleMode.title")).closest("[data-slot=tooltip-content]"),
    ).not.toBeNull()
  })

  it("opens the top-level switches", async () => {
    renderButton()
    fireEvent.click(simpleModeButton())

    expect(await screen.findByText("options.simpleMode.drawerDescription")).toBeInTheDocument()
    expect(screen.getByRole("checkbox", { name: "translationHub" })).toBeInTheDocument()
  })
})
