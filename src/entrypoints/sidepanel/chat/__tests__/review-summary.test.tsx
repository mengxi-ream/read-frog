// @vitest-environment jsdom

import type { ReviewProgress } from "../../review/use-review-progress"
import type { ReviewDue } from "@/hooks/use-review-due-count"
import type { SidePanelAnalyticsEvent } from "@/types/analytics"
import { fireEvent, render, screen } from "@testing-library/react"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { ChatReviewSummary } from "../review-summary"

const { state, trackSidePanelEvent } = vi.hoisted(() => ({
  state: { due: {} as ReviewDue, progress: {} as ReviewProgress },
  trackSidePanelEvent: vi.fn<(event: SidePanelAnalyticsEvent) => void>(),
}))

vi.mock("@/hooks/use-review-due-count", () => ({ useReviewDue: () => state.due }))
vi.mock("../../review/use-review-progress", () => ({ useReviewProgress: () => state.progress }))
vi.mock("@/utils/analytics", () => ({ trackSidePanelEvent }))

function due(overrides: Partial<ReviewDue> = {}): ReviewDue {
  return {
    status: "ready",
    count: 32,
    new: 9,
    learning: 2,
    review: 21,
    notebaseCount: 1,
    awakeNotebaseCount: 1,
    refetch: () => {},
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
    masteryPoints: [],
    masteryGoal: null,
    backlogDays: 0,
    refetch: () => {},
    ...overrides,
  }
}

describe("ChatReviewSummary", () => {
  beforeEach(() => {
    state.due = due()
    state.progress = progress()
    trackSidePanelEvent.mockReset()
  })

  it("shows the cards due and the streak, with a way into the website's review", () => {
    render(<ChatReviewSummary shown />)
    expect(screen.getByText("32")).toBeInTheDocument()
    expect(screen.getByText("sidePanel.review.streakOther")).toBeInTheDocument()

    const review = screen.getByRole("link", { name: /sidePanel\.chat\.reviewSummary\.review/ })
    expect(new URL(review.getAttribute("href")!).searchParams.get("source")).toBe(
      "extension_chat_summary",
    )
    fireEvent.click(review)
    expect(trackSidePanelEvent).toHaveBeenCalledWith({
      event: "review_start_clicked",
      properties: { surface: "chat_summary", due_count: 32 },
    })
  })

  it("is counted once as it appears", () => {
    const { rerender } = render(<ChatReviewSummary shown />)
    state.due = due({ count: 31 })
    rerender(<ChatReviewSummary shown />)
    expect(trackSidePanelEvent).toHaveBeenCalledTimes(1)
    expect(trackSidePanelEvent).toHaveBeenCalledWith({
      event: "chat_review_summary_shown",
      properties: { due_count: 32 },
    })
  })

  it("is counted only once Chat is on screen, not while it waits behind another tool", () => {
    const { rerender } = render(<ChatReviewSummary shown={false} />)
    expect(screen.getByText("32")).toBeInTheDocument()
    expect(trackSidePanelEvent).not.toHaveBeenCalled()

    rerender(<ChatReviewSummary shown />)
    expect(trackSidePanelEvent).toHaveBeenCalledExactlyOnceWith({
      event: "chat_review_summary_shown",
      properties: { due_count: 32 },
    })
  })

  it("with nothing due, waits for today's answers before saying whether the day is done", () => {
    state.due = due({ count: 0, new: 0, learning: 0, review: 0 })
    state.progress = progress({ status: "loading", activityStatus: "loading", answersToday: 0 })
    const { container, rerender } = render(<ChatReviewSummary shown />)
    expect(container).toBeEmptyDOMElement()
    expect(trackSidePanelEvent).not.toHaveBeenCalled()

    state.progress = progress({ answersToday: 18 })
    rerender(<ChatReviewSummary shown />)
    expect(screen.getByText("sidePanel.review.doneTitle")).toBeInTheDocument()
    expect(trackSidePanelEvent).toHaveBeenCalledOnce()
  })

  it("needs only today's answers: a mastery chart that failed to load doesn't hide it", () => {
    state.due = due({ count: 0, new: 0, learning: 0, review: 0 })
    state.progress = progress({ status: "error", answersToday: 18 })
    render(<ChatReviewSummary shown />)
    expect(screen.getByText("sidePanel.review.doneTitle")).toBeInTheDocument()
    expect(screen.getByText(/sidePanel\.review\.streakOther/)).toBeInTheDocument()
  })

  it("says the day is done, without a button, once nothing is due", () => {
    state.due = due({ count: 0, new: 0, learning: 0, review: 0 })
    render(<ChatReviewSummary shown />)
    expect(screen.getByText("sidePanel.review.doneTitle")).toBeInTheDocument()
    expect(screen.queryByRole("link")).toBeNull()
  })

  it("isn't there for a guest, while loading, or without an awake notebase", () => {
    for (const shown of [
      due({ status: "guest", count: 0 }),
      due({ status: "loading", count: 0 }),
      due({ count: 0, awakeNotebaseCount: 0 }),
    ]) {
      state.due = shown
      const { container, unmount } = render(<ChatReviewSummary shown />)
      expect(container).toBeEmptyDOMElement()
      unmount()
    }
    expect(trackSidePanelEvent).not.toHaveBeenCalled()
  })
})
