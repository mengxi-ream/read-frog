import type { VocabLang } from "@read-frog/api-contract"
import type { LanguageTag, NoteSaveSurface } from "@read-frog/definitions"
import type { AllProviderTypes } from "@read-frog/providers"
import type { SaveDestination } from "@/types/config/connected-apps"
import type { TranslationMode } from "@/types/config/translate"
import type { ImageTranslationKind } from "@/utils/image-translation/contract"
import type { MangaAdaptation } from "@/utils/manga/protocol"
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
  /**
   * Text in a web page's pictures. Each try that ends sends one event, and never the site. A
   * translation the page still has is shown again without one.
   */
  IMAGE_TRANSLATION: "image_translation",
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
  /** The tools in the side panel, the browser's own or the one in the page: Translate and Chat. */
  SIDE_PANEL: "side_panel",
  VIDEO_SUBTITLES: "video_subtitles",
  VIDEO_SUBTITLES_AUTO: "video_subtitles_auto",
  PAGE_TRANSLATION: "page_translation",
  TTS_SETTINGS: "tts_settings",
  /** The selection toolbar's annotation mode: every selection annotates. */
  ANNOTATION_MODE: "annotation_mode",
  /** A click on a word marked as difficult. */
  DIFFICULT_WORDS: "difficult_words",
  /** The buttons on a picture. */
  PICTURE_BUTTONS: "picture_buttons",
  /** A page of readfrog.app, with a button or marks of its own (utils/page-tools.ts). */
  WEBSITE: "website",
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
  // Video subtitles: the video's own caption track could not be loaded.
  "no_subtitles",
  "video_not_found",
  "timeout",
  "track_load_failed",
  // Picture translation: a picture of a kind that isn't translated, the models refusing it, and
  // a site that keeps it from the extension.
  "unsupported",
  "refused",
  "unreadable",
  // The user closed the save dialog without saving or logging in.
  "dismissed",
  "unknown",
] as const

export type AnalyticsFailureReason = (typeof ANALYTICS_FAILURE_REASONS)[number]

/** How a Notebase save reached the server. */
export const NOTE_SAVE_PATHS = ["direct", "create_notebase", "after_login"] as const

export type NoteSavePath = (typeof NOTE_SAVE_PATHS)[number]

/** Whether AI segmentation is on, or the subtitles provider is no AI that could do it. */
export const AI_SEGMENTATION_USES = ["on", "off", "no_ai"] as const

export type AiSegmentationUse = (typeof AI_SEGMENTATION_USES)[number]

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
    | "translation_hub"
    | "side_panel"
    | "website"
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
  note_suggestion: "selection_toolbar" | "translation_hub" | "side_panel"
  note_save: "selection_toolbar" | "video_subtitles" | "translation_hub" | "side_panel" | "website"
  glossary: "page_translation" | "video_subtitles" | "selection_toolbar" | "input_translation"
  word_annotation: "selection_toolbar" | "shortcut" | "annotation_mode" | "website"
  difficult_words: "popup" | "floating_button" | "shortcut" | "website"
  chat: "side_panel"
  image_translation: "picture_buttons" | "context_menu" | "floating_button" | "popup" | "shortcut"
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
  video_subtitles: { target_language: LanguageTag; ai_segmentation: AiSegmentationUse }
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
        /**
         * Set for a save to an app that added no note but already had some; it
         * refused any others.
         */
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
  image_translation: { translation_kind: ImageTranslationKind; target_language: LanguageTag }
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
 * guest, `upgrade` for a spent pool, also on Ultra, whose prompt offers only the credit
 * pack.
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
  "buy_credit_pack",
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
  /** Only on a prompt that offered an AI credit pack. */
  credit_pack?: true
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
 * has no timeout. The manga button's hint goes by itself, and nothing is sent for that.
 */
export type SiteIntroEvent =
  | { event: "site_intro_shown"; properties: SiteIntroEventProperties }
  | { event: "site_intro_clicked"; properties: SiteIntroEventProperties }
  | {
      event: "site_intro_dismissed"
      properties: SiteIntroEventProperties & { method: Exclude<SiteIntroAction, "open"> }
    }

/**
 * Manga translation's events, built in the background. `manga_image_blocked`: a supported site
 * kept the extension from reading its pages, so its rule needs fixing. `status` is the HTTP status
 * the picture answered, or null when there was none to read. The background adds the sender tab's
 * `site_domain` to that one only. `manga_adaptation` may come from a site no rule names, and which
 * of those someone reads is theirs to know. `manga_rule_found_nothing`: pages were translated on a
 * supported site where its rule found none, so it needs fixing too; `rule_id` says which it is.
 */
export type MangaAnalyticsEvent =
  | { event: "manga_image_blocked"; properties: { rule_id: string; status: number | null } }
  | { event: "manga_adaptation"; properties: { result: MangaAdaptation } }
  | { event: "manga_rule_found_nothing"; properties: { rule_id: string } }

/**
 * An experiment's two arms: `control` keeps things as they were, `test` is the change. The
 * extension draws the arm; PostHog only reads it, from the exposure event.
 */
export const EXPERIMENT_VARIANTS = ["control", "test"] as const

export type ExperimentVariant = (typeof EXPERIMENT_VARIANTS)[number]

/** Sent once per install, the first time its arm is shown with analytics on. */
export interface ExperimentExposedEvent {
  event: "experiment_exposed"
  properties: {
    experiment: "popup-mode-switch"
    variant: ExperimentVariant
    /** Where PostHog's experiment looks for the arm; the same value as `variant`. */
    "$feature/popup-mode-switch": ExperimentVariant
  }
}

/** Where page translation can be switched between its modes. */
export const TRANSLATION_MODE_SURFACES = ["popup", "shortcut", "options"] as const

export type TranslationModeSurface = (typeof TRANSLATION_MODE_SURFACES)[number]

/** Someone switched page translation to `translation_mode`. */
export interface TranslationModeChangedEvent {
  event: "translation_mode_changed"
  properties: { translation_mode: TranslationMode; surface: TranslationModeSurface }
}

/** The side panel's tools, as its rail lists them. */
export const SIDE_PANEL_ANALYTICS_TOOLS = ["chat", "translate", "review"] as const

export type SidePanelAnalyticsTool = (typeof SIDE_PANEL_ANALYTICS_TOOLS)[number]

/**
 * How a tool came up: its rail button, a keyboard shortcut that asked for it,
 * a question asked under a selection toolbar card, which Chat answers,
 * annotation mode's Ask Chat, which opens Chat for the page's highlights, a
 * question a page of readfrog.app sent to Chat, or the options page, where Chat
 * is opened to change an AI action or make one.
 */
export const SIDE_PANEL_TOOL_OPEN_VIA = [
  "rail",
  "shortcut",
  "follow_up",
  "annotation",
  "website",
  "action_settings",
] as const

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
       * showed it at once; where no panel could open, the answer waits in Chat for it.
       */
      event: "chat_follow_up_sent"
      properties: { card: ChatFollowUpCard; action_id?: string; shown: boolean }
    }
  | {
      /**
       * Annotation mode's Ask Chat opened Chat for the page's highlights. `count` is the
       * annotations drawn on it: a page of readfrog.app can have more for Chat. `shown` as for a
       * follow-up.
       */
      event: "chat_highlights_opened"
      properties: { count: number; shown: boolean }
    }

/**
 * How the level picker was closed with no level: its ×, marking switched off while it was up, or
 * the reader saying they are not learning the language.
 */
export const DIFFICULT_WORDS_LEVEL_DISMISS_METHODS = ["close", "scan_off", "not_learning"] as const

export type DifficultWordsLevelDismissMethod =
  (typeof DIFFICULT_WORDS_LEVEL_DISMISS_METHODS)[number]

/**
 * The difficult-words level picker's events, `lang` being the language asked. The level
 * picked is not sent.
 */
export type DifficultWordsLevelEvent =
  | { event: "difficult_words_level_shown"; properties: { lang: VocabLang } }
  | { event: "difficult_words_level_picked"; properties: { lang: VocabLang } }
  | {
      event: "difficult_words_level_dismissed"
      properties: { lang: VocabLang; method: DifficultWordsLevelDismissMethod }
    }
