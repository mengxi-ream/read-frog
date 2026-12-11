// @vitest-environment jsdom
import { render, screen } from "@testing-library/react"
import { MemoryRouter } from "react-router"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { NotebasePage } from ".."

vi.mock("@/env", () => ({
  env: { WXT_WEBSITE_URL: "https://www.readfrog.app" },
}))

vi.mock("@/utils/i18n", () => ({
  i18n: { t: (key: string, args?: unknown[]) => (args ? `${key}(${args.join(",")})` : key) },
}))

const due = vi.hoisted(() => ({ count: 0 }))

vi.mock("@/hooks/use-review-due-count", () => ({
  useReviewDueCount: () => due.count,
}))

// The preview is a picture; this test is about the rows under it.
vi.mock("../notebase-preview", () => ({ NotebasePreview: () => null }))

function renderPage() {
  return render(
    <MemoryRouter>
      <NotebasePage />
    </MemoryRouter>,
  )
}

function reviewDescription() {
  return screen.getByText("options.notebase.review.title").parentElement!.textContent
}

beforeEach(() => {
  due.count = 0
})

describe("NotebasePage", () => {
  it("says how many cards are due today when there are some", () => {
    due.count = 23
    renderPage()

    expect(reviewDescription()).toContain("options.notebase.review.dueOther(23)")
  })

  it("uses the singular for one card", () => {
    due.count = 1
    renderPage()

    expect(reviewDescription()).toContain("options.notebase.review.dueOne(1)")
  })

  it("says what review is, with no count, when nothing is due (guests too)", () => {
    renderPage()

    expect(reviewDescription()).toContain("options.notebase.review.description")
  })

  it("leads to the website's review and notebases, whatever the count", () => {
    renderPage()

    expect(screen.getByRole("link", { name: "options.notebase.review.start" })).toHaveAttribute(
      "href",
      "https://www.readfrog.app/review",
    )
    expect(screen.getByRole("link", { name: "options.notebase.manage.open" })).toHaveAttribute(
      "href",
      "https://www.readfrog.app/home",
    )
  })

  it("links the two ways words get in to their settings pages", () => {
    renderPage()

    expect(
      screen.getByRole("link", { name: "options.selectionToolbar.customActions.title" }),
    ).toHaveAttribute("href", "/custom-actions")
    expect(screen.getByRole("link", { name: "options.mcp.title" })).toHaveAttribute("href", "/mcp")
  })
})
