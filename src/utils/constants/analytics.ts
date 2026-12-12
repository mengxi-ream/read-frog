export const ANALYTICS_ENABLED_STORAGE_KEY = "analyticsEnabled"
export const ANALYTICS_INSTALL_ID_STORAGE_KEY = "analyticsInstallId"
export const ANALYTICS_FEATURE_USED_EVENT = "feature_used"
/** Built-in AI refused a feature and someone was asked to log in or upgrade. */
export const ANALYTICS_BUILT_IN_AI_PROMPT_SHOWN_EVENT = "built_in_ai_prompt_shown"
/** What they did about it. */
export const ANALYTICS_BUILT_IN_AI_PROMPT_ACTION_EVENT = "built_in_ai_prompt_action"

export function getDefaultAnalyticsEnabled(browser = import.meta.env.BROWSER): boolean {
  return browser !== "firefox"
}

export const DEFAULT_ANALYTICS_ENABLED = getDefaultAnalyticsEnabled()

/** An install saw its arm of an experiment: once per install and experiment. */
export const ANALYTICS_EXPERIMENT_EXPOSED_EVENT = "experiment_exposed"
/** A day's YouTube subtitle use, for the subtitle-position experiment. */
export const ANALYTICS_SUBTITLE_DAILY_STATS_EVENT = "subtitle_daily_stats"

/** Every translation that worked, unthrottled: the count behind activation. */
export const ANALYTICS_TRANSLATION_SUCCEEDED_EVENT = "translation_succeeded"
/** An install's first translation that worked: once per install. */
export const ANALYTICS_FIRST_TRANSLATION_SUCCEEDED_EVENT = "first_translation_succeeded"
export const ANALYTICS_FIRST_TRANSLATION_SUCCEEDED_STORAGE_KEY =
  "analyticsFirstTranslationSucceeded"
