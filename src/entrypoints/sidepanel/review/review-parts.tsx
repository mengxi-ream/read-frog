import type { ReactNode } from "react"
import type { MasteryPoint, StreakWeekDay } from "./review-stats"
import type { ReviewStartSurface } from "@/types/analytics"
import { IconCheck } from "@tabler/icons-react"
import { useId, useState } from "react"
import { ArrowUpRightIcon } from "@/components/icons/arrow-up-right-icon"
import { buttonVariants } from "@/components/ui/base-ui/button"
import { env } from "@/env"
import { trackSidePanelEvent } from "@/utils/analytics"
import { i18n } from "@/utils/i18n"
import { cn } from "@/utils/styles/utils"
import { getCumulativeScale } from "./review-stats"

// Stands in for a number in localized text, which sets it in its own style.
const NUMBER_MARK = ""

/** Localized text with `value` set in its own style where the text's `$1` was. */
export function TextWithNumber({
  text,
  value,
  className,
}: {
  text: (mark: string) => string
  value: ReactNode
  className?: string
}) {
  const [before, after] = text(NUMBER_MARK).split(NUMBER_MARK)
  return (
    <>
      {before}
      <span className={className}>{value}</span>
      {after}
    </>
  )
}

/**
 * The `source` the website's review counts a visit from (`REVIEW_ENTRY_SOURCES` in
 * @read-frog/definitions, which gets these two values). Until the website knows them it counts
 * these visits as direct ones.
 */
const REVIEW_ENTRY_SOURCE = {
  side_panel_review: "extension_side_panel",
  chat_summary: "extension_chat_summary",
} as const satisfies Record<ReviewStartSurface, string>

/**
 * The one way into a review from the panel: the website's, every awake notebase together, in a new
 * tab. Chrome's panel belongs to the window, so it stays open beside the review; the panel in a
 * page stays in the tab it was opened in.
 */
export function StartReviewButton({
  surface,
  dueCount,
  size = "default",
  variant = "default",
  className,
  children,
}: {
  surface: ReviewStartSurface
  dueCount: number
  size?: "default" | "sm" | "lg"
  variant?: "default" | "outline"
  className?: string
  children: ReactNode
}) {
  const url = new URL("/review", env.WXT_WEBSITE_URL)
  url.searchParams.set("source", REVIEW_ENTRY_SOURCE[surface])

  return (
    <a
      href={url.href}
      target="_blank"
      rel="noopener noreferrer"
      className={cn(buttonVariants({ variant, size }), className)}
      onClick={() => {
        void trackSidePanelEvent({
          event: "review_start_clicked",
          properties: { surface, due_count: dueCount },
        })
      }}
    >
      {children}
      <ArrowUpRightIcon className="size-3.5 opacity-70" />
    </a>
  )
}

/** A number with its label under it. */
export function Stat({ value, unit, label }: { value: ReactNode; unit: string; label: string }) {
  return (
    <div className="flex min-w-0 flex-col gap-0.5">
      <span className="truncate text-lg leading-tight font-semibold tabular-nums">
        {value}
        <span className="ml-0.5 text-xs font-normal text-muted-foreground">{unit}</span>
      </span>
      <span className="truncate text-xs text-muted-foreground">{label}</span>
    </div>
  )
}

/** Monday to Sunday, as the website's streak card: a check on each day with a review. */
export function StreakWeek({ week, className }: { week: StreakWeekDay[]; className?: string }) {
  // The words come from the locale files, Monday first, not the browser's date data: Chromium has
  // none for some UI languages, Azerbaijani among them, and falls back to ICU's root ("M12 15").
  const letters = i18n.t("sidePanel.review.weekdayLetters").split(" ")
  const names = i18n.t("sidePanel.review.weekdayNames").split(",")

  return (
    <ol
      aria-label={i18n.t("sidePanel.review.week")}
      className={cn("grid w-full grid-cols-7 gap-1", className)}
    >
      {week.map((day, index) => {
        const name = names[index] ?? day.date
        const status = day.isFuture
          ? undefined
          : day.reviewed
            ? i18n.t("sidePanel.review.dayReviewed")
            : i18n.t("sidePanel.review.dayNotReviewed")
        return (
          <li key={day.date} className="flex flex-col items-center gap-1">
            <span
              aria-hidden="true"
              className={cn(
                "text-[11px] font-medium text-muted-foreground",
                day.isToday && "font-semibold text-foreground",
              )}
            >
              {letters[index]}
            </span>
            <span
              aria-hidden="true"
              className={cn(
                "flex aspect-square w-full max-w-6 items-center justify-center rounded-full",
                day.reviewed
                  ? "bg-linear-to-br from-streak to-streak-ember text-white"
                  : day.isToday
                    ? "border border-dashed border-streak"
                    : day.isFuture
                      ? "bg-muted/50"
                      : "bg-muted",
              )}
            >
              {day.reviewed && <IconCheck className="size-[50%]" />}
            </span>
            <span className="sr-only">{status ? `${name}: ${status}` : name}</span>
          </li>
        )
      })}
    </ol>
  )
}

const CHART_HEIGHT = 112

/**
 * The mastered cards since sign-up, drawn as the website's mastery card draws them: a running total
 * from 0, the area washed in chart-1 from 24% to nothing, a 2 px line, the goal dashed, the last day
 * as a dot. Hovering shows a day's total. One series, so no legend: the card's title names it.
 *
 * The SVG stretches to the panel's width (`preserveAspectRatio="none"`, lines kept at their width
 * by `non-scaling-stroke`); the dot, the labels and the tooltip are HTML on top, so they don't
 * stretch with it.
 */
export function MasteryChart({ points, goal }: { points: MasteryPoint[]; goal: number | null }) {
  const [hover, setHover] = useState<number | null>(null)
  const gradientId = `mastery${useId().replace(/[^\w-]/g, "")}`
  if (points.length < 2) return null

  const scale = getCumulativeScale(Math.max(...points.map((point) => point.total)), goal)
  const x = (index: number) => (index / (points.length - 1)) * 100
  const y = (value: number) => (1 - value / scale.max) * 100
  const line = points
    .map((point, index) => `${index === 0 ? "M" : "L"}${x(index)},${y(point.total)}`)
    .join(" ")
  // Digits only, in the browser's own order ("12/15", "15.12."), like the extension's other dates:
  // the UI language's month words can be ICU's root ("M12 15"), and "en" covers every English reader.
  const dayFormat = new Intl.DateTimeFormat(undefined, {
    month: "numeric",
    day: "numeric",
    timeZone: "UTC",
  })
  const formatDay = (date: string) => dayFormat.format(new Date(`${date}T00:00:00Z`))
  // A hover from before the points were sampled again, past their new end, marks none.
  const hovered = hover !== null && hover < points.length ? hover : null
  const marked = hovered ?? points.length - 1
  const markedPoint = points[marked]!

  return (
    <figure className="m-0 flex gap-1.5" aria-label={i18n.t("sidePanel.review.chartLabel")}>
      <div aria-hidden="true" className="relative w-7 shrink-0" style={{ height: CHART_HEIGHT }}>
        {scale.ticks.map((tick) => (
          <span
            key={tick}
            className="absolute right-0 -translate-y-1/2 text-[10px] leading-none text-muted-foreground tabular-nums"
            style={{ top: `${y(tick)}%` }}
          >
            {tick}
          </span>
        ))}
      </div>
      <div className="min-w-0 flex-1">
        <div
          data-slot="mastery-plot"
          className="relative"
          style={{ height: CHART_HEIGHT }}
          onMouseLeave={() => setHover(null)}
          onMouseMove={(event) => {
            const box = event.currentTarget.getBoundingClientRect()
            const ratio = (event.clientX - box.left) / box.width
            setHover(
              Math.max(0, Math.min(points.length - 1, Math.round(ratio * (points.length - 1)))),
            )
          }}
        >
          <svg
            aria-hidden="true"
            viewBox="0 0 100 100"
            preserveAspectRatio="none"
            className="absolute inset-0 size-full overflow-visible"
          >
            <defs>
              <linearGradient id={gradientId} x1="0" x2="0" y1="0" y2="1">
                <stop offset="0" stopColor="var(--color-chart-1)" stopOpacity={0.24} />
                <stop offset="1" stopColor="var(--color-chart-1)" stopOpacity={0} />
              </linearGradient>
            </defs>
            {scale.ticks.map((tick) => (
              <line
                key={tick}
                x1="0"
                x2="100"
                y1={y(tick)}
                y2={y(tick)}
                stroke="var(--color-border)"
                strokeWidth={1}
                vectorEffect="non-scaling-stroke"
              />
            ))}
            {goal !== null && (
              <line
                x1="0"
                x2="100"
                y1={y(goal)}
                y2={y(goal)}
                stroke="var(--color-muted-foreground)"
                strokeDasharray="4 4"
                strokeWidth={1.5}
                vectorEffect="non-scaling-stroke"
              />
            )}
            <path d={`${line} L100,100 L0,100 Z`} fill={`url(#${gradientId})`} />
            <path
              d={line}
              fill="none"
              stroke="var(--color-chart-1)"
              strokeWidth={2}
              strokeLinecap="round"
              strokeLinejoin="round"
              vectorEffect="non-scaling-stroke"
            />
            {hovered !== null && (
              <line
                x1={x(hovered)}
                x2={x(hovered)}
                y1="0"
                y2="100"
                stroke="var(--color-border)"
                strokeWidth={1}
                vectorEffect="non-scaling-stroke"
              />
            )}
          </svg>
          {goal !== null && (
            <span
              aria-hidden="true"
              className="absolute right-0 -translate-y-full pb-0.5 text-[10px] leading-none text-muted-foreground tabular-nums"
              style={{ top: `${y(goal)}%` }}
            >
              {i18n.t("sidePanel.review.goal", [goal])}
            </span>
          )}
          <span
            aria-hidden="true"
            className="absolute size-2 -translate-x-1/2 -translate-y-1/2 rounded-full bg-chart-1 ring-2 ring-card"
            style={{ left: `${x(marked)}%`, top: `${y(markedPoint.total)}%` }}
          />
          {hovered !== null && (
            <div
              aria-hidden="true"
              className={cn(
                "pointer-events-none absolute top-0 rounded-md border bg-popover px-2 py-1 text-[11px] whitespace-nowrap text-popover-foreground",
                x(hovered) > 50 ? "-translate-x-[calc(100%+8px)]" : "translate-x-2",
              )}
              style={{ left: `${x(hovered)}%` }}
            >
              <div className="text-muted-foreground">{formatDay(markedPoint.date)}</div>
              <div>
                <TextWithNumber
                  text={(mark) =>
                    i18n.t(
                      markedPoint.total === 1
                        ? "sidePanel.review.masteredOne"
                        : "sidePanel.review.masteredOther",
                      [mark],
                    )
                  }
                  value={markedPoint.total}
                  className="font-semibold tabular-nums"
                />
              </div>
            </div>
          )}
        </div>
        <div
          aria-hidden="true"
          className="mt-1.5 flex justify-between text-[10px] leading-none text-muted-foreground"
        >
          <span>{formatDay(points[0]!.date)}</span>
          <span>{i18n.t("sidePanel.review.chartToday")}</span>
        </div>
      </div>
    </figure>
  )
}
