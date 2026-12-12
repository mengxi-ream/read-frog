import type { ProviderConfig } from "@read-frog/providers"
import type {
  AnalyticsBackendKind,
  AnalyticsProvider,
  FeatureProviderAnalytics,
  TranslationProviderKind,
} from "@/types/analytics"
import type { SerializableProviderRef } from "@/utils/providers/provider-ref"
import type { ResolvedProviderRef } from "@/utils/providers/provider-registry"
import {
  ALL_PROVIDER_TYPES,
  isBuiltInAiModelId,
  isLLMProvider,
  isLLMProviderConfig,
  isNonAPIProvider,
} from "@read-frog/providers"
import { ANALYTICS_PROVIDER } from "@/types/analytics"
import { isBuiltInAiProviderId } from "@/utils/providers/provider-registry"

const VALID_BACKEND_KINDS = new Set<AnalyticsBackendKind>(["llm", "non_llm", "unknown"])
const VALID_CANONICAL_PROVIDERS = new Set<string>(ALL_PROVIDER_TYPES)

export const UNKNOWN_FEATURE_PROVIDER: FeatureProviderAnalytics = {
  provider: ANALYTICS_PROVIDER.UNKNOWN,
  backend_kind: "unknown",
}

export const BUILT_IN_AI_FEATURE_PROVIDER: FeatureProviderAnalytics = {
  provider: ANALYTICS_PROVIDER.BUILT_IN_AI,
  backend_kind: "llm",
}

export const EDGE_TTS_FEATURE_PROVIDER: FeatureProviderAnalytics = {
  provider: ANALYTICS_PROVIDER.EDGE_TTS,
  backend_kind: "non_llm",
}

export function classifyProviderConfig(
  providerConfig: ProviderConfig | null | undefined,
): FeatureProviderAnalytics {
  if (!providerConfig) return UNKNOWN_FEATURE_PROVIDER

  return {
    provider: providerConfig.provider,
    backend_kind: isLLMProviderConfig(providerConfig) ? "llm" : "non_llm",
  }
}

/** Built-in AI, with the model that ran, so usage and failures can be told apart by model. */
function classifyBuiltInAiModel(model: string): FeatureProviderAnalytics {
  return isBuiltInAiModelId(model)
    ? { ...BUILT_IN_AI_FEATURE_PROVIDER, built_in_ai_model: model }
    : BUILT_IN_AI_FEATURE_PROVIDER
}

export function classifyResolvedProvider(
  provider: ResolvedProviderRef | null | undefined,
): FeatureProviderAnalytics {
  if (!provider) return UNKNOWN_FEATURE_PROVIDER
  if (provider.kind === "local") return classifyProviderConfig(provider.config)
  if (isBuiltInAiProviderId(provider.id)) return classifyBuiltInAiModel(provider.model)
  return UNKNOWN_FEATURE_PROVIDER
}

/**
 * Same classification as `classifyResolvedProvider`, for a ref that has already
 * been serialized for transport. A serialized system ref keeps only its id, so
 * the branch that reads `config` is unreachable for it — which is why the two
 * cannot share an implementation.
 */
export function classifySerializedProvider(
  provider: SerializableProviderRef | null | undefined,
): FeatureProviderAnalytics {
  if (!provider) return UNKNOWN_FEATURE_PROVIDER
  if (provider.kind === "local") return classifyProviderConfig(provider.config)
  if (isBuiltInAiProviderId(provider.providerId)) return classifyBuiltInAiModel(provider.model)
  return UNKNOWN_FEATURE_PROVIDER
}

export function normalizeFeatureProviderAnalytics(
  provider: unknown,
  backendKind: unknown,
  builtInAiModel?: unknown,
): FeatureProviderAnalytics {
  if (
    typeof provider !== "string" ||
    !VALID_BACKEND_KINDS.has(backendKind as AnalyticsBackendKind)
  ) {
    return UNKNOWN_FEATURE_PROVIDER
  }

  if (provider === ANALYTICS_PROVIDER.UNKNOWN && backendKind === "unknown") {
    return UNKNOWN_FEATURE_PROVIDER
  }
  if (provider === ANALYTICS_PROVIDER.BUILT_IN_AI && backendKind === "llm") {
    // A content script from before models were picked sends none.
    return typeof builtInAiModel === "string"
      ? classifyBuiltInAiModel(builtInAiModel)
      : BUILT_IN_AI_FEATURE_PROVIDER
  }
  if (provider === ANALYTICS_PROVIDER.EDGE_TTS && backendKind === "non_llm") {
    return EDGE_TTS_FEATURE_PROVIDER
  }
  if (
    VALID_CANONICAL_PROVIDERS.has(provider) &&
    backendKind === (isLLMProvider(provider) ? "llm" : "non_llm")
  ) {
    return {
      provider: provider as AnalyticsProvider,
      backend_kind: backendKind as AnalyticsBackendKind,
    }
  }

  return UNKNOWN_FEATURE_PROVIDER
}

export function classifyTranslationProviderKind({
  provider,
}: FeatureProviderAnalytics): TranslationProviderKind {
  if (provider === ANALYTICS_PROVIDER.BUILT_IN_AI) return "hosted"
  if (provider === ANALYTICS_PROVIDER.UNKNOWN || provider === ANALYTICS_PROVIDER.EDGE_TTS) {
    return "unknown"
  }
  return isNonAPIProvider(provider) ? "free" : "byok"
}
