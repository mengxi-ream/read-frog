import type { MangaDialog as MangaDialogState } from "../controller"
import type { PricingLinkFeature } from "@/utils/error-action"
import { IconCheck } from "@tabler/icons-react"
import { useRef, useState } from "react"
import { Button } from "@/components/ui/base-ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/base-ui/dialog"
import { formatCreditPackTokens } from "@/utils/credit-packs"
import { creditPackUrl, logInUrl, pricingUrl } from "@/utils/error-action"
import { formatHostedAiResetAtLocal } from "@/utils/hosted-ai/status"
import { getUiLocale, i18n } from "@/utils/i18n"
import { CENTERED_LEFT_OF_IN_PAGE_PANEL } from "@/utils/in-page-panel"
import { sendMessage } from "@/utils/message"
import { isFocusOurs } from "@/utils/shadow-root"
import { shadowWrapper } from "../../main"
import { getMangaController } from "../controller"
import { useMangaSnapshot } from "./use-manga"

export const FREE_BENEFITS = ["benefit1", "benefit2", "benefit3"] as const

/**
 * The pages a month of the plans offered: the server sends the reader's own plan's only. The API
 * contract's `MANGA_PAGE_LIMIT_BY_PLAN` can take over from 0.62.0; before, it has older numbers.
 */
export const OFFERED_PAGES = { pro: 1200, ultra: 3500 } as const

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

/**
 * What ran out: the allowance, or, for a long strip, only more of it than is left. That one says
 * how much there is of both, or the reader would take the pages left for used.
 */
function QuotaHeader({
  short,
  title,
  description,
}: {
  short: Extract<MangaDialogState, { kind: "quota" }>["short"]
  title: string
  description: string
}) {
  return (
    <DialogHeader>
      {/* Long enough in some languages to wrap, and to run into the close button. */}
      <DialogTitle className="pr-4 leading-snug">
        {short ? i18n.t("manga.dialog.short.title") : title}
      </DialogTitle>
      <DialogDescription>
        {short && (
          <span className="block">
            {i18n.t("manga.dialog.short.description", [
              formatPages(short.left),
              formatPages(short.needed),
            ])}
          </span>
        )}
        {description}
      </DialogDescription>
    </DialogHeader>
  )
}

interface DialogActions {
  /** Opens a page of the website, and closes the dialog. */
  openWebsite: (url: string) => void
  onClose: () => void
  /** The feature that ran out, for the website to know what sent the reader there. */
  feature: PricingLinkFeature
}

type CreditDialogState = Extract<MangaDialogState, { kind: "credit" }>

/**
 * The way on for an account out of Built-in AI credit. Pro and Ultra get it in the words of
 * Built-in AI's own prompt.
 */
function creditOffer({ plan, creditPack }: CreditDialogState): string | null {
  if (plan === "free") return i18n.t("manga.dialog.free.description")
  if (plan === "ultra") {
    return creditPack
      ? i18n.t("hostedAi.builtInAiPrompt.creditPackDescription", [formatCreditPackTokens()])
      : null
  }
  return creditPack
    ? i18n.t("hostedAi.builtInAiPrompt.creditPackDescriptionPro", [formatCreditPackTokens()])
    : i18n.t("hostedAi.builtInAiPrompt.upgradeDescriptionPro")
}

function CreditDialog({
  state,
  openWebsite,
  onClose,
  feature,
}: { state: CreditDialogState } & DialogActions) {
  const { plan, creditPack, resetAt } = state
  const offer = creditOffer(state)
  const resets = resetAt && formatHostedAiResetAtLocal(resetAt)
  return (
    <>
      <DialogHeader>
        <DialogTitle>{i18n.t("hostedAi.builtInAiPrompt.upgradeTitle")}</DialogTitle>
        <DialogDescription>
          <span className="block">{i18n.t("manga.dialog.credit.description")}</span>
          {offer}
        </DialogDescription>
      </DialogHeader>
      {resets && (
        <p className="-mt-1 text-xs text-muted-foreground">
          {i18n.t("hostedAi.availability.resetsAt", [resets])}
        </p>
      )}
      <DialogFooter className="flex-col sm:flex-col sm:justify-start">
        {plan !== "ultra" && (
          <Button
            type="button"
            variant="accent"
            className="w-full"
            onClick={() => openWebsite(pricingUrl("extension_quota_exhausted", feature))}
          >
            {plan === "free"
              ? i18n.t("hostedAi.builtInAiPrompt.upgradeToPro")
              : i18n.t("action.upgradeToUltra")}
          </Button>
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
        {plan === "ultra" && !creditPack && (
          <Button type="button" variant="outline" className="w-full" onClick={onClose}>
            {i18n.t("manga.dialog.ultra.ok")}
          </Button>
        )}
      </DialogFooter>
    </>
  )
}

export function MangaDialog() {
  const { dialog } = useMangaSnapshot()
  const controller = getMangaController()
  return (
    <TranslationDialog dialog={dialog} onClose={() => controller.closeDialog()} feature="manga" />
  )
}

/**
 * The dialogs manga and picture translation open: log in, the allowance spent, and the Built-in AI credit
 * spent, which a page takes some of too. Laid out as video subtitles' upgrade prompt: Free is
 * offered Pro, Pro Ultra, and each plan told when its pages come back. The page counts of the
 * reader's own plan come from the server, those of the plan offered from `OFFERED_PAGES`.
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
  // Keep drawing the last dialog while it fades out.
  const [last, setLast] = useState<MangaDialogState | null>(dialog)
  if (dialog !== null && dialog !== last) setLast(dialog)
  const shown = dialog ?? last
  const resetsOn = shown?.kind === "quota" ? formatResetDate(shown.resetAt) : ""
  const popupRef = useRef<HTMLDivElement>(null)
  const openWebsite = (url: string) => {
    onClose()
    void sendMessage("openPage", { url, active: true })
  }

  return (
    <Dialog
      open={dialog !== null}
      onOpenChange={(open) => {
        if (!open) onClose()
      }}
    >
      <DialogContent
        container={container}
        // Above a site's lightbox, whatever that has for a z-index.
        className="pointer-events-auto z-2147483647"
        overlayClassName="pointer-events-auto z-2147483647"
        // Clear of the side panel in the page while it is open.
        style={{ left: CENTERED_LEFT_OF_IN_PAGE_PANEL }}
        forceRenderOverlay
        ref={popupRef}
        // It opens by itself as the reader turns the pages, often with Space or Enter: with a
        // button focused, that key would open the pricing page.
        initialFocus={popupRef}
        finalFocus={() => isFocusOurs(container)}
      >
        {shown?.kind === "login" && (
          <>
            <DialogHeader>
              <DialogTitle>{i18n.t("manga.dialog.login.title")}</DialogTitle>
              <DialogDescription>{i18n.t("manga.dialog.login.description")}</DialogDescription>
            </DialogHeader>
            <DialogFooter>
              <Button type="button" variant="accent" onClick={() => openWebsite(logInUrl())}>
                {i18n.t("account.login")}
              </Button>
            </DialogFooter>
          </>
        )}
        {shown?.kind === "credit" && (
          <CreditDialog
            state={shown}
            openWebsite={openWebsite}
            onClose={onClose}
            feature={feature}
          />
        )}
        {shown?.kind === "quota" && shown.plan === "free" && (
          <>
            <QuotaHeader
              short={shown.short}
              title={i18n.t("manga.dialog.free.title")}
              description={i18n.t("manga.dialog.free.description")}
            />
            {resetsOn && (
              <p className="-mt-1 text-xs text-muted-foreground">
                {i18n.t("manga.usage.resetsOn", [resetsOn])}
              </p>
            )}
            <ul className="flex flex-col gap-2">
              {FREE_BENEFITS.map((benefit) => (
                <li key={benefit} className="flex items-start gap-2 text-sm text-foreground">
                  <IconCheck
                    aria-hidden
                    className="mt-0.5 size-4 shrink-0 text-accent dark:text-[var(--rf-cornflower-300)]"
                  />
                  <span>
                    {benefit === "benefit1"
                      ? i18n.t("manga.dialog.free.benefit1", [
                          formatPages(OFFERED_PAGES.pro),
                          formatPages(shown.limitPages),
                        ])
                      : i18n.t(`manga.dialog.free.${benefit}`)}
                  </span>
                </li>
              ))}
            </ul>
            <p className="-mt-1 text-xs text-muted-foreground">
              {i18n.t("manga.dialog.free.note")}
            </p>
            <DialogFooter className="flex-col sm:flex-col sm:justify-start">
              <Button
                type="button"
                variant="accent"
                className="w-full"
                onClick={() => openWebsite(pricingUrl("extension_quota_exhausted", feature))}
              >
                {i18n.t("hostedAi.builtInAiPrompt.upgradeToPro")}
              </Button>
            </DialogFooter>
          </>
        )}
        {shown?.kind === "quota" && shown.plan === "pro" && (
          <>
            <QuotaHeader
              short={shown.short}
              title={i18n.t("manga.dialog.paid.title")}
              description={i18n.t("manga.dialog.pro.description", [
                formatPages(shown.limitPages),
                resetsOn,
                formatPages(OFFERED_PAGES.ultra),
              ])}
            />
            <DialogFooter className="flex-col sm:flex-col sm:justify-start">
              <Button
                type="button"
                variant="accent"
                className="w-full"
                onClick={() => openWebsite(pricingUrl("extension_quota_exhausted", feature))}
              >
                {i18n.t("action.upgradeToUltra")}
              </Button>
            </DialogFooter>
          </>
        )}
        {shown?.kind === "quota" && shown.plan === "ultra" && (
          <>
            <QuotaHeader
              short={shown.short}
              title={i18n.t("manga.dialog.paid.title")}
              description={i18n.t("manga.dialog.ultra.description", [
                formatPages(shown.limitPages),
                resetsOn,
              ])}
            />
            <DialogFooter>
              <Button type="button" variant="outline" onClick={onClose}>
                {i18n.t("manga.dialog.ultra.ok")}
              </Button>
            </DialogFooter>
          </>
        )}
      </DialogContent>
    </Dialog>
  )
}
