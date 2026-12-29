// @vitest-environment jsdom
import { readFile } from "node:fs/promises"
import path from "node:path"
import { fireEvent, render, screen } from "@testing-library/react"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { SUPPORTED_UI_LOCALES } from "@/utils/i18n/locales"
import { MasteryChart, StreakWeek } from "../review-parts"
import { getStreakWeek } from "../review-stats"

// i18n is mocked in tests, so the words are read from a locale file's `sidePanel.review` block;
// any other key comes back as itself.
const ui = vi.hoisted(() => ({ words: {} as Record<string, string> }))

vi.mock("@/utils/i18n", () => ({
  i18n: { t: (key: string) => ui.words[key.replace("sidePanel.review.", "")] ?? key },
  getUiLocale: () => "en",
}))

async function readReviewWords(locale: string): Promise<Record<string, string>> {
  const text = await readFile(
    path.resolve(__dirname, "../../../../locales", `${locale}.yml`),
    "utf8",
  )
  const block = /^ {2}review:\n((?: {4}.*\n)+)/m.exec(text)?.[1] ?? ""
  return Object.fromEntries(
    [...block.matchAll(/^ {4}(\w+): "?(.*?)"?$/gm)].map(([, key, value]) => [key, value]),
  )
}

function points(totals: number[]) {
  return totals.map((total, index) => ({
    date: `2026-12-${String(index + 1).padStart(2, "0")}`,
    total,
  }))
}

describe("the week row's words", () => {
  it.each(SUPPORTED_UI_LOCALES)("has seven days, Monday first, in %s", async (locale) => {
    const words = await readReviewWords(locale)
    const letters = words.weekdayLetters?.split(" ") ?? []
    const names = words.weekdayNames?.split(",") ?? []
    expect(letters).toHaveLength(7)
    expect(names).toHaveLength(7)
    expect([...letters, ...names].every((word) => word.trim() === word && word !== "")).toBe(true)
  })

  it("come from the locale file, so Azerbaijani gets its own words in any browser", async () => {
    ui.words = await readReviewWords("az")
    render(<StreakWeek week={getStreakWeek(new Set(["2026-12-14"]), "2026-12-15")} />)
    const days = screen.getAllByRole("listitem")
    expect(days[0]).toHaveTextContent("B.e.")
    expect(days[0]).toHaveTextContent("bazar ertəsi: ")
    expect(days[6]).toHaveTextContent(/^Bbazar$/)
  })
})

describe("MasteryChart", () => {
  beforeEach(() => {
    ui.words = {}
  })

  it("writes its dates in digits, never with the UI language's month words", () => {
    const { container } = render(<MasteryChart points={points([10, 20, 30])} goal={null} />)
    // The axis under the plot: the first day, then today.
    const firstDay = container.querySelector(
      "figure span[aria-hidden] + div span, .justify-between > span",
    )
    expect(firstDay?.textContent).toMatch(/^(?:12\D+0?1|0?1\D+12)\D?$/)
  })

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
