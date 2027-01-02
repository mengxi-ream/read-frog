import type { Offer } from "../../offer/offer-dialog"
import type { MangaDialog as MangaDialogState } from "../controller"
import type { PricingLinkFeature } from "@/utils/error-action"
import { MANGA_PAGE_LIMIT_BY_PLAN } from "@read-frog/api-contract"
import { Button } from "@/components/ui/base-ui/button"
import { formatCreditPackTokens } from "@/utils/credit-packs"
import { creditPackUrl, logInUrl, pricingUrl } from "@/utils/error-action"
import { formatHostedAiResetAtLocal } from "@/utils/hosted-ai/status"
import { getUiLocale, i18n } from "@/utils/i18n"
import { sendMessage } from "@/utils/message"
import { shadowWrapper } from "../../main"
import { OfferDialog } from "../../offer/offer-dialog"
import { getMangaController } from "../controller"
import { useMangaSnapshot } from "./use-manga"

/** "January 1", in the interface's language: the day the allowance comes back. */
function formatResetDate(resetAt: string | null): string {
  if (!resetAt) return ""
  const date = new Date(resetAt)
  if (Number.isNaN(date.getTime())) return ""
  const locale = getUiLocale()
  return new Intl.DateTimeFormat(
    locale,
    // Chrome has no Azerbaijani month names and would write "M12 31".
    locale === "az" ? { dateStyle: "short" } : { month: "long", day: "numeric" },
  ).format(date)
}

export function formatPages(pages: number): string {
  const locale = getUiLocale()
  // Chrome has no Azerbaijani number format and would write "1,200", which reads as 1.2 there.
  // Russian's is "1 200", as the Azerbaijani text writes its numbers.
  return new Intl.NumberFormat(locale === "az" ? "ru" : locale).format(pages)
}

interface DialogActions {
  /** Opens a page of the website, and closes the dialog. */
  openWebsite: (url: string) => void
  onClose: () => void
  /** The feature that ran out, for the website to know what sent the reader there. */
  feature: PricingLinkFeature
}

type QuotaDialogState = Extract<MangaDialogState, { kind: "quota" }>
type CreditDialogState = Extract<MangaDialogState, { kind: "credit" }>

function UpgradeButton({
  plan,
  openWebsite,
  feature,
}: { plan: "pro" | "ultra" } & Pick<DialogActions, "openWebsite" | "feature">) {
  return (
    <Button
      type="button"
      variant="accent"
      className="w-full"
      onClick={() => openWebsite(pricingUrl("extension_quota_exhausted", feature))}
    >
      {plan === "pro"
        ? i18n.t("hostedAi.builtInAiPrompt.upgradeToPro")
        : i18n.t("action.upgradeToUltra")}
    </Button>
  )
}

function DismissButton({ onClose }: Pick<DialogActions, "onClose">) {
  return (
    <Button type="button" variant="outline" className="w-full" onClick={onClose}>
      {i18n.t("manga.dialog.ultra.ok")}
    </Button>
  )
}

const PLAN_ABOVE = { free: "pro", pro: "ultra", ultra: null } as const

/**
 * The month's pages spent: Free is offered Pro, Pro Ultra, and each plan told when its pages come
 * back. The pages of the reader's own plan come from the server.
 */
function quotaOffer(
  { plan, limitPages, resetAt, short }: QuotaDialogState,
  { openWebsite, onClose, feature }: DialogActions,
): Offer {
  const limit = formatPages(limitPages)
  const resetsOn = formatResetDate(resetAt)
  const offered = PLAN_ABOVE[plan]
  const wayOn =
    offered === null
      ? i18n.t("manga.dialog.ultra.description")
      : i18n.t("manga.dialog.offer", [
          offered === "pro" ? "Pro" : "Ultra",
          formatPages(MANGA_PAGE_LIMIT_BY_PLAN[offered]),
        ])
  const allSpent =
    plan === "free" ? i18n.t("manga.dialog.free.title") : i18n.t("manga.dialog.paid.title", [limit])
  return {
    sample: offered === null ? undefined : feature === "manga" ? "manga" : "standard",
    // A long strip can need more pages than are left: the dialog says how many of both, or the
    // reader would take the pages left for used.
    title: short ? i18n.t("manga.dialog.short.title") : allSpent,
    description: (
      <>
        {short && (
          <span className="block">
            {i18n.t("manga.dialog.short.description", [
              formatPages(short.left),
              formatPages(short.needed),
            ])}
          </span>
        )}
        {wayOn}
      </>
    ),
    buttons:
      offered === null ? (
        <DismissButton onClose={onClose} />
      ) : (
        <UpgradeButton plan={offered} openWebsite={openWebsite} feature={feature} />
      ),
    note:
      resetsOn &&
      (plan === "free"
        ? i18n.t("manga.dialog.free.resetsOn", [limit, resetsOn])
        : i18n.t("manga.dialog.paid.resetsOn", [resetsOn])),
  }
}

/**
 * The way on for an account out of Built-in AI credit. Pro and Ultra get it in the words of
 * Built-in AI's own prompt.
 */
function creditWayOn({ plan, creditPack }: CreditDialogState): string | null {
  if (plan === "free") return i18n.t("manga.dialog.credit.upgrade")
  if (plan === "ultra") {
    return creditPack
      ? i18n.t("hostedAi.builtInAiPrompt.creditPackDescription", [formatCreditPackTokens()])
      : null
  }
  return creditPack
    ? i18n.t("hostedAi.builtInAiPrompt.creditPackDescriptionPro", [formatCreditPackTokens()])
    : i18n.t("hostedAi.builtInAiPrompt.upgradeDescriptionPro")
}

function creditOffer(
  state: CreditDialogState,
  { openWebsite, onClose, feature }: DialogActions,
): Offer {
  const { plan, creditPack, resetAt } = state
  const resets = resetAt && formatHostedAiResetAtLocal(resetAt)
  return {
    title: i18n.t("hostedAi.builtInAiPrompt.upgradeTitle"),
    description: (
      <>
        <span className="block">{i18n.t("manga.dialog.credit.description")}</span>
        {creditWayOn(state)}
      </>
    ),
    buttons: (
      <>
        {plan !== "ultra" && (
          <UpgradeButton
            plan={plan === "free" ? "pro" : "ultra"}
            openWebsite={openWebsite}
            feature={feature}
          />
        )}
        {creditPack && (
          <Button
            type="button"
            variant={plan === "ultra" ? "accent" : "outline"}
            className="w-full"
            onClick={() =>
              openWebsite(creditPackUrl("aiCredit", "extension_quota_exhausted", feature))
            }
          >
            {i18n.t("action.buyAiCreditPack")}
          </Button>
        )}
        {plan === "ultra" && !creditPack && <DismissButton onClose={onClose} />}
      </>
    ),
    note: resets && i18n.t("hostedAi.availability.resetsAt", [resets]),
  }
}

function logInOffer({ openWebsite }: DialogActions): Offer {
  return {
    sample: "manga",
    title: i18n.t("manga.dialog.login.title"),
    description: i18n.t("manga.dialog.login.description", [
      formatPages(MANGA_PAGE_LIMIT_BY_PLAN.free),
    ]),
    buttons: (
      <Button
        type="button"
        variant="accent"
        className="w-full"
        onClick={() => openWebsite(logInUrl())}
      >
        {i18n.t("account.login")}
      </Button>
    ),
  }
}

export function MangaDialog() {
  const { dialog } = useMangaSnapshot()
  const controller = getMangaController()
  return (
    <TranslationDialog dialog={dialog} onClose={() => controller.closeDialog()} feature="manga" />
  )
}

/**
 * The dialogs manga and picture translation open: log in, the allowance spent, and the Built-in AI
 * credit spent, which a page takes some of too.
 */
export function TranslationDialog({
  dialog,
  onClose,
  feature,
  container = shadowWrapper ?? document.body,
}: {
  dialog: MangaDialogState | null
  container?: HTMLElement
} & Omit<DialogActions, "openWebsite">) {
  const actions: DialogActions = {
    openWebsite: (url) => {
      onClose()
      void sendMessage("openPage", { url, active: true })
    },
    onClose,
    feature,
  }
  const offer =
    dialog === null
      ? null
      : dialog.kind === "login"
        ? logInOffer(actions)
        : dialog.kind === "credit"
          ? creditOffer(dialog, actions)
          : quotaOffer(dialog, actions)
  return <OfferDialog offer={offer} onClose={onClose} container={container} />
}
