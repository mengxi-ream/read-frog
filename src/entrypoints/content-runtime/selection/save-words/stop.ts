import type { PageSaveWordsState } from "@read-frog/definitions"
import type { AnalyticsFailureReason } from "@/types/analytics"

/** What stops every word that is left, not just the one it came up with. */
export class SavingStopped extends Error {
  constructor(
    readonly status: Exclude<PageSaveWordsState["status"], "saving" | "done">,
    readonly reason: AnalyticsFailureReason,
    /** Tells the reader, where the page can't: it only knows that something is in the way. */
    readonly tell?: () => void,
  ) {
    super(`${status}: ${reason}`)
    this.name = "SavingStopped"
  }
}

/** The place refused what this answer holds, so another answer is worth paying for. */
export class AnswerRefused extends Error {
  readonly reason: AnalyticsFailureReason = "validation"
}
