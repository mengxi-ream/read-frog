import type {
  HostedAiFeature,
  HostedAiOneTimeCreditStatus,
  HostedAiRecurringCreditStatus,
} from "@/utils/hosted-ai/types"
import { IconList } from "@tabler/icons-react"
import { useHostedAiStatus } from "@/components/llm-providers/use-hosted-ai-status"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/base-ui/tooltip"
import { creditPackUrl } from "@/utils/error-action"
import { formatHostedAiResetAtLocal, getHostedAiPools } from "@/utils/hosted-ai/status"
import { i18n } from "@/utils/i18n"
import { UsageGroupLink, useCreditPackOffer } from "../credit-pack-offer"
import {
  NEAR_LIMIT_REMAINING_PERCENT,
  NoSessionNotice,
  UsageGroup,
  UsageNotice,
  UsagePoolRow,
  UsagePoolRowSkeleton,
} from "../usage-group"

const FEATURE_LABEL_I18N_KEYS = {
  pageTranslation: "options.apiProviders.builtInAiUsage.features.pageTranslation",
  customAction: "options.apiProviders.builtInAiUsage.features.customAction",
  noteSuggestion: "options.apiProviders.builtInAiUsage.features.noteSuggestion",
  selectionTranslation: "options.apiProviders.builtInAiUsage.features.selectionTranslation",
  videoSubtitles: "options.apiProviders.builtInAiUsage.features.videoSubtitles",
  inputTranslation: "options.apiProviders.builtInAiUsage.features.inputTranslation",
  languageDetection: "options.apiProviders.builtInAiUsage.features.languageDetection",
  pdfTranslation: "options.apiProviders.builtInAiUsage.features.pdfTranslation",
  mangaTranslation: "options.apiProviders.builtInAiUsage.features.mangaTranslation",
  imageTranslation: "options.apiProviders.builtInAiUsage.features.imageTranslation",
  chat: "options.apiProviders.builtInAiUsage.features.chat",
} as const satisfies Record<HostedAiFeature, string>

const PERIOD_LABEL_I18N_KEYS = {
  daily: "options.apiProviders.builtInAiUsage.daily",
  weekly: "options.apiProviders.builtInAiUsage.weekly",
} as const satisfies Record<HostedAiRecurringCreditStatus["periodKind"], string>

/** The share of a pool left, 0–100, rounded as every surface shows it. */
export function getRemainingPercent(usedPercent: number): number {
  return Math.round(Math.max(0, Math.min(100, 100 - usedPercent)))
}

/**
 * One bar per pool, recurring or one-time. `kindLabel` names the pool and
 * `timeLabel` says when it resets or ends; the label lists the features the
 * pool pays for in a tooltip.
 */
function PoolUsage({
  usedPercent,
  features,
  kindLabel,
  timeLabel,
}: {
  usedPercent: number
  features: HostedAiFeature[]
  kindLabel: string
  timeLabel: string | null
}) {
  const remainingPercent = getRemainingPercent(usedPercent)

  return (
    <UsagePoolRow
      value={remainingPercent}
      remainingText={i18n.t("options.apiProviders.builtInAiUsage.remaining", [remainingPercent])}
      label={
        <>
          {i18n.t("options.apiProviders.builtInAiUsage.supportedFeatures", [features.length])}
          <Tooltip>
            <TooltipTrigger
              render={
                <span className="inline-flex cursor-default items-center text-muted-foreground" />
              }
            >
              <IconList className="size-3.5" />
            </TooltipTrigger>
            <TooltipContent>
              <ul className="list-inside list-disc marker:text-green-500">
                {features.map((feature) => (
                  <li key={feature}>{i18n.t(FEATURE_LABEL_I18N_KEYS[feature])}</li>
                ))}
              </ul>
            </TooltipContent>
          </Tooltip>
        </>
      }
      meta={kindLabel}
      note={timeLabel}
      nearLimit={remainingPercent <= NEAR_LIMIT_REMAINING_PERCENT}
    />
  )
}

function RecurringCreditUsage({ credit }: { credit: HostedAiRecurringCreditStatus }) {
  const formattedResetAt = credit.resetAt ? formatHostedAiResetAtLocal(credit.resetAt) : null
  return (
    <PoolUsage
      usedPercent={credit.usedPercent}
      features={credit.features}
      kindLabel={i18n.t(PERIOD_LABEL_I18N_KEYS[credit.periodKind])}
      timeLabel={
        formattedResetAt
          ? i18n.t("options.apiProviders.builtInAiUsage.resetsAt", [formattedResetAt])
          : null
      }
    />
  )
}

/**
 * A one-time pool never resets, so it shows when it expires instead. The credit packs the
 * account bought come as one pool, named apart from credit it was given.
 */
function OneTimeCreditUsage({ credit }: { credit: HostedAiOneTimeCreditStatus }) {
  const formattedExpiresAt = formatHostedAiResetAtLocal(credit.expiresAt)
  return (
    <PoolUsage
      usedPercent={credit.usedPercent}
      features={credit.features}
      kindLabel={
        credit.source === "creditPack"
          ? i18n.t("options.apiProviders.builtInAiUsage.creditPack")
          : i18n.t("options.apiProviders.builtInAiUsage.oneTime")
      }
      timeLabel={
        formattedExpiresAt
          ? i18n.t("options.apiProviders.builtInAiUsage.expiresAt", [formattedExpiresAt])
          : null
      }
    />
  )
}

/**
 * The Built-in AI pools, in the order the server draws on them: recurring
 * pools, then one-time ones. Guests are told to log in rather than shown their
 * pool — all a guest holds is an ephemeral IP-keyed trial, not worth a bar.
 * With `sessionCheckFailed` they may not be guests, so the line says the quota
 * couldn't be loaded.
 * The AI pack's link sits beside the title for an account that may buy it,
 * unless `showBuyLink` is off, as in the popup's usage panel.
 */
export function BuiltInAiUsage({
  showBuyLink = true,
  sessionCheckFailed = false,
}: {
  showBuyLink?: boolean
  sessionCheckFailed?: boolean
}) {
  const { status, isSignedIn, isPending, isError } = useHostedAiStatus()
  const pools = getHostedAiPools(status)
  const creditPackOffer = useCreditPackOffer("aiCredit", { enabled: showBuyLink })

  function renderContent() {
    if (isPending) {
      return <UsagePoolRowSkeleton />
    }
    if (!isSignedIn) {
      return <NoSessionNotice sessionCheckFailed={sessionCheckFailed} />
    }
    if (isError || pools.length === 0) {
      return <UsageNotice>{i18n.t("hostedAi.availability.serviceUnavailable")}</UsageNotice>
    }
    return pools.map((pool) =>
      pool.periodKind === "once" ? (
        <OneTimeCreditUsage
          key={`once-${pool.source ?? "grant"}-${pool.expiresAt}-${pool.features.join("-")}`}
          credit={pool}
        />
      ) : (
        <RecurringCreditUsage key={`${pool.periodKind}-${pool.features.join("-")}`} credit={pool} />
      ),
    )
  }

  return (
    <UsageGroup
      id="built-in-ai-usage"
      title={i18n.t("options.apiProviders.builtInAiUsage.title")}
      action={
        creditPackOffer?.buyable && (
          <UsageGroupLink
            label={i18n.t("action.buyAiCreditPack")}
            url={creditPackUrl("aiCredit", "extension_upgrade")}
          />
        )
      }
    >
      {renderContent()}
    </UsageGroup>
  )
}
