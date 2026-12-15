// @vitest-environment jsdom
import { fireEvent, render, screen, waitFor } from "@testing-library/react"
import { describe, expect, it, vi } from "vitest"
import { TooltipProvider } from "@/components/ui/base-ui/tooltip"
import { CreditRateBadge, formatCreditRateMultiple } from "../credit-rate-badge"

vi.mock("@/utils/i18n", () => ({
  i18n: {
    t: (key: string, values?: Array<string | number>) =>
      values ? `${key}:${values.join("|")}` : key,
  },
}))

const SOL_DESCRIPTION = "hostedAi.creditRate.tooltip:20|Claude Haiku 5.5"

function renderBadge(props: Partial<Parameters<typeof CreditRateBadge>[0]> = {}) {
  render(
    <TooltipProvider>
      <CreditRateBadge multiple={20} baselineName="Claude Haiku 5.5" {...props} />
    </TooltipProvider>,
  )
}

async function hover(element: HTMLElement) {
  fireEvent.mouseEnter(element)
  fireEvent.focus(element)
  return waitFor(() => {
    const tooltip = document.querySelector<HTMLElement>("[data-slot='tooltip-content']")
    expect(tooltip).toBeInTheDocument()
    return tooltip!
  })
}

describe("formatCreditRateMultiple", () => {
  it("writes a whole multiple without decimals and any other with one", () => {
    expect(formatCreditRateMultiple(20)).toBe("20")
    expect(formatCreditRateMultiple(3)).toBe("3")
    expect(formatCreditRateMultiple(2.5)).toBe("2.5")
  })
})

describe("CreditRateBadge", () => {
  it("shows the multiple and is named for the sentence the tooltip says", () => {
    renderBadge()

    const badge = screen.getByRole("img", { name: SOL_DESCRIPTION })
    expect(badge).toHaveTextContent(/^20×$/)
    // Not focusable: inside a menu option, a focusable child breaks the
    // listbox's arrow-key navigation.
    expect(badge).not.toHaveAttribute("tabindex")
    expect(badge.tagName).toBe("SPAN")
  })

  it("keeps one decimal of a fractional multiple", () => {
    renderBadge({ multiple: 2.5 })

    expect(
      screen.getByRole("img", { name: "hostedAi.creditRate.tooltip:2.5|Claude Haiku 5.5" }),
    ).toHaveTextContent(/^2\.5×$/)
  })

  it("keeps its warning colour in a highlighted menu row", () => {
    renderBadge()

    expect(screen.getByRole("img", { name: SOL_DESCRIPTION })).toHaveClass(
      "text-warning!",
      "tabular-nums",
    )
  })

  it("says how fast it uses credit, and against which model, on hover", async () => {
    renderBadge()

    const tooltip = await hover(screen.getByRole("img", { name: SOL_DESCRIPTION }))

    expect(tooltip).toHaveTextContent(SOL_DESCRIPTION)
  })

  it("puts the tooltip on the layer it is given, sized to its text", async () => {
    renderBadge({ tooltipPositionerClassName: "z-2147483647" })

    // Inside the selection popover, the default z-50 paints under the popover
    // and its menus, and the box tooltips portal into has no width.
    const tooltip = await hover(screen.getByRole("img", { name: SOL_DESCRIPTION }))

    expect(tooltip.parentElement).toHaveClass("z-2147483647")
    expect(tooltip).toHaveClass("w-max")
  })
})
