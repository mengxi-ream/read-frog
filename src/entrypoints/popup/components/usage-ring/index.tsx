import type { UsageReading, UsageReadingPool } from "./usage-summary"
import { IconArrowUpRight } from "@tabler/icons-react"
import { useEffect, useState } from "react"
import { match } from "ts-pattern"
import { useHostedAiStatus } from "@/components/llm-providers/use-hosted-ai-status"
import { Button } from "@/components/ui/base-ui/button"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/base-ui/popover"
import { Separator } from "@/components/ui/base-ui/separator"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/base-ui/tooltip"
import { AiSubtitlesUsage, useAiSubtitlesUsage } from "@/components/usage/ai-subtitles-usage"
import { BuiltInAiUsage } from "@/components/usage/built-in-ai-usage"
import { NEAR_LIMIT_REMAINING_PERCENT } from "@/components/usage/usage-group"
import { useResolvedAccountPlan } from "@/components/user-account-menu/shared"
import { useFeatureOn } from "@/hooks/use-feature-on"
import { pricingUrl } from "@/utils/error-action"
import { i18n } from "@/utils/i18n"
import { openInNewTab, openOptionsPage } from "@/utils/navigation"
import { cn } from "@/utils/styles/utils"
import { holdPopupMinHeight, releasePopupMinHeight } from "../../popup-height"
import { getRingPercent, readAiSubtitlesUsage, readBuiltInAiUsage } from "./usage-summary"

const RING_SIZE = 16
const RING_STROKE = 2
/** The gap between the ring and its panel. */
const PANEL_SIDE_OFFSET = 6
/** The room kept between the panel and the popup window's bottom edge. */
const PANEL_BOTTOM_GAP = 8

interface UsageKind {
  id: "builtInAi" | "aiSubtitles"
  label: string
  reading: UsageReading
}

/**
 * How much AI quota the account has left, at a glance, beside Simple mode. The ring shows the
 * kind of quota closest to running out; hovering lists every kind, and a click opens the same
 * bars as Options → Usage, with a way there.
 *
 * Guests get no ring: they have no quota of their own to show, and the header already offers
 * them Log in.
 */
export function UsageRing() {
  // Simple mode: with video subtitles off, their quota leaves the ring, as it leaves the usage page.
  const subtitlesOn = useFeatureOn("videoSubtitles")
  const hostedAi = useHostedAiStatus()
  const subtitles = useAiSubtitlesUsage({ enabled: subtitlesOn })
  const plan = useResolvedAccountPlan()
  const [popoverOpen, setPopoverOpen] = useState(false)
  const [tooltipOpen, setTooltipOpen] = useState(false)
  const [trigger, setTrigger] = useState<HTMLButtonElement | null>(null)
  const [panel, setPanel] = useState<HTMLDivElement | null>(null)
  useHoldPopupTallEnough(trigger, panel)

  if (!hostedAi.isSignedIn) {
    return null
  }

  const kinds: UsageKind[] = [
    {
      id: "builtInAi",
      label: i18n.t("popup.usage.builtInAi"),
      reading: readBuiltInAiUsage(hostedAi),
    },
  ]
  if (subtitlesOn) {
    kinds.push({
      id: "aiSubtitles",
      label: i18n.t("popup.usage.aiSubtitles"),
      reading: readAiSubtitlesUsage({
        data: subtitles.usageQuery.data,
        isPending: subtitles.usageQuery.isPending,
        isError: subtitles.usageQuery.isError,
        status: subtitles.status,
      }),
    })
  }
  const percent = getRingPercent(kinds.map((kind) => kind.reading))

  return (
    <Popover
      open={popoverOpen}
      onOpenChange={setPopoverOpen}
      onOpenChangeComplete={(open) => {
        // Only once the panel is gone, so the window does not shrink under it as it fades out.
        if (!open) releasePopupMinHeight("usage")
      }}
    >
      {/* The tooltip steps aside while the popover is open: both would sit under the ring. */}
      <Tooltip open={tooltipOpen && !popoverOpen} onOpenChange={setTooltipOpen}>
        <TooltipTrigger
          render={
            <PopoverTrigger
              render={
                <Button
                  ref={setTrigger}
                  variant="ghost"
                  size="icon"
                  aria-label={i18n.t("options.usage.title")}
                />
              }
            />
          }
        >
          <UsageRingGlyph percent={percent} />
        </TooltipTrigger>
        {/* Below, not above: the ring sits on the popup's top edge. */}
        <TooltipContent side="bottom">
          <dl className="grid grid-cols-[auto_auto] gap-x-4 gap-y-1 py-0.5">
            {kinds.map((kind) => (
              <div key={kind.id} className="contents">
                <dt>{formatKindLabel(kind)}</dt>
                <dd
                  className={cn(
                    "text-right tabular-nums",
                    kind.reading.state !== "remaining" && "text-background/60",
                  )}
                >
                  {formatReading(kind.reading)}
                </dd>
              </div>
            ))}
          </dl>
        </TooltipContent>
      </Tooltip>
      <PopoverContent
        ref={setPanel}
        align="end"
        sideOffset={PANEL_SIDE_OFFSET}
        className="w-72 gap-0 p-0"
      >
        <div className="flex flex-col gap-3.5 p-4">
          <BuiltInAiUsage showBuyLink={false} />
          {subtitlesOn && (
            <>
              <Separator />
              <AiSubtitlesUsage showDescription={false} showBuyLink={false} />
            </>
          )}
        </div>
        <Separator />
        <div className="flex items-center justify-between gap-2 px-3 py-2">
          <Button
            variant="ghost"
            size="sm"
            className="-ml-1"
            onClick={() => void openOptionsPage({ route: "/usage" })}
          >
            {i18n.t("popup.usage.openUsagePage")}
            <IconArrowUpRight data-icon="inline-end" />
          </Button>
          {plan === "free" && (
            <Button
              variant="accent"
              size="sm"
              onClick={() => void openInNewTab(pricingUrl("extension_upgrade"))}
            >
              {i18n.t("options.usage.footer.upgradeAction")}
            </Button>
          )}
        </div>
      </PopoverContent>
    </Popover>
  )
}

/**
 * While the panel is open, holds the popup window tall enough to show all of it, below the ring.
 * The panel can be taller than the popup (four bars on Ultra with gifts, or a short popup in
 * simple mode), and an out-of-flow panel does not grow the window by itself: Chrome would cut its
 * bottom off, or push it up over the top edge. Refitted as the panel's bars load.
 */
function useHoldPopupTallEnough(trigger: HTMLElement | null, panel: HTMLElement | null) {
  useEffect(() => {
    if (!trigger || !panel) {
      return undefined
    }
    const fit = () => {
      // In page coordinates: focus moving into the panel can scroll a popup that is already
      // too short, and the window's height is what this sets.
      const bottom =
        trigger.getBoundingClientRect().bottom +
        window.scrollY +
        PANEL_SIDE_OFFSET +
        panel.offsetHeight +
        PANEL_BOTTOM_GAP
      holdPopupMinHeight("usage", Math.ceil(bottom))
    }
    fit()
    const observer = new ResizeObserver(fit)
    observer.observe(panel)
    return () => observer.disconnect()
  }, [trigger, panel])
}

const POOL_LABEL_I18N_KEYS = {
  builtInAi: {
    creditPack: "options.apiProviders.builtInAiUsage.creditPack",
    bonus: "options.apiProviders.builtInAiUsage.oneTime",
  },
  aiSubtitles: {
    creditPack: "options.videoSubtitles.aiQuota.pools.creditPack",
    bonus: "options.videoSubtitles.aiQuota.pools.launchBonus",
  },
} as const satisfies Record<UsageKind["id"], Record<UsageReadingPool, string>>

/** The kind's name, and the pool its share was read from when that is not the plan's. */
function formatKindLabel({ id, label, reading }: UsageKind): string {
  if (reading.state !== "remaining" || !reading.pool) {
    return label
  }
  return `${label} · ${i18n.t(POOL_LABEL_I18N_KEYS[id][reading.pool])}`
}

function formatReading(reading: UsageReading): string {
  return match(reading)
    .with({ state: "pending" }, () => "…")
    .with({ state: "remaining" }, ({ percent }) =>
      i18n.t("options.apiProviders.builtInAiUsage.remaining", [Math.round(percent)]),
    )
    .with({ state: "upgrade" }, () => i18n.t("popup.usage.needsPro"))
    .with({ state: "unavailable" }, () => i18n.t("popup.usage.unavailable"))
    .exhaustive()
}

/**
 * What is LEFT, as on the usage page's bars: a full circle when the quota resets, drawn
 * clockwise from 12 o'clock and shortening back toward it as the quota is spent. Nearly gone,
 * track and arc turn red, so an empty ring still reads as a warning rather than as "loading".
 * Before any number arrives, only the track shows.
 */
function UsageRingGlyph({ percent }: { percent: number | null }) {
  const radius = (RING_SIZE - RING_STROKE) / 2
  const circumference = 2 * Math.PI * radius
  const nearLimit = percent !== null && percent <= NEAR_LIMIT_REMAINING_PERCENT

  return (
    <svg
      width={RING_SIZE}
      height={RING_SIZE}
      viewBox={`0 0 ${RING_SIZE} ${RING_SIZE}`}
      className="-rotate-90"
      aria-hidden
      data-slot="usage-ring"
      data-near-limit={nearLimit || undefined}
    >
      <circle
        cx="50%"
        cy="50%"
        r={radius}
        fill="none"
        stroke="currentColor"
        strokeWidth={RING_STROKE}
        className={nearLimit ? "text-destructive/25" : "text-foreground/15"}
      />
      {percent !== null && percent > 0 && (
        <circle
          cx="50%"
          cy="50%"
          r={radius}
          fill="none"
          stroke="currentColor"
          strokeWidth={RING_STROKE}
          strokeLinecap="round"
          strokeDasharray={`${(percent / 100) * circumference} ${circumference}`}
          className={nearLimit ? "text-destructive" : "text-foreground"}
          data-slot="usage-ring-arc"
        />
      )}
    </svg>
  )
}
