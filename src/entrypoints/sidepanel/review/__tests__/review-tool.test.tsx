// @vitest-environment jsdom

import type { ReviewProgress } from "../use-review-progress"
import type { ReviewDue } from "@/hooks/use-review-due-count"
import type { SidePanelAnalyticsEvent } from "@/types/analytics"
import { fireEvent, render, screen } from "@testing-library/react"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { ReviewTool } from "../review-tool"

const { state, trackSidePanelEvent, openLogIn } = vi.hoisted(() => ({
  state: { due: {} as ReviewDue, progress: {} as ReviewProgress },
  trackSidePanelEvent: vi.fn<(event: SidePanelAnalyticsEvent) => void>(),
  openLogIn: vi.fn<() => void>(),
}))

vi.mock("@/hooks/use-review-due-count", () => ({ useReviewDue: () => state.due }))
vi.mock("../use-review-progress", () => ({ useReviewProgress: () => state.progress }))
vi.mock("@/utils/analytics", () => ({ trackSidePanelEvent }))
vi.mock("@/components/user-account-menu/shared", () => ({ openLogIn }))

function due(overrides: Partial<ReviewDue> = {}): ReviewDue {
  return {
    status: "ready",
    count: 32,
    new: 9,
    learning: 2,
    review: 21,
    notebaseCount: 3,
    awakeNotebaseCount: 2,
    refetch: vi.fn<() => void>(),
    ...overrides,
  }
}

function progress(overrides: Partial<ReviewProgress> = {}): ReviewProgress {
  return {
    status: "ready",
    activityStatus: "ready",
    answersToday: 18,
    minutesToday: 9,
    streak: 9,
    week: [],
    mastered: 146,
    masteredThisWeek: 12,
    masteryPoints: [
      { date: "2026-12-16", total: 140 },
      { date: "2026-12-17", total: 146 },
    ],
    masteryGoal: 200,
    backlogDays: 0,
    refetch: vi.fn<() => void>(),
    ...overrides,
  }
}

describe("ReviewTool", () => {
  beforeEach(() => {
    state.due = due()
    state.progress = progress()
    trackSidePanelEvent.mockReset()
    openLogIn.mockReset()
  })

  it("leads with today's cards and opens the website's review from the side panel", () => {
    render(<ReviewTool />)
    expect(screen.getByText("32")).toBeInTheDocument()
    const start = screen.getByRole("link", { name: /sidePanel\.review\.start/ })
    const url = new URL(start.getAttribute("href")!)
    expect(url.pathname).toBe("/review")
    expect(url.searchParams.get("source")).toBe("extension_side_panel")
    expect(start).toHaveAttribute("target", "_blank")

    fireEvent.click(start)
    expect(trackSidePanelEvent).toHaveBeenCalledWith({
      event: "review_start_clicked",
      properties: { surface: "side_panel_review", due_count: 32 },
    })
  })

  it("shows today's answers, the mastered cards with their chart, and the streak", () => {
    render(<ReviewTool />)
    expect(screen.getByText("18")).toBeInTheDocument()
    expect(screen.getByText("146")).toBeInTheDocument()
    expect(screen.getByRole("figure", { name: "sidePanel.review.chartLabel" })).toBeInTheDocument()
    expect(screen.getByText("sidePanel.review.streakOther")).toBeInTheDocument()
  })

  it("warns of a backlog of two days or more", () => {
    state.progress = progress({ backlogDays: 1 })
    const { rerender } = render(<ReviewTool />)
    expect(screen.queryByText("sidePanel.review.backlog")).toBeNull()

    state.progress = progress({ backlogDays: 3 })
    rerender(<ReviewTool />)
    expect(screen.getByText("sidePanel.review.backlog")).toBeInTheDocument()
  })

  it("says the day is done once nothing is left, and that nothing was due when nothing was reviewed", () => {
    state.due = due({ count: 0, new: 0, learning: 0, review: 0 })
    const { rerender } = render(<ReviewTool />)
    expect(screen.getByText("sidePanel.review.doneTitle")).toBeInTheDocument()
    expect(screen.queryByRole("link", { name: /sidePanel\.review\.start/ })).toBeNull()

    state.progress = progress({ answersToday: 0 })
    rerender(<ReviewTool />)
    expect(screen.getByText("sidePanel.review.nothingDueTitle")).toBeInTheDocument()
  })

  it("asks a guest to log in", () => {
    state.due = due({ status: "guest", count: 0 })
    state.progress = progress({ status: "guest" })
    render(<ReviewTool />)
    fireEvent.click(screen.getByRole("button", { name: "sidePanel.review.signedOut.logIn" }))
    expect(openLogIn).toHaveBeenCalled()
  })

  it("tells someone without a notebase how cards are made", () => {
    state.due = due({ count: 0, notebaseCount: 0, awakeNotebaseCount: 0 })
    render(<ReviewTool />)
    expect(screen.getByText("sidePanel.review.noNotebase.title")).toBeInTheDocument()
  })

  it("says every notebase is asleep, not that nothing is due, and links to the website's Home", () => {
    state.due = due({
      count: 0,
      new: 0,
      learning: 0,
      review: 0,
      notebaseCount: 2,
      awakeNotebaseCount: 0,
    })
    render(<ReviewTool />)
    expect(screen.getByText("sidePanel.review.asleep.title")).toBeInTheDocument()
    expect(screen.queryByText("sidePanel.review.nothingDueTitle")).toBeNull()
    const home = screen.getByRole("link", { name: /sidePanel\.review\.asleep\.wake/ })
    expect(new URL(home.getAttribute("href")!).pathname).toBe("/home")
  })

  it("offers to load again after an error", () => {
    state.progress = progress({ status: "error" })
    render(<ReviewTool />)
    fireEvent.click(screen.getByRole("button", { name: "sidePanel.review.error.retry" }))
    expect(state.due.refetch).toHaveBeenCalled()
    expect(state.progress.refetch).toHaveBeenCalled()
  })
})
