import type { SyncJson } from "../format"
import type { Config } from "@/types/config/config"
import { LANGUAGE_TAGS } from "@read-frog/definitions"
import { getBuiltInAiProviderId } from "@read-frog/providers"
import { describe, expect, it } from "vitest"
import { configSchema } from "@/types/config/config"
import { subtitlesPlatformSchema } from "@/types/config/subtitles"
import { createDefaultTTSLanguageVoices } from "@/types/config/tts"
import { buildFreshDefaultConfig, DEFAULT_CONFIG } from "@/utils/constants/config"
import { BUILT_IN_ACTION_IDS } from "@/utils/constants/custom-action"
import { SELECTION_TOOLBAR_FEATURE_IDS } from "@/utils/constants/selection"
import { RECORD_KINDS } from "../format"
import { isUnchosenSetting, SETTING_DEFAULTS } from "../setting-defaults"
import { SYNCED_SETTING_PATHS } from "../settings"
import { customAction, defaultConfig } from "./harness"

// The values a device may hold of a setting though no user chose it
// (`setting-defaults.ts`): a device that never synced sends none of them, so
// a browser nobody set up never replaces what the user chose elsewhere.

const settings = RECORD_KINDS.find((recordKind) => recordKind.kind === "setting")!

function valuesOf(config: Config) {
  return new Map([...settings.read(config)].map(([id, fields]) => [id, fields.value]))
}

function chosenIn(config: Config): string[] {
  return [...valuesOf(config)]
    .filter(([id, value]) => !isUnchosenSetting(id, value))
    .map(([id]) => id)
}

const ids = [...SYNCED_SETTING_PATHS.keys()]
const perLanguage = (id: string) => id.startsWith("tts.languageVoices.")
const perPlatform = (id: string) => id.startsWith("videoSubtitles.platforms.")

describe("the values a setting has started with", () => {
  it("are listed for every setting but the ones kept per language or per platform", () => {
    expect(Object.keys(SETTING_DEFAULTS).sort()).toEqual(
      ids.filter((id) => !perLanguage(id) && !perPlatform(id)).sort(),
    )
  })

  // A default changed? Add the new value at the end of its list in
  // `SETTING_DEFAULTS`, and keep the ones before it: installs made before the
  // change still hold them.
  it("end with today's default", () => {
    const defaults = valuesOf(configSchema.parse(structuredClone(DEFAULT_CONFIG)))
    const last = Object.entries(SETTING_DEFAULTS).map(([id, values]) => [id, values.at(-1)])
    expect(Object.fromEntries(last)).toEqual(
      Object.fromEntries(Object.keys(SETTING_DEFAULTS).map((id) => [id, defaults.get(id)])),
    )
  })

  it("have no value twice", () => {
    const repeated = Object.entries(SETTING_DEFAULTS)
      .filter(
        ([, values]) => new Set(values.map((value) => JSON.stringify(value))).size < values.length,
      )
      .map(([id]) => id)
    expect(repeated).toEqual([])
  })
})

describe("a device nobody set up", () => {
  it("holds nothing a user chose, with the defaults", () => {
    expect(chosenIn(defaultConfig())).toEqual([])
  })

  it("holds nothing a user chose, as a fresh install starts", () => {
    expect(chosenIn(configSchema.parse(buildFreshDefaultConfig()))).toEqual([])
  })

  it("holds nothing a user chose, whichever language the guide set and whichever model it started on", () => {
    const config = configSchema.parse(buildFreshDefaultConfig())
    config.language.targetCode = "ja"
    const model = getBuiltInAiProviderId("some-model-of-another-build")
    config.pageTranslation.providerId = model
    config.inputTranslation.providerId = model
    config.videoSubtitles.providerId = model
    config.selectionToolbar.features.translate.providerId = model
    config.selectionToolbar.noteSuggestion.providerId = model
    expect(chosenIn(config)).toEqual([])
  })

  it("holds nothing a user chose with the voice of any language as its default voice", () => {
    const chosen = Object.entries(createDefaultTTSLanguageVoices())
      .filter(([language, voice]) => !isUnchosenSetting(`tts.languageVoices.${language}`, voice))
      .map(([language]) => language)
    expect(chosen).toEqual([])
    expect(LANGUAGE_TAGS.every((tag) => ids.includes(`tts.languageVoices.${tag}`))).toBe(true)
  })

  it("holds nothing a user chose with subtitles off on a platform, as an update from before v126 left them", () => {
    const platforms = subtitlesPlatformSchema.options
    const unchosenAt = (mode: string) =>
      platforms.filter((platform) =>
        isUnchosenSetting(`videoSubtitles.platforms.${platform}`, mode),
      )
    expect(unchosenAt("off")).toEqual(platforms)
    expect(unchosenAt("manual")).toEqual(platforms)
    expect(unchosenAt("auto")).toEqual([])
  })

  // New installs put the original on top. Installs from before kept the
  // translation on top, with no migration: each device keeps its own order.
  it("holds nothing a user chose with the translation on top or below, as installs from before and after the change started", () => {
    const id = "videoSubtitles.style.translationPosition"
    expect(isUnchosenSetting(id, "above")).toBe(true)
    expect(isUnchosenSetting(id, "below")).toBe(true)
  })
})

describe("a value the user chose", () => {
  it("is any value a setting never started with", () => {
    const chosen: Array<[string, SyncJson]> = [
      ["pageTranslation.mode", "translationOnly"],
      ["pageTranslation.page.autoTranslatePatterns", []],
      ["pageTranslation.page.autoTranslatePatterns", ["*.news.ycombinator.com", "example.com"]],
      ["pageTranslation.providerId", "openai-default"],
      ["languageDetection.mode", "llm"],
      ["tts.rate", 10],
      ["tts.languageVoices.en", "en-US-JennyNeural"],
      ["theme", "dark"],
      ["uiLanguage", "ja"],
      ["sidePanel.followSelection", true],
      ["siteControl.blacklistPatterns", ["example.com"]],
      ["selectionToolbar.unpinned", ["translate"]],
      ["translationHub.shortcut", "Alt+Shift+Y"],
    ]
    expect(chosen.filter(([id, value]) => isUnchosenSetting(id, value))).toEqual([])
  })

  it("is not a value of an id sync does not know", () => {
    expect(isUnchosenSetting("pageTranslation.somethingNew", true)).toBe(false)
  })
})

describe("the toolbar's order", () => {
  it("is one nobody chose only as a device starts: with any custom action, it is the user's", () => {
    const fresh = defaultConfig()
    expect(isUnchosenSetting("selectionToolbar.order", fresh.selectionToolbar.order)).toBe(true)

    const config = defaultConfig()
    config.selectionToolbar.customActions = [customAction("c1"), customAction("c2")]
    const withActions = configSchema.parse(config)
    expect(isUnchosenSetting("selectionToolbar.order", withActions.selectionToolbar.order)).toBe(
      false,
    )
  })

  // A parse gives a new built-in action a place in every stored order, after
  // the item before it in the default order; a new button of the toolbar's
  // own goes at the end. That order is then one nobody chose on every older
  // install, and need not be the order a new install starts with: whoever
  // adds one lists it in `SETTING_DEFAULTS` as a value the toolbar's order
  // has started with, then updates this list.
  it("starts with these items", () => {
    expect([...SELECTION_TOOLBAR_FEATURE_IDS, ...BUILT_IN_ACTION_IDS]).toEqual([
      "translate",
      "speak",
      "default-dictionary",
      "default-sentence-analysis",
      "default-sentence-analysis-with-words",
      "default-improve-writing",
    ])
  })
})
