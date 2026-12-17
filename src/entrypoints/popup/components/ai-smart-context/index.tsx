import type { SmartContextNotice } from "./notice"
import { useAtom } from "jotai"
import { useRef } from "react"
import { HelpTooltip } from "@/components/help-tooltip"
import { useLlmFeatureStatuses } from "@/components/llm-providers/use-llm-feature-statuses"
import { Switch } from "@/components/ui/base-ui/switch"
import { anchoredToastManager } from "@/components/ui/base-ui/toast"
import { useResolvedAccountPlan } from "@/components/user-account-menu/shared"
import { configFieldsAtomMap } from "@/utils/atoms/config"
import { authClient } from "@/utils/auth/auth-client"
import { getFeatureLabelI18nKey } from "@/utils/constants/feature-providers"
import { pricingUrl } from "@/utils/error-action"
import { formatUiList, i18n } from "@/utils/i18n"
import { openInNewTab, openOptionsPage } from "@/utils/navigation"
import { CONTEXT_AWARE_FEATURE_KEYS } from "@/utils/providers/llm-feature-status"
import { getSmartContextNotice, isMemberPlan } from "./notice"

const NOTICE_TOAST_ID = "popup-ai-smart-context-notice"
/** As long as the account menu's toast with a button: long enough to read it and decide. */
const NOTICE_TIMEOUT_MS = 10_000
/** Where AI Smart Context's switch and its features' status list are in the options page. */
const AI_CONTENT_AWARE_ROUTE = "/api-providers?section=ai-content-aware"

type ContextAwareFeatureKey = (typeof CONTEXT_AWARE_FEATURE_KEYS)[number]

function showNotice(
  notice: NonNullable<SmartContextNotice<ContextAwareFeatureKey>>,
  anchor: HTMLElement,
) {
  const common = {
    id: NOTICE_TOAST_ID,
    type: "warning",
    timeout: NOTICE_TIMEOUT_MS,
    positionerProps: { anchor, sideOffset: 6, align: "end" as const },
  }
  if (notice.kind === "upgrade") {
    anchoredToastManager.add({
      ...common,
      title: i18n.t("popup.aiSmartContextNotice.upgrade"),
      actionProps: {
        children: i18n.t("action.upgrade"),
        onClick: () => void openInNewTab(pricingUrl("extension_upgrade")),
      },
    })
    return
  }
  const features = notice.featureKeys.map((featureKey) =>
    i18n.t(getFeatureLabelI18nKey(featureKey)),
  )
  anchoredToastManager.add({
    ...common,
    title: i18n.t("popup.aiSmartContextNotice.noLlm.title"),
    description: i18n.t("popup.aiSmartContextNotice.noLlm.description", [formatUiList(features)]),
    actionProps: {
      children: i18n.t("popup.aiSmartContextNotice.noLlm.action"),
      onClick: () => void openOptionsPage({ route: AI_CONTENT_AWARE_ROUTE }),
    },
  })
}

/**
 * AI Smart Context's switch. It changes four features (page translation, video subtitles,
 * selection and input translation), so it shows whatever simple mode turned off. Turning it on
 * says beside the switch why it may not work: the account is not a member, or a feature runs on
 * no LLM (`getSmartContextNotice`). The switch turns on all the same, and turning it off takes
 * the notice away.
 */
export function AISmartContext() {
  const [translateConfig, setTranslateConfig] = useAtom(configFieldsAtomMap.pageTranslation)
  const switchRef = useRef<HTMLButtonElement>(null)
  const { data: session, isPending: isSessionPending } = authClient.useSession()
  // A signed-out session goes back to pending whenever it is read again; one with a user is known.
  const signedIn = session?.user ? true : isSessionPending ? undefined : false
  const member = isMemberPlan({ signedIn, plan: useResolvedAccountPlan() })
  const statuses = useLlmFeatureStatuses(CONTEXT_AWARE_FEATURE_KEYS)

  return (
    <div className="flex items-center justify-between gap-2">
      <span className="flex items-center gap-1.5 text-[13px] font-medium">
        {i18n.t("popup.aiSmartContext")}
        <HelpTooltip>{i18n.t("popup.aiSmartContextDescription")}</HelpTooltip>
      </span>
      <Switch
        ref={switchRef}
        aria-label={i18n.t("popup.aiSmartContext")}
        checked={translateConfig.enableAIContentAware}
        onCheckedChange={(checked) => {
          void setTranslateConfig({ enableAIContentAware: checked })
          // The notice is about turning it on: it would stay over the popup for its timeout.
          if (!checked) {
            anchoredToastManager.close(NOTICE_TOAST_ID)
            return
          }
          const notice = getSmartContextNotice({ member, statuses })
          if (notice && switchRef.current) showNotice(notice, switchRef.current)
        }}
      />
    </div>
  )
}
