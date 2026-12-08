import type { BuiltInAiUpgradePlanRead } from "./upgrade-plan"
import type { AnalyticsFeature, BuiltInAiPromptVariant } from "@/types/analytics"
import { BUILT_IN_AI_PROMPT_VARIANTS } from "@/types/analytics"
import { authClient } from "@/utils/auth/auth-client"
import { checkoutUrl, getCheckoutCurrency, pricingUrl } from "@/utils/error-action"
import { Sha256Hex } from "@/utils/hash"
import { createLogger } from "@/utils/logging/logger"

const log = createLogger("hosted-ai/quota-wall-experiment")

/**
 * Experiment A on the quota wall, the upgrade prompt a Free account gets when its
 * Built-in AI pool is spent. Accounts split three ways by ID: `control` keeps the prompt
 * as it was, `upgrade_first` leads with what Pro gives the feature that ran dry, and
 * `checkout` is that prompt with its button going straight to Stripe. Pro, an account
 * whose plan couldn't be read, and guests stay out and get the prompt as it was.
 *
 * The name salts the hash, so a later experiment splits accounts afresh.
 */
const QUOTA_WALL_EXPERIMENT = "quota-wall-a"

/** `"split"` runs the experiment; a variant ends it with that variant for everyone. */
export type QuotaWallRollout = "split" | BuiltInAiPromptVariant

/**
 * The experiment's one switch. While it is `"split"`, each account gets the arm its ID
 * hashes to, and its upgrade link and prompt events name that arm. To end the experiment,
 * set the variant everyone should get: every account the experiment takes then gets that
 * prompt and link, with no campaign and no `variant`.
 */
const QUOTA_WALL_ROLLOUT: QuotaWallRollout = "split"

/** The arm as the upgrade link's `campaign`, which the website records with the purchase. */
const QUOTA_WALL_CAMPAIGNS = {
  control: "qwa-control",
  upgrade_first: "qwa-upgrade-first",
  checkout: "qwa-checkout",
} as const satisfies Record<BuiltInAiPromptVariant, string>

export interface QuotaWallArm {
  variant: BuiltInAiPromptVariant
  /**
   * Whether the hash put the account in `variant` while the experiment runs, so its link
   * carries the arm's campaign and its prompt events the `variant`. False once the
   * experiment has ended and `variant` is everyone's.
   */
  inExperiment: boolean
}

/**
 * An account's arm. It depends on the account ID alone, so it is the same on every
 * device and every day. Each variant takes a third of accounts; the order of
 * `BUILT_IN_AI_PROMPT_VARIANTS` assigns them, so reordering it moves accounts between arms.
 */
export function assignQuotaWallVariant(accountId: string): BuiltInAiPromptVariant {
  const bucket = Number.parseInt(Sha256Hex(QUOTA_WALL_EXPERIMENT, accountId).slice(0, 8), 16)
  return BUILT_IN_AI_PROMPT_VARIANTS[bucket % BUILT_IN_AI_PROMPT_VARIANTS.length]!
}

/**
 * The arm of an account whose pool is spent, from its plan read, or undefined when the
 * experiment doesn't take it and the prompt stays as it was: it is on Pro, whose prompt
 * offers Ultra; its plan couldn't be read, so it might be on Pro; or there is no account
 * ID to split it by.
 */
export async function getQuotaWallArm(
  { plan, known }: BuiltInAiUpgradePlanRead,
  rollout: QuotaWallRollout = QUOTA_WALL_ROLLOUT,
): Promise<QuotaWallArm | undefined> {
  if (plan !== "free" || !known) {
    return undefined
  }
  if (rollout !== "split") {
    return { variant: rollout, inExperiment: false }
  }
  const accountId = await readAccountId()
  return accountId === null
    ? undefined
    : { variant: assignQuotaWallVariant(accountId), inExperiment: true }
}

async function readAccountId(): Promise<string | null> {
  try {
    const { data } = await authClient.getSession()
    return data?.user?.id ?? null
  } catch (error) {
    log.warn("Could not read the account for the quota-wall experiment", { error })
    return null
  }
}

/** Whether the arm's prompt leads with what Pro gives, rather than being the one from before. */
export function isUpgradeFirstPrompt(arm: QuotaWallArm | undefined): boolean {
  return arm !== undefined && arm.variant !== "control"
}

/**
 * Where the quota wall's upgrade button goes: pricing, or for `checkout` straight to
 * Stripe on Pro's monthly price. With no arm it is pricing, as before the experiment.
 */
export function getQuotaWallUpgradeUrl(
  feature: AnalyticsFeature,
  arm: QuotaWallArm | undefined,
): string {
  const campaign = arm?.inExperiment ? QUOTA_WALL_CAMPAIGNS[arm.variant] : undefined
  if (arm?.variant === "checkout") {
    return checkoutUrl({
      plan: "pro",
      interval: "month",
      currency: getCheckoutCurrency(),
      entry: "extension_quota_exhausted",
      feature,
      campaign,
    })
  }
  return pricingUrl("extension_quota_exhausted", feature, campaign)
}

/** The prompt events' `variant`: only an account in the experiment has one. */
export function getQuotaWallAnalytics(arm: QuotaWallArm | undefined): {
  variant?: BuiltInAiPromptVariant
} {
  return arm?.inExperiment ? { variant: arm.variant } : {}
}
