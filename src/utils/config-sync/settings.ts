import type { z } from "zod"
import type { NamedRecord, RecordKind, RecordWriteResult, SyncFields, SyncJson } from "./format"
import type { Config } from "@/types/config/config"
import { LANGUAGE_TAGS } from "@read-frog/definitions"
import { dequal } from "dequal"
import { configSchema } from "@/types/config/config"
import { subtitlesPlatformSchema } from "@/types/config/subtitles"
import { DEFAULT_CONFIG } from "@/utils/constants/config"
import { DEFAULT_DIFFICULT_WORDS_SHORTCUT_KEY } from "@/utils/constants/difficult-words"
import { DEFAULT_ORIGINAL_SHORTCUT_KEY } from "@/utils/constants/manga"
import { DEFAULT_TRANSLATE_PROMPT_ID } from "@/utils/constants/prompt"
import {
  DEFAULT_ANNOTATION_MODE_SHORTCUT_KEY,
  DEFAULT_SELECTION_ANNOTATION_SHORTCUT_KEY,
  DEFAULT_SELECTION_SPEAK_SHORTCUT_KEY,
} from "@/utils/constants/selection"
import { DEFAULT_SIDE_PANEL_SHORTCUT_KEYS } from "@/utils/constants/side-panel-shortcuts"
import { isUnchosenSetting, PROVIDER_SETTINGS } from "./setting-defaults"

// The settings sync keeps in step, one record each: kind `setting`, the
// setting's id, and its value in the field `value`. A setting has no record in
// the cloud until a device sends a value its user chose, and the record holds
// the value itself, whatever any build's default is: putting a setting back to
// its default writes that default.
//
// An id is a name of the sync format. It never changes and never comes to
// mean another setting, though the config may move or rename what it holds:
// then only `path` here follows. A test holds every id.
//
// What stays on the device is not here: the Beta switches, where the
// floating button, the side content and the subtitles were dragged to, and
// what the other kinds keep out (`format.ts`). A test holds that every leaf of
// the config schema is synced or named as staying.

interface Setting {
  id: string
  /** Where the config keeps it, from its top-level part down. */
  path: readonly string[]
  /**
   * What a config that leaves the setting out reads as: the default key of an
   * optional shortcut, or null where no value is one (and null is then written
   * by leaving it out).
   */
  absent?: SyncJson
  /**
   * Set where a parse brings the stored value in step with other parts of the
   * config (the toolbar's lists, with the items there are): what lands may
   * read back as another value.
   */
  normalized?: boolean
  /**
   * For a setting that names something the config has to hold (the prompt in
   * use): what it is here while the cloud's value cannot be stored, which is
   * while it names one that is not here. The same on every device, where each
   * would otherwise keep what it had before, for good once the prompt is
   * deleted.
   */
  orElse?: SyncJson
}

function at(id: string, options: Partial<Omit<Setting, "id">> = {}): Setting {
  return { id, path: id.split("."), ...options }
}

const TOOLBAR_ORDER = "selectionToolbar.order"

/** The services the Translation Hub compares: a list of provider ids. */
const HUB_PROVIDERS_SETTING = "translationHub.selectedProviderIds"

const SETTINGS: readonly Setting[] = [
  at("language.sourceCode"),
  at("language.targetCode"),
  at("language.level"),

  at("pageTranslation.enabled"),
  at("pageTranslation.providerId"),
  at("pageTranslation.mode"),
  at("pageTranslation.modeShortcut"),
  at("pageTranslation.node.enabled"),
  at("pageTranslation.node.hotkey"),
  at("pageTranslation.node.shortcut"),
  at("pageTranslation.node.forceRetranslation"),
  at("pageTranslation.gestures.paragraph"),
  at("pageTranslation.gestures.page"),
  at("pageTranslation.page.range"),
  at("pageTranslation.page.translateTitle"),
  at("pageTranslation.page.autoTranslatePatterns"),
  at("pageTranslation.page.neverAutoTranslatePatterns"),
  at("pageTranslation.page.autoTranslateLanguages"),
  at("pageTranslation.page.shortcut"),
  at("pageTranslation.page.preload.margin"),
  at("pageTranslation.page.preload.threshold"),
  at("pageTranslation.page.minCharactersPerNode"),
  at("pageTranslation.page.minWordsPerNode"),
  at("pageTranslation.page.enableTargetLanguageSkip"),
  at("pageTranslation.page.skipLanguages"),
  at("pageTranslation.enableAIContentAware"),
  at("pageTranslation.customPromptsConfig.promptId", { orElse: DEFAULT_TRANSLATE_PROMPT_ID }),
  at("pageTranslation.requestQueueConfig.capacity"),
  at("pageTranslation.requestQueueConfig.rate"),
  at("pageTranslation.requestQueueConfig.timeoutMs"),
  at("pageTranslation.batchQueueConfig.maxCharactersPerBatch"),
  at("pageTranslation.batchQueueConfig.maxItemsPerBatch"),
  at("pageTranslation.translationNodeStyle.preset"),
  at("pageTranslation.translationNodeStyle.isCustom"),
  at("pageTranslation.translationNodeStyle.customCSS"),

  at("languageDetection.mode"),
  at("languageDetection.providerId", { absent: null }),

  at("tts.defaultVoice"),
  at("tts.rate"),
  at("tts.pitch"),
  at("tts.volume"),
  at("tts.useReadFrogVoice"),
  // One setting per language. A language tag that is renamed keeps the id it
  // had: it is then listed on its own, with its new path.
  ...LANGUAGE_TAGS.map((tag) => at(`tts.languageVoices.${tag}`)),

  at("floatingButton.enabled"),
  at("floatingButton.visible"),
  at("floatingButton.disabledFloatingButtonPatterns"),
  at("floatingButton.clickAction"),
  at("floatingButton.locked"),
  at("floatingButton.order"),
  at("floatingButton.unpinned"),

  at("selectionToolbar.enabled"),
  at("selectionToolbar.visible"),
  at("selectionToolbar.disabledSelectionToolbarPatterns"),
  at("selectionToolbar.opacity"),
  at("selectionToolbar.placement"),
  at("selectionToolbar.features.translate.enabled"),
  at("selectionToolbar.features.translate.providerId"),
  at("selectionToolbar.features.translate.shortcut"),
  at("selectionToolbar.features.speak.enabled"),
  at("selectionToolbar.features.speak.shortcut", { absent: DEFAULT_SELECTION_SPEAK_SHORTCUT_KEY }),
  at("selectionToolbar.annotation.enabled"),
  at("selectionToolbar.annotation.shortcut", {
    absent: DEFAULT_SELECTION_ANNOTATION_SHORTCUT_KEY,
  }),
  at("selectionToolbar.annotation.modeShortcut", { absent: DEFAULT_ANNOTATION_MODE_SHORTCUT_KEY }),
  at(TOOLBAR_ORDER, { normalized: true }),
  at("selectionToolbar.unpinned", { normalized: true }),
  at("selectionToolbar.noteSuggestion.enabled"),
  at("selectionToolbar.noteSuggestion.actionId"),
  at("selectionToolbar.noteSuggestion.providerId"),

  at("contextMenu.enabled"),
  at("customActions.enabled"),

  at("inputTranslation.enabled"),
  at("inputTranslation.providerId"),
  at("inputTranslation.fromLang"),
  at("inputTranslation.toLang"),
  at("inputTranslation.enableCycle"),
  at("inputTranslation.hotkey"),
  at("inputTranslation.shortcut"),
  at("inputTranslation.timeThreshold"),

  at("videoSubtitles.enabled"),
  // One setting per platform, as for the voices above.
  ...subtitlesPlatformSchema.options.map((platform) => at(`videoSubtitles.platforms.${platform}`)),
  at("videoSubtitles.toggleShortcut"),
  at("videoSubtitles.providerId"),
  at("videoSubtitles.style.displayMode"),
  at("videoSubtitles.style.translationPosition"),
  at("videoSubtitles.style.blurTranslation"),
  at("videoSubtitles.style.keepStillWhenControlsAppear"),
  at("videoSubtitles.style.main.fontFamily"),
  at("videoSubtitles.style.main.fontScale"),
  at("videoSubtitles.style.main.color"),
  at("videoSubtitles.style.main.fontWeight"),
  at("videoSubtitles.style.translation.fontFamily"),
  at("videoSubtitles.style.translation.fontScale"),
  at("videoSubtitles.style.translation.color"),
  at("videoSubtitles.style.translation.fontWeight"),
  at("videoSubtitles.style.container.backgroundOpacity"),
  at("videoSubtitles.style.customCSS"),
  at("videoSubtitles.skipLanguages"),
  at("videoSubtitles.preferTargetLanguageTrack"),
  at("videoSubtitles.aiSegmentation"),
  at("videoSubtitles.wordLookupActionId"),
  at("videoSubtitles.pauseOnHover"),
  at("videoSubtitles.requestQueueConfig.capacity"),
  at("videoSubtitles.requestQueueConfig.rate"),
  at("videoSubtitles.requestQueueConfig.timeoutMs"),
  at("videoSubtitles.batchQueueConfig.maxCharactersPerBatch"),
  at("videoSubtitles.batchQueueConfig.maxItemsPerBatch"),
  at("videoSubtitles.customPromptsConfig.promptId", { orElse: DEFAULT_TRANSLATE_PROMPT_ID }),

  at("siteControl.mode"),
  at("siteControl.blacklistPatterns"),
  at("siteControl.whitelistPatterns"),
  at("siteRules.disabledBuiltInRules"),

  at("uiLanguage"),
  at("theme"),

  at("translationHub.enabled"),
  at("translationHub.shortcut"),
  at(HUB_PROVIDERS_SETTING),
  at("translationHub.sourceCode"),
  at("translationHub.targetCode"),
  at("translationHub.promptId"),
  at("translationHub.noteSuggestion"),

  at("glossary.enabled"),
  at("difficultWords.enabled"),
  at("difficultWords.shortcut", { absent: DEFAULT_DIFFICULT_WORDS_SHORTCUT_KEY }),
  at("difficultWords.lookupActionId"),
  at("pdf.viewerButton"),
  at("fileTranslation.enabled"),
  at("manga.enabled"),
  at("manga.autoTranslatePatterns"),
  at("manga.originalShortcut", { absent: DEFAULT_ORIGINAL_SHORTCUT_KEY }),
  at("imageTranslation.enabled"),
  at("imageTranslation.buttonsVisible"),
  at("imageTranslation.buttonsHiddenPatterns"),
  at("siteIntros.enabled"),
  at("sidePanel.enabled"),
  at("sidePanel.followSelection"),
  at("sidePanel.shortcut", { absent: DEFAULT_SIDE_PANEL_SHORTCUT_KEYS.panel }),
  at("sidePanel.translateShortcut", { absent: DEFAULT_SIDE_PANEL_SHORTCUT_KEYS.translate }),
  at("chat.providerId"),
  at("chat.toolPermissions"),
  at("chat.webAccess"),
  at("chat.imageInput"),

  // Unlike the providers' API keys and request headers, which stay on the
  // device, the AnkiConnect address and key sync with the other settings.
  // Maimemo has no setting here: its connection is kept with the reader's
  // Read Frog account.
  at("connectedApps.anki.connected"),
  at("connectedApps.anki.url"),
  at("connectedApps.anki.secretKey", { absent: null }),
]

const SETTING_BY_ID: ReadonlyMap<string, Setting> = new Map(
  SETTINGS.map((setting) => [setting.id, setting]),
)

/** Every setting sync keeps in step, by id, with where the config keeps it. */
export const SYNCED_SETTING_PATHS: ReadonlyMap<string, readonly string[]> = new Map(
  SETTINGS.map((setting) => [setting.id, setting.path]),
)

const FIELD = "value"
const FIELDS = [FIELD] as const

function isObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value)
}

function getAt(source: unknown, path: readonly string[]): unknown {
  let value = source
  for (const key of path) {
    if (!isObject(value)) return undefined
    value = value[key]
  }
  return value
}

/** `source` with `value` at `path`; with no value, without the key. */
function setAt(source: unknown, path: readonly string[], value: unknown): unknown {
  const [key, ...rest] = path
  if (key === undefined) return value
  const next: Record<string, unknown> = { ...(isObject(source) ? source : {}) }
  const child = setAt(next[key], rest, value)
  if (child === undefined) delete next[key]
  else next[key] = child
  return next
}

function readSetting(config: Config, setting: Setting): SyncJson | undefined {
  const value = getAt(config, setting.path)
  if (value === undefined) return setting.absent
  return structuredClone(value) as SyncJson
}

/**
 * `config` with the setting at `value`, or null when this build cannot store
 * it. The config's own schema judges: the part that holds the setting is
 * parsed with the value in it, so what lands always passes that part's
 * schema, what it checks within the part included (a prompt selected has to
 * be among the part's prompts). What a setting names in another part, such as
 * a feature's provider, is checked nowhere here, as in `configSchema`. And
 * the value has to read back as given, unless the setting is one a parse
 * brings in step: a value a parse reads as another (an id of an older format,
 * say) is not what the cloud holds.
 */
function writeSetting(config: Config, setting: Setting, value: SyncJson): Config | null {
  const [part, ...rest] = setting.path as [keyof Config, ...string[]]
  const leftOut = value === null && setting.absent === null
  const schema = configSchema.shape[part] as z.ZodType
  const parsed = schema.safeParse(setAt(config[part], rest, leftOut ? undefined : value))
  if (!parsed.success) return null
  const written = { ...config, [part]: parsed.data }
  if (!setting.normalized && !dequal(readSetting(written, setting), value)) return null
  return setting.id === TOOLBAR_ORDER ? withActionsInToolbarOrder(written) : written
}

/**
 * The custom actions listed in the order the toolbar has them, as a drag in
 * the toolbar's menu leaves them (`reorderSelectionToolbarItems`): the list
 * reads in the toolbar's order wherever it is shown. The order of that list
 * is in no record, so this is nothing to send.
 */
function withActionsInToolbarOrder(config: Config): Config {
  const { order, customActions } = config.selectionToolbar
  const rank = new Map(order.map((id, index) => [id, index]))
  const rankOf = (id: string) => rank.get(id) ?? Number.MAX_SAFE_INTEGER
  const sorted = customActions.toSorted((a, b) => rankOf(a.id) - rankOf(b.id))
  return { ...config, selectionToolbar: { ...config.selectionToolbar, customActions: sorted } }
}

export const settingKind: RecordKind = {
  kind: "setting",
  read: (config) => {
    const records = new Map<string, SyncFields>()
    for (const setting of SETTINGS) {
      const value = readSetting(config, setting)
      records.set(setting.id, value === undefined ? {} : { [FIELD]: value })
    }
    return records
  },
  knownFields: () => FIELDS,
  isFixed: () => false,
  fixedIds: () => [],
  canRemove: () => false,
  names: (id, fields): NamedRecord[] => {
    const value = fields[FIELD]
    const providerIds =
      id === HUB_PROVIDERS_SETTING && Array.isArray(value)
        ? value
        : PROVIDER_SETTINGS.has(id)
          ? [value]
          : []
    return providerIds.flatMap((providerId) =>
      typeof providerId === "string" ? [{ kind: "provider", id: providerId }] : [],
    )
  },
  alwaysEditable: true,
  heldBackFields: (id) => {
    const orElse = SETTING_BY_ID.get(id)?.orElse
    return orElse === undefined ? undefined : { [FIELD]: orElse }
  },
  isSetting: true,
  isDefault: (id, _field, value) => isUnchosenSetting(id, value),
  defaultValue: (id) => {
    const setting = SETTING_BY_ID.get(id)
    return setting ? readSetting(DEFAULT_CONFIG, setting) : undefined
  },
  defaultFields: (id): SyncFields => {
    const value = settingKind.defaultValue(id, FIELD)
    return value === undefined ? {} : { [FIELD]: value }
  },
  unchosen: (id, _field, value) => isUnchosenSetting(id, value),
  // Brought in step with the toolbar's items at every parse, so a value here
  // that differs from the cloud's is not by itself the user's doing.
  notedOnly: (id) => SETTING_BY_ID.get(id)?.normalized === true,
  label: () => undefined,
  write: (config, records): RecordWriteResult => {
    const rejected: string[] = []
    let next = config
    for (const [id, fields] of records) {
      const setting = SETTING_BY_ID.get(id)
      if (!setting) {
        rejected.push(id)
        continue
      }
      // A record with no value says nothing of the setting: it stays.
      const value = fields?.[FIELD]
      if (value === undefined || dequal(readSetting(next, setting), value)) continue
      const written = writeSetting(next, setting, value)
      if (written) {
        next = written
        continue
      }
      rejected.push(id)
      if (setting.orElse !== undefined && !dequal(readSetting(next, setting), setting.orElse)) {
        next = writeSetting(next, setting, setting.orElse) ?? next
      }
    }
    return { config: next, rejected, removedKeys: {}, restoredKeys: [] }
  },
}
