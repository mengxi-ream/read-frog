import type { BetaExperienceConfig, BetaFeatureId } from "@/types/config/beta-experience"
import type { Config } from "@/types/config/config"
import { hasSidePanel } from "./side-panel"

export type BetaFeatureTitleKey =
  `options.preference.betaExperience.features.${BetaFeatureId}.title`
export type BetaFeatureDescriptionKey =
  `options.preference.betaExperience.features.${BetaFeatureId}.description`

export interface BetaFeatureDefinition {
  id: BetaFeatureId
  sectionId: string
  titleKey: BetaFeatureTitleKey
  descriptionKey: BetaFeatureDescriptionKey
  /** Whether the current browser or environment supports this feature at all. */
  isAvailable?: () => boolean
}

/**
 * Beta features shown in Preferences -> Beta experience, in display order.
 * Adding a future beta feature only requires registering its config field,
 * locales, and one entry here; graduating one removes it from here so it
 * surfaces as a regular feature.
 */
export const BETA_FEATURES: readonly BetaFeatureDefinition[] = [
  {
    id: "sidePanel",
    sectionId: "beta-feature-sidePanel",
    titleKey: "options.preference.betaExperience.features.sidePanel.title",
    descriptionKey: "options.preference.betaExperience.features.sidePanel.description",
    isAvailable: hasSidePanel,
  },
  {
    id: "cloudSync",
    sectionId: "beta-feature-cloudSync",
    titleKey: "options.preference.betaExperience.features.cloudSync.title",
    descriptionKey: "options.preference.betaExperience.features.cloudSync.description",
  },
  {
    id: "toolkit",
    sectionId: "beta-feature-toolkit",
    titleKey: "options.preference.betaExperience.features.toolkit.title",
    descriptionKey: "options.preference.betaExperience.features.toolkit.description",
  },
] as const

export const BETA_FEATURE_IDS = BETA_FEATURES.map((feature) => feature.id)

export function getBetaFeatureById(id: BetaFeatureId): BetaFeatureDefinition | undefined {
  return BETA_FEATURES.find((feature) => feature.id === id)
}

export function isBetaFeatureAvailable(feature: BetaFeatureDefinition): boolean {
  return feature.isAvailable ? feature.isAvailable() : true
}

export function getAvailableBetaFeatures(): BetaFeatureDefinition[] {
  return BETA_FEATURES.filter(isBetaFeatureAvailable)
}

export function isBetaFeatureOn(
  config: Pick<Config, "betaExperience">,
  id: BetaFeatureId,
): boolean {
  const feature = getBetaFeatureById(id)
  if (!feature || !isBetaFeatureAvailable(feature)) {
    return false
  }
  return config.betaExperience[id]
}

export function buildAllBetaFeaturesConfig(enabled: boolean): BetaExperienceConfig {
  return {
    sidePanel: enabled,
    cloudSync: enabled,
    toolkit: enabled,
  }
}
