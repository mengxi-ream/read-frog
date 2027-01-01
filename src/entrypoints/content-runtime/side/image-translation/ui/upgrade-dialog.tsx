import type { PictureDialog } from "../controller"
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
import { logInUrl, pricingUrl } from "@/utils/error-action"
import { i18n } from "@/utils/i18n"
import { CENTERED_LEFT_OF_IN_PAGE_PANEL } from "@/utils/in-page-panel"
import { sendMessage } from "@/utils/message"
import { isFocusOurs } from "@/utils/shadow-root"
import { FREE_BENEFITS, formatPages, OFFERED_PAGES } from "../../manga/ui/manga-dialog"
import { useSurface } from "./use-surface"

type UpgradeState = Extract<PictureDialog, { kind: "upgrade" }>

function Benefits() {
  return (
    <ul className="flex flex-col gap-2">
      {FREE_BENEFITS.map((benefit) => (
        <li key={benefit} className="flex items-start gap-2 text-sm text-foreground">
          <IconCheck
            aria-hidden
            className="mt-0.5 size-4 shrink-0 text-accent dark:text-[var(--rf-cornflower-300)]"
          />
          <span>
            {benefit === "benefit1"
              ? i18n.t("imageTranslation.upgrade.pages", [formatPages(OFFERED_PAGES.pro)])
              : i18n.t(`manga.dialog.free.${benefit}`)}
          </span>
        </li>
      ))}
    </ul>
  )
}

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
  // Keep drawing the last dialog while it fades out.
  const [last, setLast] = useState(dialog)
  if (dialog !== null && dialog !== last) setLast(dialog)
  const shown = dialog ?? last
  const popupRef = useRef<HTMLDivElement>(null)
  const surface = useSurface()
  const openWebsite = (url: string) => {
    onClose()
    void sendMessage("openPage", { url, active: true })
  }
  const isStandard = shown?.translation === "standard"
  const hasStandard = shown?.plan === "pro"

  return (
    <Dialog
      open={dialog !== null}
      onOpenChange={(open) => {
        if (!open) onClose()
      }}
    >
      <DialogContent
        container={surface}
        // Above a site's lightbox, whatever that has for a z-index.
        className="pointer-events-auto z-2147483647"
        overlayClassName="pointer-events-auto z-2147483647"
        // Clear of the side panel in the page while it is open.
        style={{ left: CENTERED_LEFT_OF_IN_PAGE_PANEL }}
        forceRenderOverlay
        ref={popupRef}
        initialFocus={popupRef}
        finalFocus={() => isFocusOurs(surface)}
      >
        <DialogHeader>
          <DialogTitle className="pr-4 leading-snug">
            {isStandard
              ? i18n.t("imageTranslation.upgrade.standard.title")
              : i18n.t("imageTranslation.upgrade.advanced.title")}
          </DialogTitle>
          <DialogDescription>
            {isStandard
              ? i18n.t("imageTranslation.upgrade.standard.description")
              : hasStandard
                ? i18n.t("imageTranslation.upgrade.advanced.descriptionForPro")
                : i18n.t("imageTranslation.upgrade.advanced.description")}
          </DialogDescription>
        </DialogHeader>
        {isStandard && <Benefits />}
        <DialogFooter className="flex-col sm:flex-col sm:justify-start">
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
          {hasStandard && (
            <Button type="button" variant="outline" className="w-full" onClick={onUseStandard}>
              {i18n.t("imageTranslation.useStandard")}
            </Button>
          )}
          {shown?.plan === null && (
            <p className="text-center text-xs text-muted-foreground">
              {i18n.t("imageTranslation.upgrade.alreadySubscribed")}{" "}
              <button
                type="button"
                className="cursor-pointer text-foreground underline underline-offset-2"
                onClick={() => openWebsite(logInUrl())}
              >
                {i18n.t("account.login")}
              </button>
            </p>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
