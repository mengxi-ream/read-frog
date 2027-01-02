import type { LanguageTag, NoteSaveSurface } from "@read-frog/definitions"
import type { CaptureResult } from "posthog-js/dist/module.no-external"
import type {
  AnalyticsFailureReason,
  AnalyticsFeature,
  BuiltInAiPromptEvent,
  DifficultWordsLevelEvent,
  ExperimentExposedEvent,
  FeatureProviderAnalytics,
  FeatureUsedEventProperties,
  MangaAnalyticsEvent,
  SidePanelAnalyticsEvent,
  SiteIntroEvent,
  SurfaceByFeature,
  TranslationModeChangedEvent,
} from "@/types/analytics"
import { ImageTranslationKindSchema } from "@read-frog/api-contract"
import { languageTagSchema, NOTE_SAVE_SURFACES } from "@read-frog/definitions"
import { posthog } from "posthog-js/dist/module.no-external"
import { match } from "ts-pattern"
import { storage } from "#imports"
import { env } from "@/env"
import {
  AI_SEGMENTATION_USES,
  ANALYTICS_FAILURE_REASONS,
  ANALYTICS_FEATURE,
  ANALYTICS_FEATURES,
  BUILT_IN_AI_PROMPT_ACTIONS,
  BUILT_IN_AI_PROMPT_KINDS,
  BUILT_IN_AI_PROMPT_PRESENTATIONS,
  BUILT_IN_AI_PROMPT_TRIGGERS,
  BUILT_IN_AI_PROMPT_VARIANTS,
  CHAT_FOLLOW_UP_CARDS,
  DIFFICULT_WORDS_LEVEL_DISMISS_METHODS,
  NOTE_SAVE_PATHS,
  READ_ALOUD_LANGUAGE_SOURCES,
  REVIEW_START_SURFACES,
  SIDE_PANEL_ANALYTICS_TOOLS,
  SIDE_PANEL_TOOL_OPEN_VIA,
  TRANSLATION_MODE_SURFACES,
} from "@/types/analytics"
import { SAVE_DESTINATIONS, type SaveDestination } from "@/types/config/connected-apps"
import { translationModeSchema } from "@/types/config/translate"
import { normalizeFeatureProviderAnalytics } from "@/utils/analytics-provider"
import { readAndroidBrowserBrand } from "@/utils/browser-brand"
import {
  ANALYTICS_CHAT_REVIEW_SUMMARY_SHOWN_EVENT,
  ANALYTICS_ENABLED_STORAGE_KEY,
  ANALYTICS_FEATURE_USED_EVENT,
  ANALYTICS_INSTALL_ID_STORAGE_KEY,
  DEFAULT_ANALYTICS_ENABLED,
} from "@/utils/constants/analytics"
import { EXTENSION_VERSION } from "@/utils/constants/app"
import { getRandomUUID } from "@/utils/crypto-polyfill"
import { isVocabLang } from "@/utils/difficult-words/types"
import { createLogger, type Logger } from "@/utils/logging/logger"
import { getAnalyticsSiteDomain } from "@/utils/url"
import {
  createStorageFeatureUsageCache,
  getFeatureUsageDay,
  type FeatureUsageCache,
  type FeatureUsageCacheKey,
} from "./analytics-feature-cache"

const log = createLogger("background/analytics")

type BackgroundFeatureUsedEventProperties = FeatureUsedEventProperties & { site_domain?: string }

type FeatureSurfaceLists = { [F in AnalyticsFeature]: readonly SurfaceByFeature[F][] }

type UnlistedFeatureSurfaces<T extends FeatureSurfaceLists> = {
  [
    F in AnalyticsFeature as [Exclude<SurfaceByFeature[F], T[F][number]>] extends [never]
      ? never
      : F
  ]: Exclude<SurfaceByFeature[F], T[F][number]>
}

/**
 * `satisfies FeatureSurfaceLists` would only reject surfaces the types do not
 * allow. This also rejects a typed surface the list leaves out, which the
 * background would otherwise drop at runtime without any error.
 */
function listEveryFeatureSurface<const T extends FeatureSurfaceLists>(
  surfaces: T &
    (keyof UnlistedFeatureSurfaces<T> extends never
      ? unknown
      : { unlistedSurfaces: UnlistedFeatureSurfaces<T> }),
): T {
  return surfaces
}

const FEATURE_SURFACES = listEveryFeatureSurface({
  page_translation: [
    "popup",
    "floating_button",
    "context_menu",
    "page_auto",
    "shortcut",
    "touch_gesture",
  ],
  selection_translation: ["selection_toolbar", "context_menu", "shortcut"],
  custom_ai_action: [
    "selection_toolbar",
    "context_menu",
    "shortcut",
    "video_subtitles",
    "difficult_words",
    "translation_hub",
    "side_panel",
    "website",
  ],
  input_translation: ["input_translation"],
  translation_hub: ["translation_hub", "side_panel"],
  video_subtitles: ["video_subtitles", "video_subtitles_auto", "shortcut"],
  text_to_speech: [
    "selection_toolbar",
    "context_menu",
    "shortcut",
    "tts_settings",
    "translation_hub",
    "side_panel",
    "video_subtitles",
  ],
  note_suggestion: ["selection_toolbar", "translation_hub", "side_panel"],
  note_save: ["selection_toolbar", "video_subtitles", "translation_hub", "side_panel", "website"],
  glossary: ["page_translation", "video_subtitles", "selection_toolbar", "input_translation"],
  word_annotation: ["selection_toolbar", "shortcut", "annotation_mode", "website"],
  difficult_words: ["popup", "floating_button", "shortcut", "website"],
  chat: ["side_panel"],
  image_translation: ["picture_buttons", "context_menu", "floating_button", "popup", "shortcut"],
})

/** The tab a feature was used in, as reported by the message sender. */
export interface FeatureUsedEventTab {
  id?: number
  url?: string
}

/**
 * Features of which every event counts, as the steps of a funnel or as single
 * tries, and whose volume is bounded by deliberate user actions, so they bypass
 * the once-per-day-per-feature adoption throttle instead of losing their second
 * same-day event to it: a suggestion is shown once per popover session and
 * accepted at most once, note saves follow an explicit Save click, and a
 * picture is translated only when the reader asks for it.
 */
const FEATURES_BYPASSING_DAILY_FEATURE_CACHE = new Set<AnalyticsFeature>([
  ANALYTICS_FEATURE.NOTE_SAVE,
  ANALYTICS_FEATURE.NOTE_SUGGESTION,
  ANALYTICS_FEATURE.IMAGE_TRANSLATION,
])

/**
 * Custom actions and Chat keep the daily throttle per outcome and failure
 * reason rather than per feature: a day's first success would otherwise hide
 * every later failure, while one event per attempt would send a hostname for
 * every run.
 */
const FEATURES_THROTTLED_BY_OUTCOME = new Set<AnalyticsFeature>([
  ANALYTICS_FEATURE.CUSTOM_AI_ACTION,
  ANALYTICS_FEATURE.CHAT,
])

function getDailyFeatureCacheKey(
  properties: BackgroundFeatureUsedEventProperties,
): FeatureUsageCacheKey {
  if (!FEATURES_THROTTLED_BY_OUTCOME.has(properties.feature)) {
    return properties.feature
  }

  return properties.outcome === "failure"
    ? `${properties.feature}:failure:${properties.failure_reason ?? "unknown"}`
    : `${properties.feature}:success`
}

interface BackgroundAnalyticsClient {
  capture: (...args: Parameters<typeof posthog.capture>) => void
  init: (...args: Parameters<typeof posthog.init>) => void
  register: (...args: Parameters<typeof posthog.register>) => void
}

type LocalStorageKey = `local:${string}`

interface BackgroundAnalyticsRuntime {
  apiHost?: string
  apiKey?: string
  browserBrand?: string
  createDistinctId: () => string
  defaultAnalyticsEnabled: boolean
  distinctIdOverride?: string
  extensionVersion: string
  featureUsageCache?: FeatureUsageCache
  getCurrentDate: () => Date
  getStorageItem: (key: LocalStorageKey) => Promise<unknown>
  posthog: BackgroundAnalyticsClient
  setStorageItem: (key: LocalStorageKey, value: unknown) => Promise<void>
  warn: Logger["warn"]
}

const DEV_POSTHOG_TEST_UUID = "00000000-0000-0000-0000-000000000001"

function normalizeDistinctIdOverride(value: string | undefined): string | undefined {
  if (typeof value !== "string") {
    return undefined
  }

  const trimmed = value.trim()
  return trimmed.length > 0 ? trimmed : undefined
}

export function resolveDistinctIdOverride(
  explicitOverrideValue: string | undefined,
  isDev: boolean,
): string | undefined {
  const explicitOverride = normalizeDistinctIdOverride(explicitOverrideValue)
  if (explicitOverride) {
    return explicitOverride
  }

  return isDev ? DEV_POSTHOG_TEST_UUID : undefined
}

function createDefaultRuntime(): BackgroundAnalyticsRuntime {
  const getStorageItem = (key: LocalStorageKey) => storage.getItem(key)
  const setStorageItem = (key: LocalStorageKey, value: unknown) => storage.setItem(key, value)

  return {
    apiHost: env.WXT_POSTHOG_HOST,
    apiKey: env.WXT_POSTHOG_API_KEY,
    createDistinctId: () => getRandomUUID(),
    defaultAnalyticsEnabled: DEFAULT_ANALYTICS_ENABLED,
    distinctIdOverride: resolveDistinctIdOverride(env.WXT_POSTHOG_TEST_UUID, import.meta.env.DEV),
    browserBrand: readAndroidBrowserBrand(),
    extensionVersion: EXTENSION_VERSION,
    featureUsageCache: env.WXT_ANALYTICS_DAILY_FEATURE_CACHE_ENABLED
      ? createStorageFeatureUsageCache({
          getItem: getStorageItem,
          setItem: setStorageItem,
        })
      : undefined,
    getCurrentDate: () => new Date(),
    getStorageItem,
    posthog,
    setStorageItem,
    warn: log.warn,
  }
}

type AnalyticsCaptureProperties = Record<string, unknown>
const BLOCKED_ANALYTICS_PROPERTY_KEYS = new Set([
  "currenturl",
  "host",
  "pathname",
  "referrer",
  "referringdomain",
  "url",
  "href",
  "title",
  "rawuseragent",
  "device",
  "screenheight",
  "screenwidth",
  "viewportheight",
  "viewportwidth",
  "deviceid",
  "sessionid",
  "windowid",
  "pageviewid",
  "configdefaults",
  "libcustomapihost",
  "activefeatureflags",
  "enabledfeatureflags",
  "featureflagpayload",
  "featureflagpayloads",
  "authorization",
  "credential",
  "credentials",
  "secret",
  "password",
  "header",
  "headers",
  "baseurl",
  "providerconfig",
  "provideroptions",
  "prompt",
  "instructions",
  "input",
  "output",
  "text",
  "content",
  "selection",
  "html",
  "model",
  "modelid",
])

function normalizeAnalyticsPropertyKey(key: string): string {
  return key.replaceAll(/[$_\-\s]/g, "").toLowerCase()
}

/**
 * Kept although it says "model": its value is a Built-in AI catalog id, not a
 * user's own model name. Only normalizeFeatureProviderAnalytics writes it, only
 * on read-frog-built-in-ai events, and only after classifyBuiltInAiModel has
 * checked it as a catalog id. Every other key with "model" in it still goes.
 */
const BUILT_IN_AI_MODEL_PROPERTY = "built_in_ai_model" satisfies keyof FeatureProviderAnalytics

function isBlockedAnalyticsProperty(key: string, preserveRootToken: boolean): boolean {
  const normalizedKey = normalizeAnalyticsPropertyKey(key)

  if (preserveRootToken && key === "token") return false
  // An event's own property only, like the token: never in $set or nested.
  if (preserveRootToken && key === BUILT_IN_AI_MODEL_PROPERTY) return false
  if (BLOCKED_ANALYTICS_PROPERTY_KEYS.has(normalizedKey)) return true
  if (normalizedKey.startsWith("sdkdebug")) return true
  if (normalizedKey.startsWith("prevpageview") || normalizedKey.startsWith("previouspageview")) {
    return true
  }
  if (normalizedKey.startsWith("screen") || normalizedKey.startsWith("viewport")) return true
  if (
    ["url", "href", "host", "hostname", "pathname", "referrer", "title"].some((suffix) =>
      normalizedKey.endsWith(suffix),
    )
  ) {
    return true
  }
  if (
    normalizedKey.startsWith("initial") &&
    ["url", "host", "path", "referrer", "domain", "title"].some((part) =>
      normalizedKey.includes(part),
    )
  ) {
    return true
  }
  if (
    normalizedKey.endsWith("deviceid") ||
    normalizedKey.endsWith("sessionid") ||
    normalizedKey.endsWith("windowid") ||
    normalizedKey.endsWith("pageviewid")
  ) {
    return true
  }
  if (
    normalizedKey.endsWith("apikey") ||
    normalizedKey.endsWith("token") ||
    normalizedKey.includes("credential") ||
    normalizedKey.endsWith("secret") ||
    normalizedKey.endsWith("password") ||
    normalizedKey.endsWith("authorization") ||
    normalizedKey.endsWith("header") ||
    normalizedKey.endsWith("headers") ||
    normalizedKey.endsWith("providerconfig") ||
    normalizedKey.endsWith("provideroptions")
  ) {
    return true
  }
  if (
    normalizedKey.includes("instructions") ||
    normalizedKey.endsWith("prompt") ||
    normalizedKey.endsWith("prompttext") ||
    normalizedKey.endsWith("inputtext") ||
    normalizedKey.endsWith("outputtext") ||
    normalizedKey.endsWith("content") ||
    normalizedKey.endsWith("selection") ||
    normalizedKey.endsWith("html") ||
    normalizedKey.includes("model")
  ) {
    return true
  }

  return false
}

function sanitizeAnalyticsValue(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map(sanitizeAnalyticsValue)
  }
  if (typeof value !== "object" || value === null) {
    return value
  }

  return sanitizeAnalyticsProperties(value as AnalyticsCaptureProperties, false)
}

function sanitizeAnalyticsProperties(
  properties: AnalyticsCaptureProperties,
  preserveRootToken: boolean,
): AnalyticsCaptureProperties {
  const sanitizedProperties: AnalyticsCaptureProperties = {}

  for (const [key, value] of Object.entries(properties)) {
    if (isBlockedAnalyticsProperty(key, preserveRootToken)) continue
    sanitizedProperties[key] = sanitizeAnalyticsValue(value)
  }

  return sanitizedProperties
}

export function filterAnalyticsCaptureResult(data: CaptureResult): CaptureResult
export function filterAnalyticsCaptureResult(data: null): null
export function filterAnalyticsCaptureResult(data: CaptureResult | null): CaptureResult | null
export function filterAnalyticsCaptureResult(data: CaptureResult | null): CaptureResult | null {
  if (data === null) return null

  const filteredData = {
    ...data,
    properties: sanitizeAnalyticsProperties(data.properties ?? {}, true),
  }

  const mutableFilteredData = filteredData as CaptureResult & {
    $set?: AnalyticsCaptureProperties
    $set_once?: AnalyticsCaptureProperties
  }
  const captureData = data as CaptureResult & {
    $set?: AnalyticsCaptureProperties
    $set_once?: AnalyticsCaptureProperties
  }
  if (captureData.$set) {
    mutableFilteredData.$set = sanitizeAnalyticsProperties(captureData.$set, false)
  }
  if (captureData.$set_once) {
    mutableFilteredData.$set_once = sanitizeAnalyticsProperties(captureData.$set_once, false)
  }

  return mutableFilteredData
}

function isLanguageCode(value: unknown): value is LanguageTag {
  return languageTagSchema.safeParse(value).success
}

function isCharCount(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= 0
}

const FAILURE_REASONS: ReadonlySet<string> = new Set(ANALYTICS_FAILURE_REASONS)
const NOTE_SAVE_SURFACE_VALUES: ReadonlySet<string> = new Set(NOTE_SAVE_SURFACES)
const NOTE_SAVE_PATH_VALUES: ReadonlySet<string> = new Set(NOTE_SAVE_PATHS)
const SAVE_DESTINATION_VALUES: ReadonlySet<string> = new Set(SAVE_DESTINATIONS)

function isSaveDestination(value: unknown): value is SaveDestination {
  return typeof value === "string" && SAVE_DESTINATION_VALUES.has(value)
}

function isFailureReason(value: unknown): value is AnalyticsFailureReason {
  return typeof value === "string" && FAILURE_REASONS.has(value)
}

function isNoteSaveSurface(value: unknown): value is NoteSaveSurface {
  return typeof value === "string" && NOTE_SAVE_SURFACE_VALUES.has(value)
}

/** Pick only documented event fields, including for messages from older content scripts. */
function normalizeFeatureUsedEvent(
  properties: FeatureUsedEventProperties,
  tab?: FeatureUsedEventTab,
): BackgroundFeatureUsedEventProperties | null {
  const { feature } = properties
  if (!Object.hasOwn(FEATURE_SURFACES, feature)) return null
  if (
    feature === "note_suggestion" &&
    properties.action_id !== "suggestion_shown" &&
    properties.action_id !== "suggestion_accepted"
  ) {
    return null
  }
  if (!(FEATURE_SURFACES[feature] as readonly string[]).includes(properties.surface)) return null
  if (properties.outcome !== "success" && properties.outcome !== "failure") return null
  if (typeof properties.latency_ms !== "number" || !Number.isFinite(properties.latency_ms)) {
    return null
  }

  const common = {
    outcome: properties.outcome,
    latency_ms: properties.latency_ms,
    ...normalizeFeatureProviderAnalytics(
      properties.provider,
      properties.backend_kind,
      properties.built_in_ai_model,
    ),
    ...(properties.outcome === "failure" && isFailureReason(properties.failure_reason)
      ? { failure_reason: properties.failure_reason }
      : {}),
  }
  const siteDomain = getAnalyticsSiteDomain(tab?.url)
  const siteProperties = siteDomain ? { site_domain: siteDomain } : {}

  // Unknown steps (e.g. from a newer content script) fall through to null at
  // runtime, while a step added to the types without a branch fails to compile.
  return match(properties)
    .with({ feature: "page_translation" }, (event) => {
      if (!isLanguageCode(event.target_language)) return null
      if (!translationModeSchema.safeParse(event.translation_mode).success) return null
      return {
        ...common,
        ...siteProperties,
        feature: event.feature,
        surface: event.surface,
        target_language: event.target_language,
        translation_mode: event.translation_mode,
        ...(isLanguageCode(event.source_language)
          ? { source_language: event.source_language }
          : {}),
      }
    })
    .with({ feature: "selection_translation" }, (event) => {
      if (!isLanguageCode(event.target_language) || !isCharCount(event.char_count)) return null
      return {
        ...common,
        ...siteProperties,
        feature: event.feature,
        surface: event.surface,
        target_language: event.target_language,
        char_count: event.char_count,
      }
    })
    .with({ feature: "input_translation" }, (event) => {
      if (!isLanguageCode(event.target_language) || !isCharCount(event.char_count)) return null
      return {
        ...common,
        ...siteProperties,
        feature: event.feature,
        surface: event.surface,
        target_language: event.target_language,
        char_count: event.char_count,
      }
    })
    .with({ feature: "translation_hub" }, (event) => {
      if (!isLanguageCode(event.target_language) || !isCharCount(event.char_count)) return null
      return {
        ...common,
        ...siteProperties,
        feature: event.feature,
        surface: event.surface,
        target_language: event.target_language,
        char_count: event.char_count,
      }
    })
    .with({ feature: "video_subtitles" }, (event) => {
      if (!isLanguageCode(event.target_language)) return null
      if (!AI_SEGMENTATION_USES.includes(event.ai_segmentation)) return null
      return {
        ...common,
        ...siteProperties,
        feature: event.feature,
        surface: event.surface,
        target_language: event.target_language,
        ai_segmentation: event.ai_segmentation,
      }
    })
    .with({ feature: "difficult_words" }, (event) => {
      if (!isLanguageCode(event.target_language)) return null
      return {
        ...common,
        ...siteProperties,
        feature: event.feature,
        surface: event.surface,
        target_language: event.target_language,
      }
    })
    .with({ feature: "glossary" }, (event) => {
      if (!isLanguageCode(event.target_language)) return null
      return {
        ...common,
        ...siteProperties,
        feature: event.feature,
        surface: event.surface,
        target_language: event.target_language,
      }
    })
    .with({ feature: "custom_ai_action" }, (event) => {
      if (typeof event.action_id !== "string" || !event.action_id) return null
      return {
        ...common,
        ...siteProperties,
        feature: event.feature,
        surface: event.surface,
        action_id: event.action_id,
        ...(typeof event.action_name === "string" ? { action_name: event.action_name } : {}),
      }
    })
    .with({ feature: "note_suggestion", action_id: "suggestion_shown" }, (event) => ({
      ...common,
      ...siteProperties,
      feature: event.feature,
      surface: event.surface,
      action_id: event.action_id,
    }))
    .with({ feature: "note_suggestion", action_id: "suggestion_accepted" }, (event) => {
      if (typeof event.action_name !== "string") return null
      return {
        ...common,
        ...siteProperties,
        feature: event.feature,
        surface: event.surface,
        action_id: event.action_id,
        action_name: event.action_name,
      }
    })
    .with({ feature: "note_save", action_id: "save_requested" }, (event) => {
      if (
        !isNoteSaveSurface(event.save_source) ||
        !isCharCount(event.note_count) ||
        !isCharCount(event.edited_note_count) ||
        event.edited_note_count > event.note_count ||
        !isSaveDestination(event.destination)
      ) {
        return null
      }
      return {
        ...common,
        ...siteProperties,
        feature: event.feature,
        surface: event.surface,
        action_id: event.action_id,
        save_source: event.save_source,
        note_count: event.note_count,
        edited_note_count: event.edited_note_count,
        destination: event.destination,
      }
    })
    .with({ feature: "note_save", action_id: "save_completed" }, (event) => {
      if (
        !isNoteSaveSurface(event.save_source) ||
        !isCharCount(event.note_count) ||
        !NOTE_SAVE_PATH_VALUES.has(event.path) ||
        typeof event.is_guide !== "boolean" ||
        !isSaveDestination(event.destination)
      ) {
        return null
      }
      return {
        ...common,
        ...siteProperties,
        feature: event.feature,
        surface: event.surface,
        action_id: event.action_id,
        save_source: event.save_source,
        note_count: event.note_count,
        path: event.path,
        is_guide: event.is_guide,
        destination: event.destination,
        ...(event.duplicate === true && { duplicate: true as const }),
      }
    })
    .with({ feature: "word_annotation" }, (event) => {
      if (!isCharCount(event.char_count) || !isLanguageCode(event.target_language)) return null
      return {
        ...common,
        ...siteProperties,
        feature: event.feature,
        surface: event.surface,
        char_count: event.char_count,
        target_language: event.target_language,
      }
    })
    .with({ feature: "chat" }, (event) => {
      if (!isCharCount(event.step_count) || !isCharCount(event.tool_call_count)) return null
      return {
        ...common,
        ...siteProperties,
        feature: event.feature,
        surface: event.surface,
        step_count: event.step_count,
        tool_call_count: event.tool_call_count,
      }
    })
    .with({ feature: "image_translation" }, (event) => {
      const { translation_kind, target_language } = event
      if (!isOneOf(ImageTranslationKindSchema.options, translation_kind)) return null
      if (!isLanguageCode(target_language)) return null
      // Without the site: which pictures someone has translated is nobody else's to know.
      return {
        ...common,
        feature: event.feature,
        surface: event.surface,
        translation_kind,
        target_language,
      }
    })
    .with({ feature: "text_to_speech" }, (event) => ({
      ...common,
      ...siteProperties,
      feature: event.feature,
      surface: event.surface,
      ...(isOneOf(READ_ALOUD_LANGUAGE_SOURCES, event.language_source)
        ? { language_source: event.language_source }
        : {}),
      ...(isLanguageCode(event.speech_language) ? { speech_language: event.speech_language } : {}),
    }))
    .exhaustive(() => null)
}

function isOneOf<const T extends string>(values: readonly T[], value: unknown): value is T {
  return typeof value === "string" && (values as readonly string[]).includes(value)
}

/**
 * Picks only the documented fields of a Built-in AI prompt event, and drops one with a
 * value this version doesn't know, such as from a newer content script. `variant` is
 * optional: only an account in the quota-wall experiment sends one. `credit_pack` is kept
 * only when true: a prompt that offered no credit pack leaves it off.
 */
export function normalizeBuiltInAiPromptEvent(
  input: BuiltInAiPromptEvent,
): BuiltInAiPromptEvent | null {
  const { feature, kind, presentation, trigger, variant, credit_pack } = input.properties
  if (
    !isOneOf(ANALYTICS_FEATURES, feature) ||
    !isOneOf(BUILT_IN_AI_PROMPT_KINDS, kind) ||
    !isOneOf(BUILT_IN_AI_PROMPT_PRESENTATIONS, presentation) ||
    !isOneOf(BUILT_IN_AI_PROMPT_TRIGGERS, trigger) ||
    (variant !== undefined && !isOneOf(BUILT_IN_AI_PROMPT_VARIANTS, variant))
  ) {
    return null
  }
  const common = {
    feature,
    kind,
    presentation,
    trigger,
    ...(variant ? { variant } : {}),
    ...(credit_pack === true ? { credit_pack } : {}),
  }

  return match(input)
    .with({ event: "built_in_ai_prompt_shown" }, ({ event }) => ({ event, properties: common }))
    .with({ event: "built_in_ai_prompt_action" }, ({ event, properties }) => {
      if (!isOneOf(BUILT_IN_AI_PROMPT_ACTIONS, properties.action)) return null
      return { event, properties: { ...common, action: properties.action } }
    })
    .otherwise(() => null)
}

function isCount(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= 0
}

/**
 * Picks only the documented fields of a side panel event, and drops one with a value this
 * version doesn't know. `due_count` goes only with Review, and `action_id` only with a follow-up
 * asked under an AI action's card, which must have one.
 */
export function normalizeSidePanelEvent(
  input: SidePanelAnalyticsEvent,
): SidePanelAnalyticsEvent | null {
  return match(input)
    .with({ event: "side_panel_tool_opened" }, ({ event, properties }) => {
      const { tool, via, due_count } = properties
      if (!isOneOf(SIDE_PANEL_ANALYTICS_TOOLS, tool) || !isOneOf(SIDE_PANEL_TOOL_OPEN_VIA, via)) {
        return null
      }
      if (due_count !== undefined && (tool !== "review" || !isCount(due_count))) return null
      return { event, properties: { tool, via, ...(due_count === undefined ? {} : { due_count }) } }
    })
    .with({ event: "chat_review_summary_shown" }, ({ event, properties }) =>
      isCount(properties.due_count)
        ? { event, properties: { due_count: properties.due_count } }
        : null,
    )
    .with({ event: "review_start_clicked" }, ({ event, properties }) =>
      isOneOf(REVIEW_START_SURFACES, properties.surface) && isCount(properties.due_count)
        ? { event, properties: { surface: properties.surface, due_count: properties.due_count } }
        : null,
    )
    .with({ event: "chat_follow_up_sent" }, ({ event, properties }) => {
      const { card, action_id, shown } = properties
      if (!isOneOf(CHAT_FOLLOW_UP_CARDS, card) || typeof shown !== "boolean") return null
      if (card === "action") {
        return typeof action_id === "string" && action_id
          ? { event, properties: { card, action_id, shown } }
          : null
      }
      return action_id === undefined ? { event, properties: { card, shown } } : null
    })
    .with({ event: "chat_highlights_opened" }, ({ event, properties }) =>
      isCount(properties.count) && typeof properties.shown === "boolean"
        ? { event, properties: { count: properties.count, shown: properties.shown } }
        : null,
    )
    .otherwise(() => null)
}

/**
 * Picks only the documented fields of a level picker event, and drops one with a language or
 * a method this version doesn't know.
 */
export function normalizeDifficultWordsLevelEvent(
  input: DifficultWordsLevelEvent,
): DifficultWordsLevelEvent | null {
  const { lang } = input.properties
  if (!isVocabLang(lang)) return null

  return match(input)
    .with(
      { event: "difficult_words_level_shown" },
      { event: "difficult_words_level_picked" },
      ({ event }) => ({ event, properties: { lang } }),
    )
    .with({ event: "difficult_words_level_dismissed" }, ({ event, properties: { method } }) =>
      isOneOf(DIFFICULT_WORDS_LEVEL_DISMISS_METHODS, method)
        ? { event, properties: { lang, method } }
        : null,
    )
    .otherwise(() => null)
}

/** Picks only the documented fields, and drops a mode or a surface this version doesn't know. */
export function normalizeTranslationModeChangedEvent({
  event,
  properties: { translation_mode, surface },
}: TranslationModeChangedEvent): TranslationModeChangedEvent | null {
  if (!translationModeSchema.safeParse(translation_mode).success) return null
  if (!isOneOf(TRANSLATION_MODE_SURFACES, surface)) return null
  return { event, properties: { translation_mode, surface } }
}

/** The day Chat's review summary was last counted as shown, in the daily throttle's days. */
const CHAT_REVIEW_SUMMARY_SHOWN_DAY_KEY = "local:analyticsChatReviewSummaryShownDay"

export function createBackgroundAnalytics(
  runtime: BackgroundAnalyticsRuntime = createDefaultRuntime(),
) {
  let clientPromise: Promise<BackgroundAnalyticsClient | null> | null = null
  let missingConfigWarned = false
  const featureCaptureQueues = new Map<AnalyticsFeature, Promise<void>>()
  let chatReviewSummaryCaptureQueue: Promise<void> = Promise.resolve()

  async function isAnalyticsEnabled(): Promise<boolean> {
    const enabled = await runtime.getStorageItem(`local:${ANALYTICS_ENABLED_STORAGE_KEY}`)
    return typeof enabled === "boolean" ? enabled : runtime.defaultAnalyticsEnabled
  }

  async function getAnalyticsInstallId(): Promise<string> {
    const distinctIdOverride = normalizeDistinctIdOverride(runtime.distinctIdOverride)
    if (distinctIdOverride) {
      return distinctIdOverride
    }

    const storageKey = `local:${ANALYTICS_INSTALL_ID_STORAGE_KEY}`
    const existingId = await runtime.getStorageItem(storageKey)

    if (typeof existingId === "string" && existingId.length > 0) {
      return existingId
    }

    const nextId = runtime.createDistinctId()
    await runtime.setStorageItem(storageKey, nextId)
    return nextId
  }

  async function getPostHogClient(): Promise<BackgroundAnalyticsClient | null> {
    const apiKey = runtime.apiKey
    const apiHost = runtime.apiHost

    if (!apiKey || !apiHost) {
      if (!missingConfigWarned) {
        missingConfigWarned = true
        runtime.warn(
          "PostHog is disabled because WXT_POSTHOG_API_KEY or WXT_POSTHOG_HOST is missing",
        )
      }
      return null
    }

    if (!clientPromise) {
      clientPromise = (async () => {
        const distinctId = await getAnalyticsInstallId()

        runtime.posthog.init(apiKey, {
          before_send: filterAnalyticsCaptureResult,
          api_host: apiHost,
          autocapture: false,
          save_campaign_params: false,
          save_referrer: false,
          capture_pageview: false,
          capture_pageleave: false,
          disable_external_dependency_loading: true,
          disable_session_recording: true,
          advanced_disable_flags: true,
          person_profiles: "never",
          persistence: "memory",
          respect_dnt: true,
          bootstrap: {
            distinctID: distinctId,
          },
        })

        runtime.posthog.register({
          extension_version: runtime.extensionVersion,
          ...(runtime.browserBrand && { browser_brand: runtime.browserBrand }),
        })

        return runtime.posthog
      })()
    }

    return clientPromise
  }

  async function captureFeatureUsedEvent(
    properties: BackgroundFeatureUsedEventProperties,
  ): Promise<boolean> {
    try {
      const client = await getPostHogClient()
      if (!client) {
        return false
      }

      client.capture(ANALYTICS_FEATURE_USED_EVENT, properties)
      return true
    } catch (error) {
      runtime.warn(`Failed to capture ${ANALYTICS_FEATURE_USED_EVENT} in background`, { error })
      return false
    }
  }

  async function runFeatureCaptureSerially(
    feature: AnalyticsFeature,
    capture: () => Promise<void>,
  ): Promise<void> {
    const previousCapture = featureCaptureQueues.get(feature) ?? Promise.resolve()
    const currentCapture = previousCapture.catch(() => undefined).then(capture)
    featureCaptureQueues.set(feature, currentCapture)

    try {
      await currentCapture
    } finally {
      if (featureCaptureQueues.get(feature) === currentCapture) {
        featureCaptureQueues.delete(feature)
      }
    }
  }

  /**
   * The daily throttle: `capture` runs unless one under `cacheKey` went out today. A build
   * without the cache runs it every time.
   */
  async function captureOnceADay(
    feature: AnalyticsFeature,
    cacheKey: FeatureUsageCacheKey,
    capture: () => Promise<boolean>,
  ): Promise<void> {
    const { featureUsageCache } = runtime
    if (!featureUsageCache) {
      await capture()
      return
    }

    await runFeatureCaptureSerially(feature, async () => {
      const currentDay = getFeatureUsageDay(runtime.getCurrentDate())
      let lastReportedDay: string | undefined

      try {
        lastReportedDay = await featureUsageCache.getLastReportedDay(cacheKey)
      } catch (error) {
        runtime.warn("Failed to read the daily feature usage cache", { error })
      }

      if (lastReportedDay === currentDay) {
        return
      }

      if (!(await capture())) {
        return
      }

      try {
        await featureUsageCache.setLastReportedDay(cacheKey, currentDay)
      } catch (error) {
        runtime.warn("Failed to write the daily feature usage cache", { error })
      }
    })
  }

  /**
   * Single entry point for `feature_used`. Callers report values they observed;
   * the background validates them and adds the sender tab's hostname, except to
   * a picture's translation, which must go without (`normalizeFeatureUsedEvent`).
   */
  async function captureFeatureUsedEventInBackground(
    properties: FeatureUsedEventProperties,
    tab?: FeatureUsedEventTab,
  ): Promise<void> {
    if (!(await isAnalyticsEnabled())) {
      return
    }

    const normalizedProperties = normalizeFeatureUsedEvent(properties, tab)
    if (!normalizedProperties) {
      runtime.warn("Dropped an incomplete feature_used event")
      return
    }

    // The once-per-day adoption throttle would drop their second same-day event.
    if (FEATURES_BYPASSING_DAILY_FEATURE_CACHE.has(normalizedProperties.feature)) {
      await captureFeatureUsedEvent(normalizedProperties)
      return
    }

    await captureOnceADay(
      normalizedProperties.feature,
      getDailyFeatureCacheKey(normalizedProperties),
      () => captureFeatureUsedEvent(normalizedProperties),
    )
  }

  /**
   * The Built-in AI prompt's two events. Each prompt is one wall someone hit, so unlike
   * `feature_used` there is no daily throttle: the count is the point. Off with the
   * rest of analytics.
   */
  async function captureBuiltInAiPromptEventInBackground(
    input: BuiltInAiPromptEvent,
  ): Promise<void> {
    if (!(await isAnalyticsEnabled())) {
      return
    }

    const normalized = normalizeBuiltInAiPromptEvent(input)
    if (!normalized) {
      runtime.warn("Dropped an incomplete Built-in AI prompt event")
      return
    }

    try {
      const client = await getPostHogClient()
      client?.capture(normalized.event, normalized.properties)
    } catch (error) {
      runtime.warn(`Failed to capture ${normalized.event} in background`, { error })
    }
  }

  /**
   * The side panel's events. Each tool opened, each Start review, each follow-up question sent
   * to Chat and each Ask Chat from annotation mode counts, like the Built-in AI prompt's. Chat's
   * review summary counts once a day (the daily throttle's day), as someone who saw it rather
   * than every time a new conversation shows it. Off with the rest of analytics.
   */
  async function captureSidePanelEventInBackground(input: SidePanelAnalyticsEvent): Promise<void> {
    if (!(await isAnalyticsEnabled())) {
      return
    }

    const normalized = normalizeSidePanelEvent(input)
    if (!normalized) {
      runtime.warn("Dropped an incomplete side panel event")
      return
    }

    if (normalized.event !== ANALYTICS_CHAT_REVIEW_SUMMARY_SHOWN_EVENT) {
      await captureEvent(normalized)
      return
    }

    // One at a time: two panels reporting together would both read the day before and both count.
    const current = chatReviewSummaryCaptureQueue
      .catch(() => undefined)
      .then(() => captureChatReviewSummaryOnceADay(normalized))
    chatReviewSummaryCaptureQueue = current
    await current
  }

  async function captureChatReviewSummaryOnceADay(event: SidePanelAnalyticsEvent): Promise<void> {
    const day = getFeatureUsageDay(runtime.getCurrentDate())
    try {
      if ((await runtime.getStorageItem(CHAT_REVIEW_SUMMARY_SHOWN_DAY_KEY)) === day) return
    } catch (error) {
      runtime.warn("Failed to read the day Chat's review summary was last counted", { error })
    }

    if (!(await captureEvent(event))) return

    try {
      await runtime.setStorageItem(CHAT_REVIEW_SUMMARY_SHOWN_DAY_KEY, day)
    } catch (error) {
      runtime.warn("Failed to keep the day Chat's review summary was counted", { error })
    }
  }

  /** Whether it went to PostHog. */
  async function captureEvent(
    event:
      | SidePanelAnalyticsEvent
      | DifficultWordsLevelEvent
      | ExperimentExposedEvent
      | TranslationModeChangedEvent,
  ): Promise<boolean> {
    try {
      const client = await getPostHogClient()
      if (!client) return false
      client.capture(event.event, event.properties)
      return true
    } catch (error) {
      runtime.warn(`Failed to capture ${event.event} in background`, { error })
      return false
    }
  }

  /**
   * The difficult-words level picker's events, each at most once a day for a language: a picker
   * left up comes up again on every page the tab loads. "Not learning" ends the asking, and may
   * come after closing it the same day, so it is counted apart. Off with the rest of analytics.
   */
  async function captureDifficultWordsLevelEventInBackground(
    input: DifficultWordsLevelEvent,
  ): Promise<void> {
    if (!(await isAnalyticsEnabled())) {
      return
    }

    const normalized = normalizeDifficultWordsLevelEvent(input)
    if (!normalized) {
      runtime.warn("Dropped an incomplete difficult-words level event")
      return
    }

    const { event, properties } = normalized
    const isNotLearning = "method" in properties && properties.method === "not_learning"
    await captureOnceADay(
      ANALYTICS_FEATURE.DIFFICULT_WORDS,
      `${ANALYTICS_FEATURE.DIFFICULT_WORDS}:${event}:${properties.lang}${isNotLearning ? ":not_learning" : ""}`,
      () => captureEvent(normalized),
    )
  }

  /**
   * An install's exposure to an experiment, off with the rest of analytics. Its caller decides
   * when one is due, and needs to know whether it went to PostHog.
   */
  async function captureExperimentExposedInBackground(
    event: ExperimentExposedEvent,
  ): Promise<boolean> {
    return (await isAnalyticsEnabled()) && (await captureEvent(event))
  }

  /**
   * A switch of page translation's mode, at most once a day to each mode: someone comparing the
   * two goes back and forth. Off with the rest of analytics.
   */
  async function captureTranslationModeChangedInBackground(
    input: TranslationModeChangedEvent,
  ): Promise<void> {
    if (!(await isAnalyticsEnabled())) {
      return
    }

    const normalized = normalizeTranslationModeChangedEvent(input)
    if (!normalized) {
      runtime.warn("Dropped an incomplete translation mode event")
      return
    }

    await captureOnceADay(
      ANALYTICS_FEATURE.PAGE_TRANSLATION,
      `${ANALYTICS_FEATURE.PAGE_TRANSLATION}:${normalized.event}:${normalized.properties.translation_mode}`,
      () => captureEvent(normalized),
    )
  }

  /**
   * A site intro card's events. Like the Built-in AI prompt's, every one counts: a card
   * shows at most twice per feature, so there is nothing to throttle. Off with the rest of
   * analytics; the card's rules don't depend on it (background/site-intro.ts).
   */
  async function captureSiteIntroEventInBackground(
    input: SiteIntroEvent,
    tab?: FeatureUsedEventTab,
  ): Promise<void> {
    if (!(await isAnalyticsEnabled())) {
      return
    }

    const siteDomain = getAnalyticsSiteDomain(tab?.url)
    try {
      const client = await getPostHogClient()
      client?.capture(input.event, {
        ...input.properties,
        ...(siteDomain ? { site_domain: siteDomain } : {}),
      })
    } catch (error) {
      runtime.warn(`Failed to capture ${input.event} in background`, { error })
    }
  }

  /** Manga translation's events: few, so none is throttled. Off with the rest of analytics. */
  async function captureMangaEventInBackground(
    input: MangaAnalyticsEvent,
    tab?: FeatureUsedEventTab,
  ): Promise<void> {
    if (!(await isAnalyticsEnabled())) {
      return
    }

    const siteDomain = getAnalyticsSiteDomain(tab?.url)
    try {
      const client = await getPostHogClient()
      client?.capture(input.event, {
        ...input.properties,
        ...(siteDomain ? { site_domain: siteDomain } : {}),
      })
    } catch (error) {
      runtime.warn(`Failed to capture ${input.event} in background`, { error })
    }
  }

  return {
    captureFeatureUsedEventInBackground,
    captureBuiltInAiPromptEventInBackground,
    captureSiteIntroEventInBackground,
    captureSidePanelEventInBackground,
    captureMangaEventInBackground,
    captureDifficultWordsLevelEventInBackground,
    captureExperimentExposedInBackground,
    captureTranslationModeChangedInBackground,
  }
}

const backgroundAnalytics = createBackgroundAnalytics()

export const {
  captureFeatureUsedEventInBackground,
  captureBuiltInAiPromptEventInBackground,
  captureSiteIntroEventInBackground,
  captureSidePanelEventInBackground,
  captureMangaEventInBackground,
  captureDifficultWordsLevelEventInBackground,
  captureExperimentExposedInBackground,
  captureTranslationModeChangedInBackground,
} = backgroundAnalytics
