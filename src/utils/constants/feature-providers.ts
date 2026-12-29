import type { ProviderConfig } from "@read-frog/providers"
import type { Config } from "@/types/config/config"
import type { FeatureTag } from "@/utils/features"
import { isLLMProvider, isTranslateProvider } from "@read-frog/providers"
import { isShown } from "@/utils/features"
import { isSidePanelEnabled } from "@/utils/side-panel"
import { mergeWithArrayOverwrite } from "../atoms/config"
import { getProviderConfigById } from "../config/helpers"

export const FEATURE_KEYS = [
  "pageTranslation",
  "videoSubtitles",
  "selectionTranslation",
  "inputTranslation",
  "noteSuggestion",
  "chat",
] as const

export type FeatureKey = (typeof FEATURE_KEYS)[number]

export interface FeatureProviderDef {
  getProviderId: (config: Config) => string
  configPath: readonly string[]
  isProvider: (provider: string) => boolean
  /**
   * The simple mode feature the provider serves: its provider picker goes away while that
   * feature is off. Selection translation has none, because the toolbar's translate button,
   * word annotation and the context menu all translate with it.
   */
  feature?: FeatureTag
  /**
   * Whether the feature is there at all, where `feature` cannot say so: Chat is there only with
   * a side panel, which a browser may lack and simple mode can turn off. One that is not has no
   * provider picker anywhere.
   */
  isAvailable?: (config: Config) => boolean
}

export const FEATURE_PROVIDER_DEFS = {
  pageTranslation: {
    isProvider: isTranslateProvider,
    getProviderId: (c: Config) => c.pageTranslation.providerId,
    configPath: ["pageTranslation", "providerId"],
    feature: "pageTranslation",
  },
  videoSubtitles: {
    isProvider: isTranslateProvider,
    getProviderId: (c: Config) => c.videoSubtitles.providerId,
    configPath: ["videoSubtitles", "providerId"],
    feature: "videoSubtitles",
  },
  selectionTranslation: {
    isProvider: isTranslateProvider,
    getProviderId: (c: Config) => c.selectionToolbar.features.translate.providerId,
    configPath: ["selectionToolbar", "features", "translate", "providerId"],
  },
  inputTranslation: {
    isProvider: isTranslateProvider,
    getProviderId: (c: Config) => c.inputTranslation.providerId,
    configPath: ["inputTranslation", "providerId"],
    feature: "inputTranslation",
  },
  noteSuggestion: {
    isProvider: isLLMProvider,
    getProviderId: (c: Config) => c.selectionToolbar.noteSuggestion.providerId,
    configPath: ["selectionToolbar", "noteSuggestion", "providerId"],
    feature: "selectionToolbar.translate.noteSuggestion",
  },
  chat: {
    isProvider: isLLMProvider,
    getProviderId: (c: Config) => c.chat.providerId,
    configPath: ["chat", "providerId"],
    // Chat lives in the side panel, which a browser may lack and simple mode can turn off.
    isAvailable: isSidePanelEnabled,
  },
} as const satisfies Record<FeatureKey, FeatureProviderDef>

/**
 * The features this browser and config have, their `feature` switched on or not: the ones a
 * provider can be assigned to.
 */
export function getAvailableFeatureKeys(config: Config): FeatureKey[] {
  return FEATURE_KEYS.filter(
    (key) => (FEATURE_PROVIDER_DEFS[key] as FeatureProviderDef).isAvailable?.(config) ?? true,
  )
}

/** The features whose provider pickers show: a feature that is off takes its picker with it. */
export function getShownFeatureKeys(config: Config): FeatureKey[] {
  return getAvailableFeatureKeys(config).filter((key) =>
    isShown(config, (FEATURE_PROVIDER_DEFS[key] as FeatureProviderDef).feature),
  )
}

/** Maps FeatureKey (with dots) to i18n-safe key (with underscores) for `options.apiProviders.featureProviders.features.*` */
export const FEATURE_KEY_I18N_MAP = {
  pageTranslation: "pageTranslation",
  videoSubtitles: "videoSubtitles",
  selectionTranslation: "selectionTranslation",
  inputTranslation: "inputTranslation",
  noteSuggestion: "noteSuggestion",
  chat: "chat",
} as const satisfies Record<FeatureKey, string>

export type FeatureLabelI18nKey =
  `options.apiProviders.featureProviders.features.${(typeof FEATURE_KEY_I18N_MAP)[FeatureKey]}`

export function getFeatureLabelI18nKey(featureKey: FeatureKey): FeatureLabelI18nKey {
  return `options.apiProviders.featureProviders.features.${FEATURE_KEY_I18N_MAP[featureKey]}`
}

export type FeatureDescriptionI18nKey =
  `options.apiProviders.featureProviders.descriptions.${(typeof FEATURE_KEY_I18N_MAP)[FeatureKey]}`

export function getFeatureDescriptionI18nKey(featureKey: FeatureKey): FeatureDescriptionI18nKey {
  return `options.apiProviders.featureProviders.descriptions.${FEATURE_KEY_I18N_MAP[featureKey]}`
}

export function resolveProviderConfig(config: Config, featureKey: FeatureKey) {
  const providerConfig = resolveProviderConfigOrNull(config, featureKey)
  if (!providerConfig) {
    const providerId = FEATURE_PROVIDER_DEFS[featureKey].getProviderId(config)
    throw new Error(`No provider config for id "${providerId}" (feature "${featureKey}")`)
  }
  return providerConfig
}

export function resolveProviderConfigOrNull(
  config: Config,
  featureKey: FeatureKey,
): ProviderConfig | null {
  const def = FEATURE_PROVIDER_DEFS[featureKey]
  const providerId = def.getProviderId(config)
  return getProviderConfigById(config.providersConfig, providerId) ?? null
}

/**
 * Convert a feature→providerId mapping into a Partial<Config> using FEATURE_PROVIDER_DEFS.configPath.
 * Generic — works for any scenario that assigns provider IDs to features.
 */

export function buildFeatureProviderPatch(
  assignments: Partial<Record<FeatureKey, string>>,
): Partial<Config> {
  let patch: Record<string, unknown> = {}

  for (const key of FEATURE_KEYS) {
    const newId = assignments[key]
    if (newId === undefined) continue

    const def = FEATURE_PROVIDER_DEFS[key]

    const fragment: Record<string, unknown> = {}
    let current: Record<string, unknown> = fragment
    for (let i = 0; i < def.configPath.length - 1; i++) {
      const next: Record<string, unknown> = {}
      current[def.configPath[i]!] = next
      current = next
    }
    current[def.configPath[def.configPath.length - 1]!] = newId

    patch = mergeWithArrayOverwrite(patch, fragment)
  }

  return patch
}
