export const ANALYTICS_ENABLED_STORAGE_KEY = "analyticsEnabled"
export const ANALYTICS_INSTALL_ID_STORAGE_KEY = "analyticsInstallId"
export const ANALYTICS_FEATURE_USED_EVENT = "feature_used"
/** Built-in AI refused a feature and someone was asked to log in, upgrade or buy a credit pack. */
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
/** A side panel tool was brought up from its rail button or a shortcut. */
export const ANALYTICS_SIDE_PANEL_TOOL_OPENED_EVENT = "side_panel_tool_opened"
/** Chat's review summary was on screen, once a day per install. */
export const ANALYTICS_CHAT_REVIEW_SUMMARY_SHOWN_EVENT = "chat_review_summary_shown"
/** Start review was clicked in the side panel, opening the website's review. */
export const ANALYTICS_REVIEW_START_CLICKED_EVENT = "review_start_clicked"
