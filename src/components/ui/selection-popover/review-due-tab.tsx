import type { ReviewEntrySource } from "@read-frog/definitions"
import { domAnimation, LazyMotion, m, useReducedMotion } from "motion/react"
import { ArrowUpRightIcon } from "@/components/icons/arrow-up-right-icon"
import { env } from "@/env"
import { useReviewDueCount } from "@/hooks/use-review-due-count"
import { i18n } from "@/utils/i18n"
import { sendMessage } from "@/utils/message"
import { cn } from "@/utils/styles/utils"

// Stands in for the count in the localized text, which sets it in its own style.
const COUNT_MARK = "\uE000"

/**
 * "N cards to review": today's cards across the user's awake notebases
 * (`useReviewDueCount`), opening the website's combined review. Renders nothing
 * for guests, on errors, or when nothing is due. `className` places and frames it.
 */
export function ReviewDueLink({
  source,
  className,
}: {
  source: ReviewEntrySource
  className?: string
}) {
  const count = useReviewDueCount()
  const prefersReducedMotion = useReducedMotion() ?? false
  if (count === 0) {
    return null
  }

  const [before, after] = i18n
    .t(count === 1 ? "action.reviewDueOne" : "action.reviewDueOther", [COUNT_MARK])
    .split(COUNT_MARK)
  const reviewUrl = new URL("/review", env.WXT_WEBSITE_URL)
  reviewUrl.searchParams.set("source", source)

  return (
    <LazyMotion features={domAnimation}>
      <m.button
        type="button"
        initial="normal"
        whileHover={prefersReducedMotion ? undefined : "animate"}
        className={cn(
          "flex shrink-0 cursor-pointer items-center gap-1 text-muted-foreground transition-colors outline-none hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50",
          className,
        )}
        onClick={() => {
          void sendMessage("openPage", { url: reviewUrl.toString(), active: true })
        }}
      >
        <span>
          {before}
          {/* The dark accent is a fill (Lc 30 as text on the popover); its 300 step clears Lc 60. */}
          <span className="font-semibold text-accent dark:text-[var(--rf-cornflower-300)]">
            {count}
          </span>
          {after}
        </span>
        <ArrowUpRightIcon className="size-3.5" />
      </m.button>
    </LazyMotion>
  )
}

/** The link tucked into the popover's bottom-right corner, above the footer. */
export function ReviewDueTab({ source }: { source: ReviewEntrySource }) {
  return (
    <ReviewDueLink
      source={source}
      className="self-end rounded-tl-lg border-t border-l bg-popover py-1 pr-3 pl-2.5 text-xs hover:bg-muted/60 dark:hover:bg-muted/40"
    />
  )
}
