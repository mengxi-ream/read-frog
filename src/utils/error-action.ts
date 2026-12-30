import type {
  BillingCheckoutPlan,
  BillingCurrency,
  BillingInterval,
  CreditPackId,
} from "@read-frog/api-contract"
import type { AnalyticsFeature } from "@/types/analytics"
import type { SupportedUiLocale } from "@/utils/i18n/locales"
import { env } from "@/env"
import { getUiLocale, i18n } from "@/utils/i18n"

/**
 * A call to action carried alongside an error — "Upgrade", "Log in".
 * Described as data rather than a callback so the layer that raises the error
 * stays free of UI concerns, the action survives the trip across a message
 * port, and tests can assert on it without comparing functions. Whatever shows
 * the error (a toast, an inline alert) turns it into a button.
 */
export interface ErrorAction {
  /** Already localized. */
  label: string
  /** Absolute URL, opened through the background worker on click. */
  url: string
}

/**
 * The single place that knows where a denial sends the user and what its
 * button says. Every wall — subtitles pre-flights, server error codes, Built-in
 * AI quota — builds its call to action from here, so moving a landing page is
 * one edit rather than a grep across features.
 */

function websiteUrl(path: string): string {
  return new URL(path, env.WXT_WEBSITE_URL).toString()
}

/** Stable website entry IDs. Timestamping happens on arrival, never when an error is created. */
export type ExtensionPricingEntry =
  | "extension_upgrade"
  | "extension_quota_exhausted"
  | "extension_video_quota"
  | "extension_plan_badge"
  | "extension_notebase_limit"

/**
 * What a pricing link names as the feature that sent someone: the analytics features, and
 * manga translation, which has no usage events of its own while it is in beta.
 */
export type PricingLinkFeature = AnalyticsFeature | "manga"

/**
 * `feature` names the feature that hit the wall, by its analytics name, so the website
 * can tell which features send people to pricing. A wall that no single feature raised,
 * such as the plan badge, leaves it off. A website that predates the parameter ignores it.
 *
 * `campaign` tags the link, as an experiment's arm does; the website keeps it through to
 * the purchase (`purchase_campaign`). It takes letters, digits and `_ . -` only.
 */
export function pricingUrl(
  entry: ExtensionPricingEntry = "extension_upgrade",
  feature?: PricingLinkFeature,
  campaign?: string,
): string {
  const url = new URL(websiteUrl("/pricing"))
  url.searchParams.set("entry", entry)
  setAttribution(url, feature, campaign)
  return url.toString()
}

export interface CheckoutUrlOptions {
  plan: BillingCheckoutPlan
  interval: BillingInterval
  currency: BillingCurrency
  entry: ExtensionPricingEntry
  feature?: AnalyticsFeature
  campaign?: string
}

/**
 * Straight to Stripe, skipping pricing: the website's checkout page opens a checkout
 * session for the plan at once, after a log-in if needed. It sends anyone whose link
 * lacks `currency` or `interval` to pricing instead, so both are required here.
 * `entry`, `feature` and `campaign` attribute the purchase as on `pricingUrl`.
 */
export function checkoutUrl({
  plan,
  interval,
  currency,
  entry,
  feature,
  campaign,
}: CheckoutUrlOptions): string {
  const url = new URL(websiteUrl("/billing/checkout"))
  url.searchParams.set("plan", plan)
  url.searchParams.set("interval", interval)
  url.searchParams.set("currency", currency)
  url.searchParams.set("entry", entry)
  setAttribution(url, feature, campaign)
  return url.toString()
}

const CREDIT_PACK_PATH = "/billing/credit-packs"

/**
 * The website's page for buying a credit pack, with `pack` chosen. It also tells an
 * account that may not buy it now, such as one on a trial, why not and what to do.
 * `entry` and `feature` attribute the purchase as on `pricingUrl`.
 */
export function creditPackUrl(
  pack: CreditPackId,
  entry: ExtensionPricingEntry,
  feature?: PricingLinkFeature,
): string {
  const url = new URL(websiteUrl(CREDIT_PACK_PATH))
  url.searchParams.set("pack", pack)
  url.searchParams.set("entry", entry)
  setAttribution(url, feature)
  return url.toString()
}

function setAttribution(url: URL, feature?: PricingLinkFeature, campaign?: string): void {
  if (feature) {
    url.searchParams.set("feature", feature)
  }
  if (campaign) {
    url.searchParams.set("campaign", campaign)
  }
}

/**
 * The currency to check out in, picked from the extension's language the way the
 * website's pricing page picks it from its own: yuan for Simplified Chinese, US dollars
 * for every other language. The pricing page also charges Canada in Canadian dollars, but
 * the extension can't tell the country, so a Canadian checks out in US dollars here.
 */
export function getCheckoutCurrency(locale: SupportedUiLocale = getUiLocale()): BillingCurrency {
  return locale === "zh-CN" ? "cny" : "usd"
}

/** Billing lives in the app's settings dialog, not on the marketing page. */
export function billingUrl(): string {
  return websiteUrl("/home?settings=billing")
}

export function logInUrl(): string {
  return websiteUrl("/log-in")
}

export function upgradeAction(
  entry: ExtensionPricingEntry = "extension_upgrade",
  feature?: AnalyticsFeature,
): ErrorAction {
  return { label: i18n.t("action.upgrade"), url: pricingUrl(entry, feature) }
}

const CREDIT_PACK_ACTION_I18N_KEYS = {
  aiCredit: "action.buyAiCreditPack",
  subtitleMinutes: "action.buySubtitleMinutePack",
} as const satisfies Record<CreditPackId, string>

export function creditPackAction(
  pack: CreditPackId,
  entry: ExtensionPricingEntry,
  feature?: AnalyticsFeature,
): ErrorAction {
  return {
    label: i18n.t(CREDIT_PACK_ACTION_I18N_KEYS[pack]),
    url: creditPackUrl(pack, entry, feature),
  }
}

/**
 * Whether an action someone else built, such as one an error carried across a message
 * port, leads to the credit pack page rather than to pricing.
 */
export function isCreditPackAction(action: unknown): boolean {
  if (typeof action !== "object" || action === null || !("url" in action)) {
    return false
  }
  if (typeof action.url !== "string") {
    return false
  }
  try {
    return new URL(action.url).pathname === CREDIT_PACK_PATH
  } catch {
    return false
  }
}

/**
 * Dunning, not cancellation: they already pay and the card just failed, so
 * sending them to pricing would invite an existing subscriber to subscribe
 * again — and a button reading "Upgrade" would say the wrong thing to someone
 * who already did.
 */
export function billingAction(): ErrorAction {
  return { label: i18n.t("action.updatePayment"), url: billingUrl() }
}

export function logInAction(): ErrorAction {
  return { label: i18n.t("account.login"), url: logInUrl() }
}
