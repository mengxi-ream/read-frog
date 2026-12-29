import type { Config } from "@/types/config/config"
import type { FeatureKey } from "@/utils/constants/feature-providers"
import type { HostedAiStatus } from "@/utils/hosted-ai/types"
import { FEATURE_PROVIDER_DEFS } from "@/utils/constants/feature-providers"
import { isProviderIdPlanWalled } from "./provider-availability"
import { canResolvedProviderRefGenerateText } from "./provider-ref"
import { isUsableProviderRef, resolveProviderRefForCapability } from "./provider-registry"

/**
 * The features whose prompts AI Smart Context changes. Note suggestion always sends the page's
 * context, whatever the switch says, so it is not one of them.
 */
export const CONTEXT_AWARE_FEATURE_KEYS = [
  "pageTranslation",
  "videoSubtitles",
  "selectionTranslation",
  "inputTranslation",
] as const satisfies readonly FeatureKey[]

/**
 * Whether the feature runs on an LLM the account can use, for the settings that only work on
 * a prompt-driven provider.
 *
 * The resolution goes by capability on purpose:
 *   - Built-in AI is made up by the provider registry and is never a row in
 *     `providersConfig`, so looking the id up there reports it unconfigured forever.
 *   - `kind === "system"` answers "is it prompt-driven", not "does it run", so on its own it
 *     reported every feature configured for accounts whose plan funds none of them, signed-out
 *     guests included.
 *
 * A provider turned off does not run the feature: another device may have turned it off, as
 * cloud sync carries that.
 */
export function featureRunsOnLlm(
  config: Config,
  featureKey: FeatureKey,
  status: HostedAiStatus | undefined,
): boolean {
  const providerId = FEATURE_PROVIDER_DEFS[featureKey].getProviderId(config)
  const providerRef = resolveProviderRefForCapability(
    featureKey,
    config.providersConfig,
    providerId,
  )
  return isUsableProviderRef(providerRef)
    ? canResolvedProviderRefGenerateText(providerRef) &&
        !isProviderIdPlanWalled(providerId, featureKey, status)
    : false
}
