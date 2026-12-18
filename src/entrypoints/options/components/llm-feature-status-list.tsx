import type { FeatureKey } from "@/utils/constants/feature-providers"
import { Link } from "react-router"
import { useLlmFeatureStatuses } from "@/components/llm-providers/use-llm-feature-statuses"
import { buttonVariants } from "@/components/ui/base-ui/button"
import { getFeatureLabelI18nKey } from "@/utils/constants/feature-providers"
import { i18n } from "@/utils/i18n"
import { cn } from "@/utils/styles/utils"
import { buildSectionLink } from "../command-palette/section-scroll"

/**
 * Per-feature "is this running on an LLM provider" status, with the way to go
 * fix it.
 *
 * Used by every setting that only works on a prompt-driven provider. Each
 * feature picks its own provider, so a single global verdict would be wrong — a
 * user can easily have a setting working on selection translation while page
 * translation quietly ignores it. Which feature runs on an LLM is
 * `featureRunsOnLlm`, which the popup's AI Smart Context notice asks too.
 *
 * Renders as `span`s so it can sit inside a `ConfigItem` description.
 */
export function LlmFeatureStatusList({
  featureKeys,
  className,
}: {
  featureKeys: readonly FeatureKey[]
  className?: string
}) {
  const statuses = useLlmFeatureStatuses(featureKeys).map(({ featureKey, hasLLMProvider }) => {
    const featureName = i18n.t(getFeatureLabelI18nKey(featureKey))
    return {
      featureKey,
      hasLLMProvider,
      text: hasLLMProvider
        ? i18n.t("options.apiProviders.aiContentAware.llmProviderConfigured", [featureName])
        : i18n.t("options.apiProviders.aiContentAware.llmProviderNotConfigured", [featureName]),
    }
  })

  return (
    <span className={cn("mt-2 flex flex-col items-start gap-1", className)}>
      {statuses.map(({ featureKey, hasLLMProvider, text }) => (
        <span key={featureKey} className="flex items-center gap-1.5">
          <span
            className={cn(
              "size-2 shrink-0 rounded-full",
              hasLLMProvider ? "bg-success" : "bg-warning",
            )}
          />
          <span className="text-[13px]">{text}</span>
        </span>
      ))}
      <Link
        to={buildSectionLink("/api-providers", "feature-providers")}
        className={cn(buttonVariants({ variant: "outline", size: "xs" }), "mt-1")}
      >
        {i18n.t("options.apiProviders.featureProviders.chooseProvider")}
      </Link>
    </span>
  )
}
