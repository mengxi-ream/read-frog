import type { ReactNode } from "react"
import type { ReviewProgress } from "./use-review-progress"
import type { ReviewDue } from "@/hooks/use-review-due-count"
import { IconAlertTriangle, IconBooks, IconCards, IconZzz } from "@tabler/icons-react"
import { HelpTooltip } from "@/components/help-tooltip"
import { ArrowUpRightIcon } from "@/components/icons/arrow-up-right-icon"
import { StreakFlame } from "@/components/streak-flame"
import { Button, buttonVariants } from "@/components/ui/base-ui/button"
import { Card, CardContent } from "@/components/ui/base-ui/card"
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/base-ui/empty"
import { Skeleton } from "@/components/ui/base-ui/skeleton"
import { openLogIn } from "@/components/user-account-menu/shared"
import { env } from "@/env"
import { useReviewDue } from "@/hooks/use-review-due-count"
import { i18n } from "@/utils/i18n"
import { cn } from "@/utils/styles/utils"
import { SidePanelToolHeader } from "../components/tool-header"
import { MasteryChart, Stat, StartReviewButton, StreakWeek, TextWithNumber } from "./review-parts"
import { useReviewProgress } from "./use-review-progress"

/** While the panel is open, the numbers follow a review going on in another tab. */
export const REVIEW_REFETCH_INTERVAL_MS = 60_000

/** One box of the column, at the column's one radius. */
function Panel({ className, children }: { className?: string; children: ReactNode }) {
  return (
    <Card size="sm" className={cn("rounded-lg", className)}>
      <CardContent className="flex flex-col gap-3">{children}</CardContent>
    </Card>
  )
}

function plural(count: number, one: string, other: string) {
  return count === 1 ? one : other
}

function SignedOut() {
  return (
    <Empty className="px-0 pt-10">
      <EmptyHeader>
        <EmptyMedia variant="icon">
          <IconCards className="size-6" />
        </EmptyMedia>
        <EmptyTitle>{i18n.t("sidePanel.review.signedOut.title")}</EmptyTitle>
        <EmptyDescription>{i18n.t("sidePanel.review.signedOut.description")}</EmptyDescription>
      </EmptyHeader>
      <EmptyContent>
        <Button onClick={openLogIn}>{i18n.t("sidePanel.review.signedOut.logIn")}</Button>
      </EmptyContent>
    </Empty>
  )
}

/** A page with nothing to review yet, and the website's Home, where the user can change that. */
function HomeEmpty({
  icon,
  title,
  description,
  action,
}: {
  icon: ReactNode
  title: string
  description: string
  action: string
}) {
  return (
    <Empty className="px-0 pt-10">
      <EmptyHeader>
        <EmptyMedia variant="icon">{icon}</EmptyMedia>
        <EmptyTitle>{title}</EmptyTitle>
        <EmptyDescription>{description}</EmptyDescription>
      </EmptyHeader>
      <EmptyContent>
        <a
          href={new URL("/home", env.WXT_WEBSITE_URL).href}
          target="_blank"
          rel="noopener noreferrer"
          className={buttonVariants({ variant: "outline", size: "sm" })}
        >
          {action}
          <ArrowUpRightIcon className="size-3.5 opacity-70" />
        </a>
      </EmptyContent>
    </Empty>
  )
}

function NoNotebase() {
  return (
    <HomeEmpty
      icon={<IconBooks className="size-6" />}
      title={i18n.t("sidePanel.review.noNotebase.title")}
      description={i18n.t("sidePanel.review.noNotebase.description")}
      action={i18n.t("sidePanel.review.noNotebase.create")}
    />
  )
}

/**
 * Every notebase asleep: sleeping notebases are left out of the count, so nothing is due, and
 * "Nothing to review today" would hide that they are only asleep. The website's review says the
 * same (auto-sleep puts a notebase to sleep after weeks without use).
 */
function AllAsleep() {
  return (
    <HomeEmpty
      icon={<IconZzz className="size-6" />}
      title={i18n.t("sidePanel.review.asleep.title")}
      description={i18n.t("sidePanel.review.asleep.description")}
      action={i18n.t("sidePanel.review.asleep.wake")}
    />
  )
}

function LoadFailed({ onRetry }: { onRetry: () => void }) {
  return (
    <Empty className="px-0 pt-10">
      <EmptyHeader>
        <EmptyTitle>{i18n.t("sidePanel.review.error.title")}</EmptyTitle>
      </EmptyHeader>
      <EmptyContent>
        <Button variant="outline" onClick={onRetry}>
          {i18n.t("sidePanel.review.error.retry")}
        </Button>
      </EmptyContent>
    </Empty>
  )
}

function Loading() {
  return (
    <div role="status" aria-busy="true" className="flex flex-col gap-3">
      <Skeleton className="h-36 rounded-lg" />
      <Skeleton className="h-16 rounded-lg" />
      <Skeleton className="h-44 rounded-lg" />
    </div>
  )
}

/** "New 9 · Learning 2 · Due 21": what is left today, in the website's order. */
function DueBreakdown({ due }: { due: ReviewDue }) {
  const parts = [
    due.new > 0 && i18n.t("sidePanel.review.breakdown.new", [due.new]),
    due.learning > 0 && i18n.t("sidePanel.review.breakdown.learning", [due.learning]),
    due.review > 0 && i18n.t("sidePanel.review.breakdown.review", [due.review]),
  ].filter((part): part is string => typeof part === "string")
  return (
    <span className="block truncate text-xs text-muted-foreground tabular-nums">
      {parts.join(" · ")}
    </span>
  )
}

function DueNow({ due, progress }: { due: ReviewDue; progress: ReviewProgress }) {
  return (
    <Panel>
      <div className="flex flex-col gap-1">
        <p className="text-sm text-muted-foreground">{i18n.t("sidePanel.review.dueLabel")}</p>
        <p className="text-3xl leading-none font-semibold tracking-tight tabular-nums">
          {due.count}
          <span className="ml-1 text-sm font-normal tracking-normal text-muted-foreground">
            {plural(
              due.count,
              i18n.t("sidePanel.review.cardUnitOne"),
              i18n.t("sidePanel.review.cardUnitOther"),
            )}
          </span>
        </p>
        <DueBreakdown due={due} />
      </div>
      <StartReviewButton
        surface="side_panel_review"
        dueCount={due.count}
        size="lg"
        className="w-full"
      >
        {i18n.t("sidePanel.review.start")}
      </StartReviewButton>
      {progress.backlogDays >= 2 && (
        <p className="flex items-start gap-1.5 text-xs text-muted-foreground">
          <IconAlertTriangle className="mt-px size-3.5 shrink-0 text-warning" />
          <span>{i18n.t("sidePanel.review.backlog", [progress.backlogDays])}</span>
        </p>
      )}
    </Panel>
  )
}

function TodayStats({ progress }: { progress: ReviewProgress }) {
  return (
    <div className="grid grid-cols-2 gap-2">
      <Stat
        value={progress.answersToday}
        unit={plural(
          progress.answersToday,
          i18n.t("sidePanel.review.answerUnitOne"),
          i18n.t("sidePanel.review.answerUnitOther"),
        )}
        label={i18n.t("sidePanel.review.answersToday")}
      />
      <Stat
        value={progress.minutesToday}
        unit={i18n.t("sidePanel.review.minuteUnit")}
        label={i18n.t("sidePanel.review.minutesToday")}
      />
    </div>
  )
}

function signed(value: number) {
  return value > 0 ? `+${value}` : String(value)
}

/** Mastered cards now and how they grew since sign-up: the website's mastery card, smaller. */
function Mastery({ progress }: { progress: ReviewProgress }) {
  return (
    <Panel>
      <div className="flex items-baseline justify-between gap-2">
        <span className="flex min-w-0 items-center gap-1 text-sm">
          <span className="truncate">
            <TextWithNumber
              text={(mark) =>
                i18n.t(
                  progress.mastered === 1
                    ? "sidePanel.review.masteredOne"
                    : "sidePanel.review.masteredOther",
                  [mark],
                )
              }
              value={progress.mastered}
              className="font-semibold tabular-nums"
            />
          </span>
          <HelpTooltip>{i18n.t("sidePanel.review.masteredHelp")}</HelpTooltip>
        </span>
        <span className="shrink-0 text-xs text-muted-foreground tabular-nums">
          {i18n.t("sidePanel.review.thisWeek", [signed(progress.masteredThisWeek)])}
        </span>
      </div>
      <MasteryChart points={progress.masteryPoints} goal={progress.masteryGoal} />
    </Panel>
  )
}

function Streak({ progress, large }: { progress: ReviewProgress; large?: boolean }) {
  const streakText = (mark: string | number) =>
    i18n.t(progress.streak === 1 ? "sidePanel.review.streakOne" : "sidePanel.review.streakOther", [
      mark,
    ])
  if (large) {
    return (
      <Panel>
        <div className="flex flex-col items-center gap-2 pt-2 text-center">
          <StreakFlame lit={progress.streak > 0} className="h-12 w-9 text-muted-foreground" />
          <span className="text-sm">
            <TextWithNumber
              text={streakText}
              value={progress.streak}
              className="mx-0.5 text-3xl leading-none font-semibold tracking-tight tabular-nums"
            />
          </span>
        </div>
        <StreakWeek week={progress.week} className="max-w-60 self-center" />
      </Panel>
    )
  }
  return (
    <Panel>
      <div className="flex items-center gap-2">
        <StreakFlame
          lit={progress.streak > 0}
          className="h-6 w-[18px] shrink-0 text-muted-foreground"
        />
        <div className="min-w-0">
          <p className="text-sm">
            <TextWithNumber
              text={streakText}
              value={progress.streak}
              className="font-semibold tabular-nums"
            />
          </p>
          {progress.answersToday === 0 && progress.streak > 0 && (
            <p className="text-xs text-muted-foreground">
              {i18n.t("sidePanel.review.streakNext", [progress.streak + 1])}
            </p>
          )}
        </div>
      </div>
      <StreakWeek week={progress.week} />
    </Panel>
  )
}

/**
 * Nothing left today: the day's work under the streak's flame. "Done for today" once something
 * was reviewed, "Nothing to review today" when nothing was due.
 */
function NothingDue({ progress }: { progress: ReviewProgress }) {
  return (
    <>
      <Streak progress={progress} large />
      <Panel>
        <p className="text-base font-medium">
          {progress.answersToday > 0
            ? i18n.t("sidePanel.review.doneTitle")
            : i18n.t("sidePanel.review.nothingDueTitle")}
        </p>
        <TodayStats progress={progress} />
      </Panel>
      <Mastery progress={progress} />
    </>
  )
}

/**
 * The panel's Review: what is due today and a way into the website's review, then where the user
 * stands (today's answers, mastered cards since sign-up, the streak). Reviewing itself happens on
 * the website.
 */
export function ReviewTool() {
  const due = useReviewDue({ refetchInterval: REVIEW_REFETCH_INTERVAL_MS })
  const progress = useReviewProgress({ refetchInterval: REVIEW_REFETCH_INTERVAL_MS })

  let content: ReactNode
  if (due.status === "guest") {
    content = <SignedOut />
  } else if (due.status === "error" || progress.status === "error") {
    content = (
      <LoadFailed
        onRetry={() => {
          due.refetch()
          progress.refetch()
        }}
      />
    )
  } else if (due.status === "loading" || progress.status === "loading") {
    content = <Loading />
  } else if (due.notebaseCount === 0) {
    content = <NoNotebase />
  } else if (due.awakeNotebaseCount === 0) {
    content = <AllAsleep />
  } else if (due.count === 0) {
    content = <NothingDue progress={progress} />
  } else {
    content = (
      <>
        <DueNow due={due} progress={progress} />
        <Panel>
          <TodayStats progress={progress} />
        </Panel>
        <Mastery progress={progress} />
        <Streak progress={progress} />
      </>
    )
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="mx-auto w-full max-w-[640px]">
        <SidePanelToolHeader title={i18n.t("sidePanel.tools.review")} />
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto">
        <div className="mx-auto flex w-full max-w-[640px] flex-col gap-3 px-4 pt-1 pb-4">
          {content}
        </div>
      </div>
    </div>
  )
}
