import { IconCards } from "@tabler/icons-react"
import { useEffect, useRef } from "react"
import { StreakFlame } from "@/components/streak-flame"
import {
  Item,
  ItemActions,
  ItemContent,
  ItemDescription,
  ItemMedia,
  ItemTitle,
} from "@/components/ui/base-ui/item"
import { useReviewDue } from "@/hooks/use-review-due-count"
import { trackSidePanelEvent } from "@/utils/analytics"
import { i18n } from "@/utils/i18n"
import { StartReviewButton, TextWithNumber } from "../review/review-parts"
import { useReviewProgress } from "../review/use-review-progress"

/**
 * Chat's review summary, on a new conversation's empty page: the cards due today and the streak,
 * with a way into the website's review. Gone once the conversation starts, and never there for a
 * guest or someone with no awake notebase. With nothing due it says the day is done, or that there
 * was nothing to review, once today's answers have loaded to tell which.
 *
 * `shown` is whether Chat is on screen: it stays mounted behind another tool.
 */
export function ChatReviewSummary({ shown }: { shown: boolean }) {
  const due = useReviewDue()
  const progress = useReviewProgress()
  const hasCard =
    due.status === "ready" &&
    due.awakeNotebaseCount > 0 &&
    (due.count > 0 || progress.activityStatus === "ready")

  // Once as it appears on screen, with the count it appeared with. The background keeps one a day,
  // so a new conversation showing it again isn't counted either.
  const counted = useRef(false)
  useEffect(() => {
    if (!hasCard || !shown || counted.current) return
    counted.current = true
    void trackSidePanelEvent({
      event: "chat_review_summary_shown",
      properties: { due_count: due.count },
    })
  }, [hasCard, shown, due.count])

  if (!hasCard) return null

  const streak =
    progress.activityStatus === "ready"
      ? i18n.t(
          progress.streak === 1 ? "sidePanel.review.streakOne" : "sidePanel.review.streakOther",
          [progress.streak],
        )
      : null
  const answers =
    progress.activityStatus === "ready" && due.count === 0 && progress.answersToday > 0
      ? i18n.t(
          progress.answersToday === 1
            ? "sidePanel.chat.reviewSummary.answersOne"
            : "sidePanel.chat.reviewSummary.answersOther",
          [progress.answersToday],
        )
      : null

  return (
    // A container, so the icon can leave a narrow panel's card to its words and button.
    <Item
      variant="outline"
      size="sm"
      className="@container w-full flex-nowrap rounded-lg text-left"
    >
      <ItemMedia variant="icon" className="hidden rounded-md @[15rem]:flex">
        <IconCards />
      </ItemMedia>
      <ItemContent className="min-w-0 gap-0.5">
        <ItemTitle className="w-full">
          <span className="min-w-0 text-pretty">
            {due.count > 0 ? (
              <TextWithNumber
                text={(mark) =>
                  i18n.t(
                    due.count === 1
                      ? "sidePanel.chat.reviewSummary.dueOne"
                      : "sidePanel.chat.reviewSummary.dueOther",
                    [mark],
                  )
                }
                value={due.count}
                // The dark accent is a fill (Lc 31 as text on the panel); its 300 step clears Lc 60.
                className="text-accent tabular-nums dark:text-[var(--rf-cornflower-300)]"
              />
            ) : progress.answersToday > 0 ? (
              i18n.t("sidePanel.review.doneTitle")
            ) : (
              i18n.t("sidePanel.review.nothingDueTitle")
            )}
          </span>
        </ItemTitle>
        {streak && (
          <ItemDescription className="flex items-start gap-1 text-xs">
            <StreakFlame lit={progress.streak > 0} className="mt-px h-3.5 w-2.5 shrink-0" />
            <span className="min-w-0 text-pretty tabular-nums">
              {answers ? `${streak} · ${answers}` : streak}
            </span>
          </ItemDescription>
        )}
      </ItemContent>
      {due.count > 0 && (
        <ItemActions>
          <StartReviewButton
            surface="chat_summary"
            dueCount={due.count}
            size="sm"
            variant="outline"
          >
            {i18n.t("sidePanel.chat.reviewSummary.review")}
          </StartReviewButton>
        </ItemActions>
      )}
    </Item>
  )
}
