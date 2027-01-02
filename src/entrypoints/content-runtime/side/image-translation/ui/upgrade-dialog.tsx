import type { Offer } from "../../offer/offer-dialog"
import type { PictureDialog } from "../controller"
import { MANGA_PAGE_LIMIT_BY_PLAN } from "@read-frog/api-contract"
import { Button } from "@/components/ui/base-ui/button"
import { logInUrl, pricingUrl } from "@/utils/error-action"
import { i18n } from "@/utils/i18n"
import { sendMessage } from "@/utils/message"
import { formatPages } from "../../manga/ui/manga-dialog"
import { OfferDialog } from "../../offer/offer-dialog"
import { useSurface } from "./use-surface"

type UpgradeState = Extract<PictureDialog, { kind: "upgrade" }>

/** For a kind the account's plan doesn't have: Pro for the standard one, Ultra for the other. */
export function UpgradeDialog({
  dialog,
  onClose,
  onUseStandard,
}: {
  dialog: UpgradeState | null
  onClose: () => void
  onUseStandard: () => void
}) {
  const surface = useSurface()
  const openWebsite = (url: string) => {
    onClose()
    void sendMessage("openPage", { url, active: true })
  }

  const createOffer = ({ translation, plan }: UpgradeState): Offer => {
    const isStandard = translation === "standard"
    return {
      sample: translation,
      title: isStandard
        ? i18n.t("imageTranslation.upgrade.standard.title")
        : i18n.t("imageTranslation.upgrade.advanced.title"),
      description: isStandard
        ? i18n.t("imageTranslation.upgrade.standard.description", [
            formatPages(MANGA_PAGE_LIMIT_BY_PLAN.pro),
          ])
        : i18n.t("imageTranslation.upgrade.advanced.description"),
      buttons: (
        <>
          <Button
            type="button"
            variant="accent"
            className="w-full"
            onClick={() => openWebsite(pricingUrl("extension_upgrade", "image_translation"))}
          >
            {isStandard
              ? i18n.t("hostedAi.builtInAiPrompt.upgradeToPro")
              : i18n.t("action.upgradeToUltra")}
          </Button>
          {plan === "pro" && (
            <Button type="button" variant="outline" className="w-full" onClick={onUseStandard}>
              {i18n.t("imageTranslation.useStandard")}
            </Button>
          )}
        </>
      ),
      note: plan === null && (
        <>
          {i18n.t("imageTranslation.upgrade.alreadySubscribed")}{" "}
          <button
            type="button"
            className="cursor-pointer text-foreground underline underline-offset-2"
            onClick={() => openWebsite(logInUrl())}
          >
            {i18n.t("account.login")}
          </button>
        </>
      ),
    }
  }

  return <OfferDialog offer={dialog && createOffer(dialog)} onClose={onClose} container={surface} />
}
