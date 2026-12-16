import type { LanguageTag, NoteSaveSurface } from "@read-frog/definitions"
import type { AllProviderTypes } from "@read-frog/providers"
import type { SaveDestination } from "@/types/config/connected-apps"
import type { TranslationMode } from "@/types/config/translate"
import type { SiteIntroId } from "@/utils/site-intro/registry"

export const ANALYTICS_FEATURE = {
  PAGE_TRANSLATION: "page_translation",
  SELECTION_TRANSLATION: "selection_translation",
  CUSTOM_AI_ACTION: "custom_ai_action",
  INPUT_TRANSLATION: "input_translation",
  TRANSLATION_HUB: "translation_hub",
  VIDEO_SUBTITLES: "video_subtitles",
  TEXT_TO_SPEECH: "text_to_speech",
  NOTE_SUGGESTION: "note_suggestion",
  NOTE_SAVE: "note_save",
  GLOSSARY: "glossary",
  WORD_ANNOTATION: "word_annotation",
  DIFFICULT_WORDS: "difficult_words",
  /**
   * The side panel's Chat. A turn sends one event; under the daily throttle a
   * day's first success and its first failure of each kind are recorded.
   */
  CHAT: "chat",
} as const

export type AnalyticsFeature = (typeof ANALYTICS_FEATURE)[keyof typeof ANALYTICS_FEATURE]

export const ANALYTICS_FEATURES = Object.values(ANALYTICS_FEATURE)

export const ANALYTICS_SURFACE = {
  POPUP: "popup",
  FLOATING_BUTTON: "floating_button",
  CONTEXT_MENU: "context_menu",
  PAGE_AUTO: "page_auto",
  SHORTCUT: "shortcut",
  TOUCH_GESTURE: "touch_gesture",
  SELECTION_TOOLBAR: "selection_toolbar",
  INPUT_TRANSLATION: "input_translation",
  TRANSLATION_HUB: "translation_hub",
  /** The tools in the browser's side panel (Chrome, Edge) or sidebar (Firefox): Translate and Chat. */
  SIDE_PANEL: "side_panel",
  VIDEO_SUBTITLES: "video_subtitles",
  VIDEO_SUBTITLES_AUTO: "video_subtitles_auto",
  PAGE_TRANSLATION: "page_translation",
  TTS_SETTINGS: "tts_settings",
  /** The selection toolbar's annotation mode: every selection annotates. */
  ANNOTATION_MODE: "annotation_mode",
  /** A click on a word marked as difficult. */
  DIFFICULT_WORDS: "difficult_words",
} as const

export type AnalyticsSurface = (typeof ANALYTICS_SURFACE)[keyof typeof ANALYTICS_SURFACE]

export type AnalyticsOutcome = "success" | "failure"

/** How read aloud chose its language: see src/utils/read-aloud/language.ts. */
export const READ_ALOUD_LANGUAGE_SOURCES = ["picked", "context", "detected", "fallback"] as const

export type ReadAloudLanguageSource = (typeof READ_ALOUD_LANGUAGE_SOURCES)[number]

/** Why a failed attempt failed, so a broken setup can be told from a provider outage. */
export const ANALYTICS_FAILURE_REASONS = [
  "precheck",
  "missing_api_key",
  "auth_required",
  "tier_restricted",
  "quota_exceeded",
  "rate_limited",
  "provider_auth",
  "provider_error",
  "invalid_output",
  "network",
  "note_limit",
  "not_found",
  "validation",
  // The user closed the save dialog without saving or logging in.
  "dismissed",
  "unknown",
] as const

export type AnalyticsFailureReason = (typeof ANALYTICS_FAILURE_REASONS)[number]

/** How a Notebase save reached the server. */
export const NOTE_SAVE_PATHS = ["direct", "create_notebase", "after_login"] as const

export type NoteSavePath = (typeof NOTE_SAVE_PATHS)[number]

export const ANALYTICS_PROVIDER = {
  BUILT_IN_AI: "read-frog-built-in-ai",
  EDGE_TTS: "edge-tts",
  UNKNOWN: "unknown",
} as const

export type AnalyticsProvider =
  | AllProviderTypes
  | (typeof ANALYTICS_PROVIDER)[keyof typeof ANALYTICS_PROVIDER]

export type AnalyticsBackendKind = "llm" | "non_llm" | "unknown"

export interface FeatureProviderAnalytics {
  provider: AnalyticsProvider
  backend_kind: AnalyticsBackendKind
  /** The Built-in AI model that ran, by its catalog id. Only on Built-in AI. */
  built_in_ai_model?: string
}

export interface SurfaceByFeature {
  page_translation:
    | "popup"
    | "floating_button"
    | "context_menu"
    | "page_auto"
    | "shortcut"
    | "touch_gesture"
  selection_translation: "selection_toolbar" | "context_menu" | "shortcut"
  custom_ai_action:
    | "selection_toolbar"
    | "context_menu"
    | "shortcut"
    | "video_subtitles"
    | "difficult_words"
  input_translation: "input_translation"
  translation_hub: "translation_hub" | "side_panel"
  video_subtitles: "video_subtitles" | "video_subtitles_auto" | "shortcut"
  text_to_speech:
    | "selection_toolbar"
    | "context_menu"
    | "shortcut"
    | "tts_settings"
    | "translation_hub"
    | "side_panel"
    | "video_subtitles"
  note_suggestion: "selection_toolbar"
  note_save: "selection_toolbar" | "video_subtitles"
  glossary: "page_translation" | "video_subtitles" | "selection_toolbar" | "input_translation"
  word_annotation: "selection_toolbar" | "shortcut" | "annotation_mode"
  difficult_words: "popup" | "floating_button" | "shortcut"
  chat: "side_panel"
}

export type FeatureUsageContext<F extends AnalyticsFeature = AnalyticsFeature> = {
  feature: F
  surface: SurfaceByFeature[F]
  startedAt: number
}

export interface ObservedByFeature {
  page_translation: {
    translation_mode: TranslationMode
    target_language: LanguageTag
    source_language?: LanguageTag
  }
  selection_translation: { char_count: number; target_language: LanguageTag }
  custom_ai_action: { action_id: string; action_name?: string }
  input_translation: { char_count: number; target_language: LanguageTag }
  translation_hub: { char_count: number; target_language: LanguageTag }
  video_subtitles: { target_language: LanguageTag }
  text_to_speech: {
    /** Which step of the read-aloud rule chose the language. Absent for a voice sample. */
    language_source?: ReadAloudLanguageSource
    /** The language read in; absent for the default voice. */
    speech_language?: LanguageTag
  }
  note_suggestion:
    | { action_id: "suggestion_shown" }
    | { action_id: "suggestion_accepted"; action_name: string }
  note_save:
    | {
        action_id: "save_requested"
        save_source: NoteSaveSurface
        note_count: number
        /** How many of the notes were edited before saving. */
        edited_note_count: number
        destination: SaveDestination
      }
    | {
        action_id: "save_completed"
        save_source: NoteSaveSurface
        note_count: number
        path: NoteSavePath
        is_guide: boolean
        destination: SaveDestination
        /** Set for a save to an app that already had every note: nothing was added. */
        duplicate?: true
      }
  glossary: { target_language: LanguageTag }
  word_annotation: { char_count: number; target_language: LanguageTag }
  difficult_words: { target_language: LanguageTag }
  /**
   * A turn: the steps that finished in it, and the tool calls in them. A stopped
   * or cut-off step is not counted, nor the call that writes a summary.
   */
  chat: { step_count: number; tool_call_count: number }
}

export interface FeatureUsedEventBase extends FeatureProviderAnalytics {
  outcome: AnalyticsOutcome
  latency_ms: number
  /** Only on failures; omitted when the caller cannot tell. */
  failure_reason?: AnalyticsFailureReason
}

export type FeatureUsedEventPropertiesFor<F extends AnalyticsFeature> = FeatureUsedEventBase & {
  feature: F
  surface: SurfaceByFeature[F]
} & ObservedByFeature[F]

export type FeatureUsedEventProperties = {
  [F in AnalyticsFeature]: FeatureUsedEventPropertiesFor<F>
}[AnalyticsFeature]

/**
 * The prompt someone gets when Built-in AI refuses a feature they ran: `log_in` for a
 * guest, `upgrade` for a spent pool. Ultra has no plan above it and gets no prompt.
 */
export const BUILT_IN_AI_PROMPT_KINDS = ["upgrade", "log_in"] as const

export type BuiltInAiPromptKind = (typeof BUILT_IN_AI_PROMPT_KINDS)[number]

/** A dialog where there is room for one, else a toast carrying the same button. */
export const BUILT_IN_AI_PROMPT_PRESENTATIONS = ["dialog", "toast"] as const

export type BuiltInAiPromptPresentation = (typeof BUILT_IN_AI_PROMPT_PRESENTATIONS)[number]

/** Whether someone ran the feature, or it ran on its own (automatic page translation). */
export const BUILT_IN_AI_PROMPT_TRIGGERS = ["user", "auto"] as const

export type BuiltInAiPromptTrigger = (typeof BUILT_IN_AI_PROMPT_TRIGGERS)[number]

/** What someone did with the prompt. `dismissed` is the dialog's only: a toast just times out. */
export const BUILT_IN_AI_PROMPT_ACTIONS = [
  "upgrade",
  "log_in",
  "machine_translation",
  "dismissed",
] as const

export type BuiltInAiPromptAction = (typeof BUILT_IN_AI_PROMPT_ACTIONS)[number]

/**
 * The arm of the quota-wall experiment (experiment A) an account is in: `control` keeps
 * the upgrade prompt as it was, `upgrade_first` leads with what Pro gives the feature,
 * and `checkout` is that same prompt with its button going straight to Stripe.
 */
export const BUILT_IN_AI_PROMPT_VARIANTS = ["control", "upgrade_first", "checkout"] as const

export type BuiltInAiPromptVariant = (typeof BUILT_IN_AI_PROMPT_VARIANTS)[number]

export interface BuiltInAiPromptShownEventProperties {
  feature: AnalyticsFeature
  kind: BuiltInAiPromptKind
  presentation: BuiltInAiPromptPresentation
  trigger: BuiltInAiPromptTrigger
  /** Only on the prompt of an account in the quota-wall experiment. */
  variant?: BuiltInAiPromptVariant
}

/** The prompt's own `presentation` and `trigger` come along, so actions split the same way. */
export interface BuiltInAiPromptActionEventProperties extends BuiltInAiPromptShownEventProperties {
  action: BuiltInAiPromptAction
}

/** A Built-in AI prompt event on its way to the background, which owns the capture. */
export type BuiltInAiPromptEvent =
  | { event: "built_in_ai_prompt_shown"; properties: BuiltInAiPromptShownEventProperties }
  | { event: "built_in_ai_prompt_action"; properties: BuiltInAiPromptActionEventProperties }

/** What someone did with a site intro card: its button, its ×, or "Hide tips". */
export const SITE_INTRO_ACTIONS = ["open", "close", "never"] as const

export type SiteIntroAction = (typeof SITE_INTRO_ACTIONS)[number]

export interface SiteIntroEventProperties {
  intro_id: SiteIntroId
  /** Which showing of this intro the card is, 1 or 2: whether a second one is worth it. */
  show_count: number
}

/**
 * A site intro card's events, built in the background, which owns the intro's record and
 * adds the sender tab's `site_domain`. A card stays until someone closes it, so dismissed
 * has no timeout.
 */
export type SiteIntroEvent =
  | { event: "site_intro_shown"; properties: SiteIntroEventProperties }
  | { event: "site_intro_clicked"; properties: SiteIntroEventProperties }
  | {
      event: "site_intro_dismissed"
      properties: SiteIntroEventProperties & { method: Exclude<SiteIntroAction, "open"> }
    }

/** The side panel's tools, as its rail lists them. */
export const SIDE_PANEL_ANALYTICS_TOOLS = ["chat", "translate", "review"] as const

export type SidePanelAnalyticsTool = (typeof SIDE_PANEL_ANALYTICS_TOOLS)[number]

/**
 * How a tool came up: its rail button, a keyboard shortcut that asked for it,
 * a question asked under a selection toolbar card, which Chat answers, or
 * annotation mode's Ask Chat, which opens Chat for the page's highlights.
 */
export const SIDE_PANEL_TOOL_OPEN_VIA = ["rail", "shortcut", "follow_up", "annotation"] as const

export type SidePanelToolOpenVia = (typeof SIDE_PANEL_TOOL_OPEN_VIA)[number]

/** Where a Start review that opens the website's review was clicked. */
export const REVIEW_START_SURFACES = ["side_panel_review", "chat_summary"] as const

export type ReviewStartSurface = (typeof REVIEW_START_SURFACES)[number]

/** The selection toolbar cards a question can be asked under: Translation, or a custom AI action. */
export const CHAT_FOLLOW_UP_CARDS = ["translation", "action"] as const

export type ChatFollowUpCard = (typeof CHAT_FOLLOW_UP_CARDS)[number]

/**
 * The side panel's events. Reviews happen on the website, which records the session
 * (`review_session_started`, from the `source` the link carries): the review events say how
 * people got there, and `due_count` is the cards due as the panel saw them.
 * `chat_follow_up_sent` and `chat_highlights_opened` are Chat's: a question asked under a selection
 * toolbar card, and Chat opened from annotation mode's pill.
 */
export type SidePanelAnalyticsEvent =
  | {
      event: "side_panel_tool_opened"
      /** `due_count` only on Review, for a signed-in user. */
      properties: { tool: SidePanelAnalyticsTool; via: SidePanelToolOpenVia; due_count?: number }
    }
  | {
      /** Chat's review summary was on screen; once a day per install. */
      event: "chat_review_summary_shown"
      properties: { due_count: number }
    }
  | {
      event: "review_start_clicked"
      properties: { surface: ReviewStartSurface; due_count: number }
    }
  | {
      /**
       * A question asked under a selection toolbar card went to Chat. `shown`: the side panel
       * showed it at once; in Firefox with the sidebar closed, the answer waits for it.
       */
      event: "chat_follow_up_sent"
      properties: { card: ChatFollowUpCard; action_id?: string; shown: boolean }
    }
  | {
      /**
       * Annotation mode's Ask Chat opened Chat for the page's highlights, `count` of them.
       * `shown` as for a follow-up.
       */
      event: "chat_highlights_opened"
      properties: { count: number; shown: boolean }
    }

/**
 * An extension experiment's two arms: `control` keeps things as they were, `test` is the
 * change. The extension assigns the arm itself, from the install ID; PostHog only reads it
 * from the events' `$feature/<experiment>`.
 */
export const EXPERIMENT_VARIANTS = ["control", "test"] as const

export type ExperimentVariant = (typeof EXPERIMENT_VARIANTS)[number]

/** Sent once per install and experiment, the first time the install sees its arm. */
export interface ExperimentExposedEventProperties {
  experiment: "subtitle-position"
  variant: ExperimentVariant
  /** Where PostHog's experiment reads the arm from; the same value as `variant`. */
  "$feature/subtitle-position": ExperimentVariant
}

/**
 * A day's use of YouTube subtitles in the subtitle-position experiment, counted on the
 * device and sent the day after (background/subtitle-position-experiment.ts).
 */
export const SUBTITLE_DAILY_STATS_COUNTS = [
  /** Seconds the video played with our subtitles on. */
  "watch_seconds",
  /** Words looked up from the subtitles. */
  "word_lookups",
  /** Notes saved from a subtitle lookup. */
  "notes_saved",
  /** Times the player's controls appeared, in either arm. */
  "control_shows",
  /** Times our subtitles moved because the controls appeared or went away. */
  "moves",
  /** Times someone dragged the subtitles somewhere else. */
  "drags",
  /** Times someone turned the subtitles off. */
  "turned_off",
  /** Times the video was paused and played again within 2 seconds: a missed click on a word. */
  "quick_pause_resume",
] as const

export type SubtitleDailyStatsCount = (typeof SUBTITLE_DAILY_STATS_COUNTS)[number]

export type SubtitleDailyStatsCounts = Record<SubtitleDailyStatsCount, number>

export interface SubtitleDailyStatsEventProperties extends SubtitleDailyStatsCounts {
  variant: ExperimentVariant
  "$feature/subtitle-position": ExperimentVariant
  /**
   * The day counted, `YYYY-MM-DD` in Asia/Shanghai like the daily `feature_used` throttle:
   * the event is sent a day or more later.
   */
  day: string
}
