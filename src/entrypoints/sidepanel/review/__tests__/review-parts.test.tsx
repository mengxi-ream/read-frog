// @vitest-environment jsdom
import { fireEvent, render } from "@testing-library/react"
import { describe, expect, it, vi } from "vitest"
import { MasteryChart } from "../review-parts"

function points(totals: number[]) {
  return totals.map((total, index) => ({
    date: `2026-12-${String(index + 1).padStart(2, "0")}`,
    total,
  }))
}

describe("MasteryChart", () => {
  it("drops a hover past the end when the points are sampled again, instead of breaking", () => {
    const { container, rerender } = render(
      <MasteryChart points={points([10, 20, 30, 40, 55])} goal={null} />,
    )
    const plot = container.querySelector<HTMLElement>("[data-slot=mastery-plot]")!
    vi.spyOn(plot, "getBoundingClientRect").mockReturnValue(
      DOMRect.fromRect({ x: 0, y: 0, width: 100, height: 100 }),
    )
    fireEvent.mouseMove(plot, { clientX: 99 })
    expect(plot).toHaveTextContent("55")

    rerender(<MasteryChart points={points([10, 30, 50])} goal={null} />)
    expect(plot).not.toHaveTextContent("55")
    expect(plot).not.toHaveTextContent("sidePanel.review.masteredOther")
  })
})
