import type { FeatureKey } from "@/utils/constants/feature-providers"
import { useAtomValue } from "jotai"
import { useMemo } from "react"
import { configAtom } from "@/utils/atoms/config"
import { featureRunsOnLlm } from "@/utils/providers/llm-feature-status"
import { useHostedAiStatus } from "./use-hosted-ai-status"

export interface LlmFeatureStatus<K extends FeatureKey = FeatureKey> {
  featureKey: K
  hasLLMProvider: boolean
}

/**
 * `featureRunsOnLlm` for each feature, against the config and the account's Built-in AI status
 * as they are now: the one answer the options page's status list and the popup's AI Smart
 * Context notice both give.
 */
export function useLlmFeatureStatuses<K extends FeatureKey>(
  featureKeys: readonly K[],
): LlmFeatureStatus<K>[] {
  const config = useAtomValue(configAtom)
  const { status } = useHostedAiStatus()

  return useMemo(
    () =>
      featureKeys.map((featureKey) => ({
        featureKey,
        hasLLMProvider: featureRunsOnLlm(config, featureKey, status),
      })),
    [config, status, featureKeys],
  )
}
