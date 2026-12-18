import type { RefObject } from "react"
import type { BuiltInAiPromptAction } from "@/types/analytics"
import type {
  BuiltInAiPromptFeature,
  BuiltInAiPromptPlan,
} from "@/utils/content-runtime/built-in-ai-prompt"
import { IconCheck } from "@tabler/icons-react"
import { useAtomValue, useSetAtom } from "jotai"
import { use, useRef, useState } from "react"
import { Button } from "@/components/ui/base-ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/base-ui/dialog"
import { toastManager } from "@/components/ui/base-ui/toast"
import { trackBuiltInAiPromptAction } from "@/utils/analytics"
import { configFieldsAtomMap, writeConfigAtom } from "@/utils/atoms/config"
import { getProviderConfigById } from "@/utils/config/helpers"
import {
  buildFeatureProviderPatch,
  getFeatureLabelI18nKey,
} from "@/utils/constants/feature-providers"
import { SELECTION_CONTENT_OVERLAY_LAYERS } from "@/utils/constants/selection-overlay-layers"
import {
  closeBuiltInAiPrompt,
  toAnalyticsPromptKind,
  useBuiltInAiPrompt,
} from "@/utils/content-runtime/built-in-ai-prompt"
import { formatCreditPackTokens } from "@/utils/credit-packs"
import { creditPackUrl, logInUrl } from "@/utils/error-action"
import {
  getQuotaWallAnalytics,
  getQuotaWallUpgradeUrl,
  isUpgradeFirstPrompt,
} from "@/utils/hosted-ai/quota-wall-experiment"
import { i18n } from "@/utils/i18n"
import { CENTERED_LEFT_OF_IN_PAGE_PANEL } from "@/utils/in-page-panel"
import { createLogger } from "@/utils/logging/logger"
import { sendMessage } from "@/utils/message"
import { ShadowWrapperContext } from "@/utils/react-shadow-host/create-shadow-host"

const log = createLogger("content-runtime/built-in-ai-prompt-dialog")

const UPGRADE_FIRST_BENEFITS = ["benefit1", "benefit2", "benefit3"] as const

type UpgradeFirstText = "description" | (typeof UPGRADE_FIRST_BENEFITS)[number]

type UpgradeFirstI18nKey =
  `hostedAi.builtInAiPrompt.upgradeFirst.${BuiltInAiPromptFeature}.${UpgradeFirstText}`

/** A line of the upgrade-first prompt's copy, which differs by the feature that ran dry. */
function upgradeFirstText(feature: BuiltInAiPromptFeature, text: UpgradeFirstText): string {
  const key: UpgradeFirstI18nKey = `hostedAi.builtInAiPrompt.upgradeFirst.${feature}.${text}`
  return i18n.t(key)
}

/**
 * The quota-wall experiment's prompt for a Free account (arms `upgrade_first` and
 * `checkout`): what Pro gives the feature that ran dry, counted in that feature's own
 * units, with upgrading as the one main button and machine translation under it.
 */
function UpgradeFirstPrompt({
  feature,
  disabled,
  onUpgrade,
  onUseMachineTranslation,
  machineTranslationRef,
}: {
  feature: BuiltInAiPromptFeature
  disabled: boolean
  onUpgrade: () => void
  onUseMachineTranslation: () => void
  machineTranslationRef: RefObject<HTMLButtonElement | null>
}) {
  return (
    <>
      <DialogHeader>
        <DialogTitle>{i18n.t("hostedAi.builtInAiPrompt.upgradeTitle")}</DialogTitle>
        <DialogDescription>{upgradeFirstText(feature, "description")}</DialogDescription>
      </DialogHeader>
      <ul className="flex flex-col gap-2">
        {UPGRADE_FIRST_BENEFITS.map((benefit) => (
          <li key={benefit} className="flex items-start gap-2 text-sm text-foreground">
            {/* Accent is too dim as a glyph colour on the dark page; the 300 step reads,
                as on the usage card's footer icon. */}
            <IconCheck
              aria-hidden
              className="mt-0.5 size-4 shrink-0 text-accent dark:text-[var(--rf-cornflower-300)]"
            />
            <span>{upgradeFirstText(feature, benefit)}</span>
          </li>
        ))}
      </ul>
      <p className="-mt-1 text-xs text-muted-foreground">
        {i18n.t("hostedAi.builtInAiPrompt.sharedQuotaNote")}
      </p>
      <DialogFooter className="flex-col sm:flex-col sm:justify-start">
        <Button
          type="button"
          variant="accent"
          className="w-full"
          disabled={disabled}
          onClick={onUpgrade}
        >
          {i18n.t("hostedAi.builtInAiPrompt.upgradeToPro")}
        </Button>
        <Button
          ref={machineTranslationRef}
          type="button"
          variant="ghost"
          className="w-full text-muted-foreground"
          disabled={disabled}
          onClick={onUseMachineTranslation}
        >
          {i18n.t("hostedAi.builtInAiPrompt.useMachineTranslation")}
        </Button>
      </DialogFooter>
    </>
  )
}

/**
 * The prompt of a paid account that may buy an AI credit pack: Pro is offered Ultra first,
 * since it pays for every week to come, and the pack second, for a few days' shortfall;
 * Ultra, with no plan above it, the pack alone.
 */
function CreditPackPrompt({
  plan,
  disabled,
  onUpgrade,
  onBuyCreditPack,
  onUseMachineTranslation,
  machineTranslationRef,
}: {
  plan: BuiltInAiPromptPlan
  disabled: boolean
  onUpgrade: () => void
  onBuyCreditPack: () => void
  onUseMachineTranslation: () => void
  machineTranslationRef: RefObject<HTMLButtonElement | null>
}) {
  const offersUpgrade = plan !== "ultra"
  return (
    <>
      <DialogHeader>
        <DialogTitle>{i18n.t("hostedAi.builtInAiPrompt.upgradeTitle")}</DialogTitle>
        <DialogDescription>
          {offersUpgrade
            ? i18n.t("hostedAi.builtInAiPrompt.creditPackDescriptionPro", [
                formatCreditPackTokens(),
              ])
            : i18n.t("hostedAi.builtInAiPrompt.creditPackDescription", [formatCreditPackTokens()])}
        </DialogDescription>
      </DialogHeader>
      <DialogFooter className="flex-col sm:flex-col sm:justify-start">
        {offersUpgrade && (
          <Button
            type="button"
            variant="accent"
            className="w-full"
            disabled={disabled}
            onClick={onUpgrade}
          >
            {i18n.t("action.upgradeToUltra")}
          </Button>
        )}
        <Button
          type="button"
          variant={offersUpgrade ? "outline" : "accent"}
          className="w-full"
          disabled={disabled}
          onClick={onBuyCreditPack}
        >
          {i18n.t("action.buyAiCreditPack")}
        </Button>
        <Button
          ref={machineTranslationRef}
          type="button"
          variant="ghost"
          className="w-full text-muted-foreground"
          disabled={disabled}
          onClick={onUseMachineTranslation}
        >
          {i18n.t("hostedAi.builtInAiPrompt.useMachineTranslation")}
        </Button>
      </DialogFooter>
    </>
  )
}

/**
 * What someone sees when Built-in AI refuses a translate feature they ran. A guest is
 * asked to log in; an account whose pool is spent, to upgrade, or to buy an AI credit pack
 * when it may. Each can instead switch the feature to the machine translator this network
 * reaches (Google, else Microsoft) and run it again. A Free account in the quota-wall
 * experiment gets its arm's prompt.
 */
export function BuiltInAiPromptDialog() {
  const request = useBuiltInAiPrompt()
  // The dialog fades out after its request is gone: keep drawing the last one meanwhile,
  // or the closing dialog would flash another prompt's words and layout.
  const [lastRequest, setLastRequest] = useState(request)
  if (request !== null && request !== lastRequest) {
    setLastRequest(request)
  }
  const shown = request ?? lastRequest
  const shadowWrapper = use(ShadowWrapperContext)
  const machineTranslationRef = useRef<HTMLButtonElement>(null)
  const providersConfig = useAtomValue(configFieldsAtomMap.providersConfig)
  const setConfig = useSetAtom(writeConfigAtom)
  const [isSwitching, setIsSwitching] = useState(false)

  const trackAction = (action: BuiltInAiPromptAction) => {
    if (!request) {
      return
    }
    void trackBuiltInAiPromptAction({
      feature: request.analyticsFeature,
      kind: toAnalyticsPromptKind(request.kind),
      presentation: "dialog",
      trigger: request.trigger,
      action,
      ...getQuotaWallAnalytics(request.kind === "upgrade" ? request.quotaWall : undefined),
      ...(request.kind === "upgrade" && request.creditPack ? { credit_pack: true } : {}),
    })
  }

  const openWebsite = () => {
    if (!request) {
      return
    }
    trackAction(request.kind === "upgrade" ? "upgrade" : "log_in")
    closeBuiltInAiPrompt()
    void sendMessage("openPage", {
      url:
        request.kind === "upgrade"
          ? getQuotaWallUpgradeUrl(request.analyticsFeature, request.quotaWall)
          : logInUrl(),
      active: true,
    })
  }

  const openCreditPack = () => {
    if (request?.kind !== "upgrade") {
      return
    }
    trackAction("buy_credit_pack")
    closeBuiltInAiPrompt()
    void sendMessage("openPage", {
      url: creditPackUrl("aiCredit", "extension_quota_exhausted", request.analyticsFeature),
      active: true,
    })
  }

  const switchToMachineTranslation = async () => {
    if (!request) {
      return
    }

    trackAction("machine_translation")
    setIsSwitching(true)
    try {
      const providerId = await sendMessage("getFreeTranslateProviderId")
      await setConfig(buildFeatureProviderPatch({ [request.feature]: providerId }))
      closeBuiltInAiPrompt()
      toastManager.add({
        type: "success",
        title: i18n.t("hostedAi.builtInAiPrompt.switched", [
          i18n.t(getFeatureLabelI18nKey(request.feature)),
          getProviderConfigById(providersConfig, providerId)?.name ?? providerId,
        ]),
      })
      request.retry?.()
    } catch (error) {
      log.error("Failed to switch to machine translation", { error })
      toastManager.add({ type: "error", title: i18n.t("hostedAi.builtInAiPrompt.switchFailed") })
    } finally {
      setIsSwitching(false)
    }
  }

  const isUpgrade = shown?.kind === "upgrade"
  const upgradeFirst = isUpgrade && isUpgradeFirstPrompt(shown.quotaWall)
  const offersCreditPack = isUpgrade && shown.creditPack === true

  return (
    <Dialog
      open={request !== null}
      onOpenChange={(open) => {
        // Only a close the reader made lands here: the buttons close the dialog themselves.
        if (!open) {
          trackAction("dismissed")
          closeBuiltInAiPrompt()
        }
      }}
    >
      <DialogContent
        container={shadowWrapper ?? document.body}
        className={`${SELECTION_CONTENT_OVERLAY_LAYERS.popoverOverlay} pointer-events-auto`}
        // Clear of the side panel in the page while it is open.
        style={{ left: CENTERED_LEFT_OF_IN_PAGE_PANEL }}
        forceRenderOverlay
        overlayClassName={`${SELECTION_CONTENT_OVERLAY_LAYERS.popoverOverlay} pointer-events-auto`}
        // The dialog opens by itself, often mid-scroll or mid-video, so the next Space or
        // Enter lands on the focused button. Base UI focuses the first button: machine
        // translation in the dialog as it was, but a purchase in the stacked layouts, where
        // a stray key would count as one in those prompts alone.
        initialFocus={upgradeFirst || offersCreditPack ? machineTranslationRef : undefined}
      >
        {upgradeFirst ? (
          <UpgradeFirstPrompt
            feature={shown.feature}
            disabled={isSwitching}
            onUpgrade={openWebsite}
            onUseMachineTranslation={() => void switchToMachineTranslation()}
            machineTranslationRef={machineTranslationRef}
          />
        ) : offersCreditPack ? (
          <CreditPackPrompt
            plan={shown.plan}
            disabled={isSwitching}
            onUpgrade={openWebsite}
            onBuyCreditPack={openCreditPack}
            onUseMachineTranslation={() => void switchToMachineTranslation()}
            machineTranslationRef={machineTranslationRef}
          />
        ) : (
          <>
            <DialogHeader>
              <DialogTitle>
                {isUpgrade
                  ? i18n.t("hostedAi.builtInAiPrompt.upgradeTitle")
                  : i18n.t("hostedAi.builtInAiPrompt.logInTitle")}
              </DialogTitle>
              <DialogDescription>
                {!isUpgrade
                  ? i18n.t("hostedAi.builtInAiPrompt.logInDescription")
                  : shown.plan === "pro"
                    ? i18n.t("hostedAi.builtInAiPrompt.upgradeDescriptionPro")
                    : i18n.t("hostedAi.builtInAiPrompt.upgradeDescription")}
              </DialogDescription>
            </DialogHeader>
            <DialogFooter>
              <Button
                type="button"
                variant="outline"
                disabled={isSwitching}
                onClick={() => void switchToMachineTranslation()}
              >
                {i18n.t("hostedAi.builtInAiPrompt.useMachineTranslation")}
              </Button>
              <Button type="button" variant="accent" disabled={isSwitching} onClick={openWebsite}>
                {isUpgrade ? i18n.t("action.upgrade") : i18n.t("account.login")}
              </Button>
            </DialogFooter>
          </>
        )}
      </DialogContent>
    </Dialog>
  )
}
