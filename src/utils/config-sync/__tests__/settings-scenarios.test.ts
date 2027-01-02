import type { SyncFormatContext } from "../changes"
import type { RecordKind, SyncFields } from "../format"
import type { Config } from "@/types/config/config"
import {
  CONFIG_SYNC_MAX_CHANGES,
  CONFIG_SYNC_PUSH_MAX_BYTES,
  configSyncJsonBytes,
} from "@read-frog/api-contract"
import { getBuiltInAiProviderId } from "@read-frog/providers"
import { dequal } from "dequal"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { configSchema } from "@/types/config/config"
import { migrate as migrateFallbackVoice } from "@/utils/config/migration-scripts/v144-to-v145"
import { migrate as migrateSidePanelOutOfBeta } from "@/utils/config/migration-scripts/v154-to-v155"
import { migrate as migrateSonnet } from "@/utils/config/migration-scripts/v160-to-v161"
import { migrate as migratePictureTool } from "@/utils/config/migration-scripts/v162-to-v163"
import { migrate as migrateAiSegmentation } from "@/utils/config/migration-scripts/v167-to-v168"
import { parseConfig } from "@/utils/config/repair"
import { buildFreshDefaultConfig } from "@/utils/constants/config"
import { BUILT_IN_PAGE_TRANSLATE_PROMPT_IDS } from "@/utils/constants/prompt"
import { getFrogClickAction } from "@/utils/floating-button-tools"
import { reorderSelectionToolbarItems } from "@/utils/selection-toolbar-items"
import {
  DEFAULT_FORMAT_CONTEXT,
  isLockedRecord,
  kindsNewHere,
  lockedRecordKeys,
  takeUpNewKinds,
} from "../changes"
import { CONFIG_SYNC_FORMAT } from "../constants"
import {
  accountOf,
  compatibleProvider,
  customAction,
  defaultConfig,
  Device,
  FakeClock,
  FakeCloud,
  findAction,
  findProvider,
  settle,
} from "./harness"
import { SETTING_IDS } from "./setting-ids"
import {
  chosenValuesOf,
  cloudSetting,
  everySettingChosen,
  pushedChanges,
  pushedKeys,
  recordsOf,
  setSetting,
  settingKind,
  settingOf,
  settingsOf,
  THREE_KINDS_BUILD,
} from "./settings-harness"

// The settings, and the kinds that came with them, on devices that share one
// in-memory cloud. Every device runs the real engine on its own storage.

let clock: FakeClock
let cloud: FakeCloud

beforeEach(() => {
  clock = new FakeClock()
  cloud = new FakeCloud(clock)
})

/** A browser used before it ever synced: what it holds, nothing noted. */
function usedBefore(
  name: string,
  change: (config: Config) => void,
  options: ConstructorParameters<typeof Device>[2] = {},
) {
  const device = new Device(name, cloud, options)
  device.writeUnnoted(change, { touch: true })
  return device
}

async function set(device: Device, id: string, value: unknown) {
  await device.edit((config) => setSetting(config, id, value))
}

/** The config as stored passes its schema with nothing to repair. */
function expectSound(device: Device) {
  const { repairs } = parseConfig(structuredClone(device.config))
  expect({ device: device.name, repairs }).toEqual({ device: device.name, repairs: [] })
}

describe("a setting", () => {
  it("reaches the other device, and only its record goes up", async () => {
    const a = new Device("A", cloud)
    const b = new Device("B", cloud)
    await settle(a, b)

    await set(a, "pageTranslation.mode", "translationOnly")
    const since = a.server().requests.length
    await settle(a, b)

    expect(pushedKeys(a, since)).toEqual(["setting/pageTranslation.mode"])
    expect(b.config.pageTranslation.mode).toBe("translationOnly")
    expect(cloudSetting(a, "pageTranslation.mode")).toBe("translationOnly")
  })

  it("keeps both changes when each device changes another setting of one section", async () => {
    const a = new Device("A", cloud)
    const b = new Device("B", cloud)
    await settle(a, b)

    await set(a, "pageTranslation.mode", "translationOnly")
    await set(b, "pageTranslation.page.range", "main")
    await set(b, "pageTranslation.page.minCharactersPerNode", 12)
    await settle(a, b)

    for (const device of [a, b]) {
      expect(device.config.pageTranslation.mode).toBe("translationOnly")
      expect(device.config.pageTranslation.page.range).toBe("main")
      expect(device.config.pageTranslation.page.minCharactersPerNode).toBe(12)
    }
  })

  it("keeps the later change when both devices change it", async () => {
    const a = new Device("A", cloud)
    const b = new Device("B", cloud)
    await settle(a, b)

    await set(a, "tts.rate", 10)
    await set(b, "tts.rate", -20)
    await settle(a, b)

    expect(a.config.tts.rate).toBe(-20)
    expect(b.config.tts.rate).toBe(-20)
  })

  it("is a list that goes whole: the later device's replaces the other's", async () => {
    const a = new Device("A", cloud)
    const b = new Device("B", cloud)
    await settle(a, b)

    await set(a, "siteControl.blacklistPatterns", ["a.example", "shared.example"])
    await set(b, "siteControl.blacklistPatterns", ["b.example"])
    await settle(a, b)

    expect(a.config.siteControl.blacklistPatterns).toEqual(["b.example"])
    expect(b.config.siteControl.blacklistPatterns).toEqual(["b.example"])
  })

  it("goes back to its default everywhere when one device puts it back", async () => {
    const a = new Device("A", cloud)
    const b = new Device("B", cloud)
    await set(a, "tts.rate", 10)
    await set(a, "pageTranslation.page.autoTranslatePatterns", ["example.com"])
    await settle(a, b)
    expect(b.config.tts.rate).toBe(10)

    const defaults = defaultConfig()
    await set(a, "tts.rate", defaults.tts.rate)
    await set(
      a,
      "pageTranslation.page.autoTranslatePatterns",
      defaults.pageTranslation.page.autoTranslatePatterns,
    )
    await settle(a, b)

    expect(b.config.tts.rate).toBe(defaults.tts.rate)
    expect(b.config.pageTranslation.page.autoTranslatePatterns).toEqual(
      defaults.pageTranslation.page.autoTranslatePatterns,
    )
    // The cloud holds the value itself, not "the default".
    expect(cloudSetting(a, "tts.rate")).toBe(defaults.tts.rate)
  })

  it("is carried with no value where it may have none", async () => {
    const a = new Device("A", cloud)
    const b = new Device("B", cloud)
    await set(a, "languageDetection.providerId", "openai-default")
    await set(a, "translationHub.selectedProviderIds", ["openai-default"])
    await set(a, "videoSubtitles.style.customCSS", ".subtitle { color: red }")
    await settle(a, b)
    expect(b.config.languageDetection.providerId).toBe("openai-default")
    expect(b.config.translationHub.selectedProviderIds).toEqual(["openai-default"])

    await a.edit((config) => {
      delete config.languageDetection.providerId
      config.translationHub.selectedProviderIds = null
      config.videoSubtitles.style.customCSS = null
    })
    await settle(a, b)

    expect(b.config.languageDetection.providerId).toBeUndefined()
    expect(b.config.translationHub.selectedProviderIds).toBeNull()
    expect(b.config.videoSubtitles.style.customCSS).toBeNull()
    expect(cloudSetting(a, "languageDetection.providerId")).toBeNull()
    expectSound(b)
  })

  it("is a shortcut: a new key, or none", async () => {
    const a = new Device("A", cloud)
    const b = new Device("B", cloud)
    await settle(a, b)

    await set(a, "pageTranslation.page.shortcut", "Alt+Shift+9")
    await set(a, "selectionToolbar.features.speak.shortcut", "")
    await settle(a, b)

    expect(b.config.pageTranslation.page.shortcut).toBe("Alt+Shift+9")
    expect(b.config.selectionToolbar.features.speak.shortcut).toBe("")
  })

  it("is the theme, the Read Frog voice and the side panel's follow switch like any other", async () => {
    const a = new Device("A", cloud)
    const b = new Device("B", cloud)
    await settle(a, b)

    await set(a, "theme", "dark")
    await set(a, "tts.useReadFrogVoice", true)
    await set(b, "sidePanel.followSelection", true)
    await settle(a, b)

    for (const device of [a, b]) {
      expect(device.config.theme).toBe("dark")
      expect(device.config.tts.useReadFrogVoice).toBe(true)
      expect(device.config.sidePanel.followSelection).toBe(true)
    }
  })

  it("is one per language and per platform: changing one leaves the others", async () => {
    const a = new Device("A", cloud)
    const b = new Device("B", cloud)
    await settle(a, b)

    await set(a, "tts.languageVoices.ja", "ja-JP-NanamiNeural")
    await set(b, "tts.languageVoices.fr", "fr-FR-DeniseNeural")
    await set(a, "videoSubtitles.platforms.youtube", "auto")
    await set(b, "videoSubtitles.platforms.netflix", "off")
    const since = a.server().requests.length
    await settle(a, b)

    expect(pushedKeys(a, since).sort()).toEqual([
      "setting/tts.languageVoices.fr",
      "setting/tts.languageVoices.ja",
      "setting/videoSubtitles.platforms.netflix",
      "setting/videoSubtitles.platforms.youtube",
    ])
    for (const device of [a, b]) {
      expect(device.config.tts.languageVoices.ja).toBe("ja-JP-NanamiNeural")
      expect(device.config.tts.languageVoices.fr).toBe("fr-FR-DeniseNeural")
      expect(device.config.videoSubtitles.platforms.youtube).toBe("auto")
      expect(device.config.videoSubtitles.platforms.netflix).toBe("off")
    }
  })

  it("stays on its device when it is one of those that do", async () => {
    const a = new Device("A", cloud)
    const b = new Device("B", cloud)
    await settle(a, b)

    await a.edit((config) => {
      config.floatingButton.position = 0.25
      config.floatingButton.side = "left"
      config.sideContent.width = 612
      config.videoSubtitles.position = { percent: 31, anchor: "top" }
      config.tts.rate = 7
    })
    const since = a.server().requests.length
    await settle(a, b)

    expect(pushedKeys(a, since)).toEqual(["setting/tts.rate"])
    const fresh = defaultConfig()
    expect(b.config.floatingButton.position).toBe(fresh.floatingButton.position)
    expect(b.config.floatingButton.side).toBe(fresh.floatingButton.side)
    expect(b.config.sideContent.width).toBe(fresh.sideContent.width)
    expect(b.config.videoSubtitles.position).toEqual(fresh.videoSubtitles.position)
    expect(a.config.sideContent.width).toBe(612)
  })
})

describe("a reset to the default config", () => {
  it("is a change like any other: the other device goes back to the defaults too", async () => {
    const a = new Device("A", cloud)
    const b = new Device("B", cloud)
    await a.edit((config) => {
      config.pageTranslation.mode = "translationOnly"
      config.tts.rate = 10
      config.siteControl.blacklistPatterns = ["example.com"]
      config.theme = "dark"
      config.pageTranslation.customPromptsConfig.patterns = [
        { id: "p1", name: "Mine", systemPrompt: "", prompt: "{{input}}" },
      ]
      config.pageTranslation.customPromptsConfig.promptId = "p1"
      config.siteRules.userRules = [{ id: "r1", matches: "example.com" }]
      config.selectionToolbar.customActions.push(customAction("x"))
    })
    await b.edit((config) => {
      config.sideContent.width = 612
    })
    await settle(a, b)
    expect(b.config.pageTranslation.customPromptsConfig.promptId).toBe("p1")

    // As the options page does it: the fresh defaults.
    await a.edit(() => configSchema.parse(buildFreshDefaultConfig()))
    await settle(a, b)

    const fresh = configSchema.parse(buildFreshDefaultConfig())
    for (const device of [a, b]) {
      expect(device.config.pageTranslation.mode).toBe(fresh.pageTranslation.mode)
      expect(device.config.tts.rate).toBe(fresh.tts.rate)
      expect(device.config.siteControl.blacklistPatterns).toEqual([])
      expect(device.config.theme).toBe(fresh.theme)
      expect(device.config.pageTranslation.customPromptsConfig).toEqual(
        fresh.pageTranslation.customPromptsConfig,
      )
      expect(device.config.siteRules.userRules).toEqual([])
      expect(device.actions()).toEqual([])
      expectSound(device)
    }
    // What stays on the device stays.
    expect(b.config.sideContent.width).toBe(612)
  })
})

describe("devices that never synced their settings", () => {
  it("sends nothing of a browser nobody set up", async () => {
    const a = new Device("A", cloud, { config: configSchema.parse(buildFreshDefaultConfig()) })
    await a.sync()
    expect(pushedKeys(a)).toEqual([])
    expect(a.server().records.size).toBe(0)
  })

  it("leaves each device what it started with where no user chose", async () => {
    const japanese = configSchema.parse(buildFreshDefaultConfig())
    japanese.language.targetCode = "ja"
    const older = defaultConfig()
    older.pageTranslation.providerId = getBuiltInAiProviderId("an-older-default-model")
    older.pageTranslation.page.range = "main"
    older.tts.languageVoices.en = "en-US-GuyNeural"
    older.videoSubtitles.platforms.youtube = "off"
    const a = new Device("A", cloud, { config: japanese })
    const b = new Device("B", cloud, { config: older })
    const before = [structuredClone(a.config), structuredClone(b.config)]

    await settle(a, b)

    expect(pushedKeys(a)).toEqual([])
    expect(a.config).toEqual(before[0])
    expect(b.config).toEqual(before[1])
  })

  it("gives a browser nobody set up what the user chose on the other", async () => {
    const a = usedBefore("A", (config) => {
      config.pageTranslation.mode = "translationOnly"
      config.language.targetCode = "fr"
      config.siteControl.blacklistPatterns = ["example.com"]
      config.pageTranslation.providerId = "openai-default"
    })
    const b = new Device("B", cloud, { config: configSchema.parse(buildFreshDefaultConfig()) })

    await settle(a, b)

    expect(b.config.pageTranslation.mode).toBe("translationOnly")
    expect(b.config.siteControl.blacklistPatterns).toEqual(["example.com"])
    expect(b.config.pageTranslation.providerId).toBe("openai-default")
    // The target language is one every install is given: neither is sent.
    expect(b.config.language.targetCode).toBe("zh-Hans")
    expect(a.config.language.targetCode).toBe("fr")
  })

  it("merges two devices set up differently: the later device's value where both chose", async () => {
    const a = usedBefore("A", (config) => {
      config.pageTranslation.mode = "translationOnly"
      config.tts.rate = 10
      config.siteControl.blacklistPatterns = ["a.example"]
    })
    const b = usedBefore("B", (config) => {
      config.tts.rate = -20
      config.siteControl.blacklistPatterns = ["b.example"]
      config.theme = "dark"
    })
    const before = structuredClone(a.config)

    await settle(a, b)

    for (const device of [a, b]) {
      // Only A chose it.
      expect(device.config.pageTranslation.mode).toBe("translationOnly")
      // Only B chose it.
      expect(device.config.theme).toBe("dark")
      // Both chose: B was changed last, and a list goes whole.
      expect(device.config.tts.rate).toBe(-20)
      expect(device.config.siteControl.blacklistPatterns).toEqual(["b.example"])
      expectSound(device)
    }
    // What A had is in its backups, taken before anything landed.
    expect(a.backups).toContainEqual(before)
    expect(a.backups[0]!.siteControl.blacklistPatterns).toEqual(["a.example"])

    const since = a.server().requests.length
    await settle(a, b)
    expect(pushedKeys(a, since)).toEqual([])
  })
})

describe("an update from the build that synced no settings", () => {
  function onOlderBuild(name: string, change: (config: Config) => void = () => {}) {
    return usedBefore(name, change, { context: THREE_KINDS_BUILD })
  }

  it("leaves a device still on the older build alone: nothing locked, nothing changed, nothing sent", async () => {
    const newer = new Device("Newer", cloud)
    const older = onOlderBuild("Older", (config) => {
      config.tts.rate = -20
      config.selectionToolbar.customActions.push(customAction("x", "Made on the older build"))
    })
    await settle(older, newer)
    await set(newer, "tts.rate", 10)
    await set(newer, "pageTranslation.mode", "translationOnly")
    await newer.edit((config) => {
      config.siteRules.userRules = [{ id: "r1", matches: "example.com" }]
      config.pageTranslation.customPromptsConfig.patterns = [
        { id: "p1", name: "Mine", systemPrompt: "", prompt: "{{input}}" },
      ]
      config.builtInAi.models = { "some-model": { reasoning: { chat: "high" } } }
    })
    await newer.sync()
    const before = structuredClone(older.config)
    const since = older.server().requests.length

    await settle(older, newer)

    expect(older.config).toEqual(before)
    expect(pushedKeys(older, since)).toEqual([])
    expect(
      Object.keys(older.state.base).filter((key) =>
        isLockedRecord(older.state, key, THREE_KINDS_BUILD),
      ),
    ).toEqual([])
    // And it still syncs what it knows, both ways.
    await older.edit((config) => {
      findAction(config, "x")!.name = "Renamed on the older build"
    })
    await settle(older, newer)
    expect(findAction(newer.config, "x")!.name).toBe("Renamed on the older build")
    expect(cloudSetting(newer, "tts.rate")).toBe(10)
    expect(newer.server().record("site_rule", "r1")!.deletedAt).toBeUndefined()
    expect(newer.server().record("prompt_page", "p1")!.deletedAt).toBeUndefined()
    expect(newer.server().record("builtin_ai_model", "some-model")!.deletedAt).toBeUndefined()
  })

  for (const first of ["A", "B"] as const) {
    it(`merges the settings by date whichever device is updated first (${first} first)`, async () => {
      const a = onOlderBuild("A", (config) => {
        config.pageTranslation.mode = "translationOnly"
        config.tts.rate = 10
        config.siteControl.blacklistPatterns = ["a.example"]
        config.selectionToolbar.customActions.push(customAction("x"))
      })
      const b = onOlderBuild("B", (config) => {
        config.tts.rate = -20
        config.siteControl.blacklistPatterns = ["b.example"]
        config.theme = "dark"
      })
      await settle(a, b)
      expect(a.config.tts.rate).toBe(10)
      expect(b.config.tts.rate).toBe(-20)
      const before = { A: structuredClone(a.config), B: structuredClone(b.config) }

      const [early, late] = first === "A" ? [a, b] : [b, a]
      early.restart()
      await settle(early, late)
      // The one still on the older build is as it was.
      expect(late.config).toEqual(before[late.name as "A" | "B"])
      late.restart()
      await settle(late, early)

      for (const device of [a, b]) {
        expect(device.config.pageTranslation.mode).toBe("translationOnly")
        expect(device.config.theme).toBe("dark")
        expect(device.config.tts.rate).toBe(-20)
        expect(device.config.siteControl.blacklistPatterns).toEqual(["b.example"])
        expect(findAction(device.config, "x")).toBeDefined()
        expectSound(device)
      }
      expect(a.backups).toContainEqual(before.A)

      const since = a.server().requests.length
      await settle(a, b)
      expect(pushedKeys(a, since)).toEqual([])
    })
  }

  it("takes the cloud's settings on a device nobody set up, and sends none", async () => {
    const a = new Device("A", cloud)
    await set(a, "tts.rate", 10)
    await set(a, "siteControl.blacklistPatterns", ["a.example"])
    const b = onOlderBuild("B")
    await settle(a, b)
    expect(b.config.tts.rate).toBe(0)

    b.restart()
    const since = b.server().requests.length
    await settle(b, a)

    expect(pushedKeys(b, since)).toEqual([])
    expect(b.config.tts.rate).toBe(10)
    expect(b.config.siteControl.blacklistPatterns).toEqual(["a.example"])
  })

  it("keeps the config in the backups once, before the merge, when the update counts first and syncs later", async () => {
    const a = new Device("A", cloud)
    await set(a, "siteControl.blacklistPatterns", ["a.example"])
    const b = onOlderBuild("B", (config) => {
      config.siteControl.blacklistPatterns = ["b.example", "more.example"]
    })
    // B's list is older than A's.
    await set(a, "siteControl.blacklistPatterns", ["a.example", "later.example"])
    await settle(a, b)
    // Not the config its first sync kept: the backups hold no copy of this one.
    b.writeUnnoted((config) => {
      config.sideContent.width = 612
    })
    const before = structuredClone(b.config)
    const backups = b.backups.length

    b.restart()
    // Google Drive brought something, say: a count with no sync.
    await b.engine.reconcile()
    expect(b.backups.slice(backups)).toEqual([before])
    await settle(b, a)

    expect(b.config.siteControl.blacklistPatterns).toEqual(["a.example", "later.example"])
    expect(b.backups.slice(backups)).toEqual([before])
  })

  it("keeps the config in the backups once, before the merge, when the update syncs with no count before", async () => {
    const a = new Device("A", cloud)
    await set(a, "siteControl.blacklistPatterns", ["a.example"])
    const b = onOlderBuild("B", (config) => {
      config.siteControl.blacklistPatterns = ["b.example", "more.example"]
    })
    // B's list is older than A's.
    await set(a, "siteControl.blacklistPatterns", ["a.example", "later.example"])
    await settle(a, b)
    // Not the config its first sync kept: the backups hold no copy of this one.
    b.writeUnnoted((config) => {
      config.sideContent.width = 612
    })
    const before = structuredClone(b.config)
    const backups = b.backups.length

    b.restart()
    // As the background does when it starts: a step that counts nothing.
    await b.engine.recover()
    expect(b.backups).toHaveLength(backups)
    await b.sync()

    expect(b.config.siteControl.blacklistPatterns).toEqual(["a.example", "later.example"])
    expect(b.backups.slice(backups)).toEqual([before])
    // The merged config is not kept as well, by this sync or the next ones.
    await b.sync()
    await b.sync()
    expect(b.backups.slice(backups)).toEqual([before])
  })

  it("keeps what the older build synced as it is: nothing of it goes up again", async () => {
    const a = onOlderBuild("A", (config) => {
      config.selectionToolbar.customActions.push(customAction("x"))
      config.providersConfig.push(compatibleProvider("mine", "Mine", "sk-secret"))
    })
    const b = onOlderBuild("B")
    await settle(a, b)
    await a.edit((config) => {
      findAction(config, "x")!.name = "Renamed, not sent yet"
    })

    a.restart()
    const since = a.server().requests.length
    await settle(a, b)

    // The change that was waiting, and the toolbar's order, which names the action.
    expect(pushedKeys(a, since).sort()).toEqual(["ai_action/x", "setting/selectionToolbar.order"])
    expect(findAction(b.config, "x")!.name).toBe("Renamed, not sent yet")
  })

  it("takes up no kind in a state that never recorded what its build knew", () => {
    const device = new Device("D", cloud)
    const state = device.state
    state.base = {
      "ai_action/x": { data: { name: "X" }, fieldTimes: {}, minFormat: 1, rev: 1 },
      "setting/tts.rate": { data: { value: 10 }, fieldTimes: {}, minFormat: 1, rev: 2 },
    }
    state.knownRev = 2
    state.knownFields = {}
    const before = structuredClone(state)

    takeUpNewKinds(state, { ...THREE_KINDS_BUILD, kinds: [] })
    takeUpNewKinds(state, THREE_KINDS_BUILD)

    expect(state).toEqual(before)
  })

  it("drops only the base of the kinds new to the build", () => {
    const device = new Device("D", cloud)
    const state = device.state
    state.base = {
      "ai_action/x": { data: { name: "X" }, fieldTimes: {}, minFormat: 1, rev: 1 },
      "setting/tts.rate": { data: { value: 10 }, fieldTimes: {}, minFormat: 1, rev: 2 },
      "site_rule/r1": { deleted: true, rev: 3, deletedAt: new Date(clock.now()).toISOString() },
      "kind_of_a_later_build/y": { data: {}, fieldTimes: {}, minFormat: 1, rev: 4 },
    }
    state.knownRev = 4
    state.knownFields = { ai_action: { "": ["name"] }, builtin_action: {}, provider: {} }

    takeUpNewKinds(state, DEFAULT_FORMAT_CONTEXT)

    expect(Object.keys(state.base).sort()).toEqual(["ai_action/x", "kind_of_a_later_build/y"])
    expect(state.knownRev).toBeNull()
    // Still new, until the count that keeps the config in the backups first.
    expect([...kindsNewHere(state, DEFAULT_FORMAT_CONTEXT)].sort()).toEqual([
      "builtin_ai_model",
      "prompt_page",
      "prompt_subtitle",
      "setting",
      "site_rule",
    ])
  })
})

describe("the fallback voice v145 moves off an English-only default", () => {
  // The build before v145, which reads the cloud's voice as it is.
  const BEFORE_V145: SyncFormatContext = { ...DEFAULT_FORMAT_CONTEXT, conversions: [] }

  function update(device: Device) {
    device.writeUnnoted((config) => migrateFallbackVoice(config))
    device.restart()
  }

  it("is sent by no device that updates", async () => {
    const a = new Device("A", cloud, { context: BEFORE_V145 })
    const b = new Device("B", cloud, { context: BEFORE_V145 })
    await settle(a, b)
    await set(a, "tts.defaultVoice", "en-US-DavisNeural")
    await settle(a, b)
    const since = b.server().requests.length

    update(b)
    await settle(b, a)

    expect(pushedKeys(b, since)).toEqual([])
    expect(b.config.tts.defaultVoice).toBe("en-US-AndrewMultilingualNeural")
    expect(a.config.tts.defaultVoice).toBe("en-US-DavisNeural")
    update(a)
    await settle(a, b)
    expect(pushedKeys(a, since)).toEqual([])
    expect(a.config.tts.defaultVoice).toBe("en-US-AndrewMultilingualNeural")
    expect(cloudSetting(a, "tts.defaultVoice")).toBe("en-US-DavisNeural")
  })

  it("stays where a user picked it on the new build, once the update was out", async () => {
    // After the conversion's releasedAt.
    clock.time = Date.parse("2026-12-09T00:00:00.000Z")
    const a = new Device("A", cloud)
    const b = new Device("B", cloud, { context: BEFORE_V145 })
    await settle(a, b)
    await set(a, "tts.defaultVoice", "en-US-GuyNeural")
    await settle(a, b)
    const since = b.server().requests.length

    update(b)
    await settle(b, a)

    expect(pushedKeys(b, since)).toEqual([])
    expect(b.config.tts.defaultVoice).toBe("en-US-GuyNeural")
  })
})

describe("the click on the frog, which v155 leaves doing what it did", () => {
  // Installs from before 2026-02-21 hold "panel", the default then, and a click opened the panel
  // only with its beta on (a switch each device keeps to itself). v155 gives a device with the
  // beta off "translate", what its click did; the default is "panel" again for new installs.
  const CLICK = "floatingButton.clickAction"

  // The build before v155, which counts no change by the migration's conversion.
  const BEFORE_V155: SyncFormatContext = {
    ...DEFAULT_FORMAT_CONTEXT,
    conversions: DEFAULT_FORMAT_CONTEXT.conversions.filter(
      (conversion) => conversion.deviceMigration !== "v155-frog-click",
    ),
  }

  /** A device on the build before v155, its frog's click set to `clickAction`. */
  function before(name: string, clickAction: "panel" | "translate") {
    const config = defaultConfig()
    config.floatingButton.clickAction = clickAction
    return new Device(name, cloud, { config, context: BEFORE_V155 })
  }

  function update(device: Device, { sidePanelBeta }: { sidePanelBeta: boolean }) {
    device.writeUnnoted((config) =>
      migrateSidePanelOutOfBeta({
        ...config,
        betaExperience: { ...config.betaExperience, sidePanel: sidePanelBeta },
      }),
    )
    device.restart()
  }

  it("is the same on every device of an old account after the update, and nothing is sent", async () => {
    const a = before("A", "panel")
    const b = before("B", "panel")
    const c = before("C", "translate")
    await settle(a, b, c)
    const since = a.server().requests.length

    update(a, { sidePanelBeta: false })
    update(b, { sidePanelBeta: true })
    update(c, { sidePanelBeta: false })
    await settle(a, b, c)

    expect(pushedKeys(a, since)).toEqual([])
    expect(cloudSetting(a, CLICK)).toBeUndefined()
    // A translated and B opened the panel before; C had the default after 2026-02-21.
    expect(a.config.floatingButton.clickAction).toBe("translate")
    expect(b.config.floatingButton.clickAction).toBe("panel")
    expect(c.config.floatingButton.clickAction).toBe("translate")
  })

  it("keeps the panel a user picked on one device, when another device with the beta off updates", async () => {
    const a = before("A", "translate")
    const b = before("B", "translate")
    await settle(a, b)
    // A has the side panel beta on, and the user has the frog open it.
    await set(a, CLICK, "panel")
    await settle(a, b)
    expect(b.config.floatingButton.clickAction).toBe("panel")
    const since = b.server().requests.length

    update(b, { sidePanelBeta: false })
    await settle(b, a)

    expect(pushedKeys(b, since)).toEqual([])
    expect(cloudSetting(a, CLICK)).toBe("panel")
    expect(a.config.floatingButton.clickAction).toBe("panel")
    // B takes the user's pick back: the account says "panel", and B's beta no longer decides.
    expect(b.config.floatingButton.clickAction).toBe("panel")
    update(a, { sidePanelBeta: true })
    await settle(a, b)
    expect(pushedKeys(a, since)).toEqual([])
    expect(a.config.floatingButton.clickAction).toBe("panel")
  })

  it("keeps that pick too when the device with the beta off changed another setting since", async () => {
    const a = before("A", "translate")
    const b = before("B", "translate")
    await settle(a, b)
    await set(a, CLICK, "panel")
    await settle(a, b)
    // B's last change of a synced part is now later than the user's pick on A.
    clock.advance(60_000)
    await set(b, "tts.rate", 10)
    await settle(a, b)
    const since = b.server().requests.length

    update(b, { sidePanelBeta: false })
    await settle(b, a)

    expect(pushedKeys(b, since)).toEqual([])
    expect(cloudSetting(a, CLICK)).toBe("panel")
    expect(a.config.floatingButton.clickAction).toBe("panel")
    expect(b.config.floatingButton.clickAction).toBe("panel")
  })

  it("sends a translate the user picks later on that device while the sync beta is off", async () => {
    const a = before("A", "translate")
    const b = before("B", "translate")
    await settle(a, b)
    await set(a, CLICK, "panel")
    await settle(a, b)
    update(b, { sidePanelBeta: false })
    await settle(b, a)
    expect(b.config.floatingButton.clickAction).toBe("panel")
    const since = b.server().requests.length

    // Nothing notes the pick: the beta is off. Turning it back on counts it.
    b.writeUnnoted(
      (config) => {
        config.floatingButton.clickAction = "translate"
      },
      { touch: true },
    )
    await b.turnBetaOn()
    await settle(b, a)

    expect(pushedKeys(b, since)).toEqual([`setting/${CLICK}`])
    expect(cloudSetting(a, CLICK)).toBe("translate")
    expect(a.config.floatingButton.clickAction).toBe("translate")
    expect(b.config.floatingButton.clickAction).toBe("translate")
  })

  // A known limit (SYNC.md): at the first count, nothing tells the migration's "translate" from
  // one the user picked while nothing noted it.
  it("takes a translate picked with the sync beta off before the first count for the migration's", async () => {
    const a = before("A", "translate")
    const b = before("B", "translate")
    await settle(a, b)
    await set(a, CLICK, "panel")
    await settle(a, b)
    const since = b.server().requests.length

    b.writeUnnoted(
      (config) => {
        config.floatingButton.clickAction = "translate"
      },
      { touch: true },
    )
    update(b, { sidePanelBeta: true })
    await b.turnBetaOn()
    await settle(b, a)

    expect(pushedKeys(b, since)).toEqual([])
    expect(b.config.floatingButton.clickAction).toBe("panel")
    expect(cloudSetting(a, CLICK)).toBe("panel")
  })

  it("opens the panel on a Firefox device the user's pick of the panel reaches", async () => {
    const a = before("A", "translate")
    const b = before("B", "translate")
    await settle(a, b)
    await set(a, CLICK, "panel")
    await settle(a, b)
    update(b, { sidePanelBeta: false })
    await settle(b, a)
    expect(b.config.floatingButton.clickAction).toBe("panel")

    // Firefox shows the panel in the page.
    vi.stubEnv("BROWSER", "firefox")
    try {
      expect(getFrogClickAction(b.config)).toBe("panel")
    } finally {
      vi.unstubAllEnvs()
    }
  })

  it("opens the panel on a new install, and leaves an old user's other device as it was", async () => {
    const old = before("Old", "panel")
    await settle(old)
    update(old, { sidePanelBeta: false })
    const fresh = new Device("New", cloud, {
      config: configSchema.parse(buildFreshDefaultConfig()),
    })
    const since = old.server().requests.length

    await settle(old, fresh)

    expect(pushedKeys(old, since)).toEqual([])
    expect(fresh.config.floatingButton.clickAction).toBe("panel")
    expect(old.config.floatingButton.clickAction).toBe("translate")
  })

  it("gives a new install the click the user picked on the account", async () => {
    const old = before("Old", "panel")
    await settle(old)
    // The user had the beta on, and turned the frog to translating.
    await set(old, CLICK, "translate")
    await settle(old)
    update(old, { sidePanelBeta: true })
    const fresh = new Device("New", cloud, {
      config: configSchema.parse(buildFreshDefaultConfig()),
    })

    await settle(old, fresh)

    expect(fresh.config.floatingButton.clickAction).toBe("translate")
  })
})

describe("Built-in AI's Claude Sonnet 5.5, which v161 moves to 5.6", () => {
  const OLD = "read-frog-ai:claude-sonnet-5-5"
  const NEW = "read-frog-ai:claude-sonnet-5-6"
  const HAIKU = "read-frog-ai:claude-haiku-5-5"
  // The build before v161. No value here reaches another conversion.
  const BEFORE_V161: SyncFormatContext = { ...DEFAULT_FORMAT_CONTEXT, conversions: [] }
  const HUB = "translationHub.selectedProviderIds"
  const FEATURES = [
    "pageTranslation.providerId",
    "videoSubtitles.providerId",
    "inputTranslation.providerId",
    "languageDetection.providerId",
    "chat.providerId",
    "selectionToolbar.features.translate.providerId",
    "selectionToolbar.noteSuggestion.providerId",
  ]

  function putOn(config: Config, providerId: string, hub: string[]) {
    for (const id of FEATURES) setSetting(config, id, providerId)
    setSetting(config, HUB, hub)
    for (const action of Object.values(config.selectionToolbar.builtInActions)) {
      action.providerId = providerId
    }
    config.selectionToolbar.customActions = [customAction("mine", "Mine", { providerId })]
  }

  function choicesOf({ config }: Device) {
    return {
      features: FEATURES.map((id) => settingOf(config, id)),
      hub: settingOf(config, HUB),
      builtIn: Object.values(config.selectionToolbar.builtInActions).map((a) => a.providerId),
      mine: findAction(config, "mine")?.providerId,
    }
  }

  const all = (providerId: string, hub: string[]) => ({
    features: FEATURES.map(() => providerId),
    hub,
    builtIn: [providerId, providerId, providerId],
    mine: providerId,
  })

  function update(device: Device) {
    device.writeUnnoted((config) => migrateSonnet(config))
    device.restart()
  }

  it("moves every device, pushing nothing", async () => {
    const a = new Device("A", cloud, { context: BEFORE_V161 })
    const b = new Device("B", cloud, { context: BEFORE_V161 })
    await a.edit((config) => putOn(config, OLD, [OLD, HAIKU, NEW]))
    await settle(a, b)
    expect(choicesOf(b)).toEqual(all(OLD, [OLD, HAIKU, NEW]))
    const since = b.server().requests.length

    update(b)
    await settle(b, a)
    expect(choicesOf(b)).toEqual(all(NEW, [NEW, HAIKU]))
    expect(choicesOf(a)).toEqual(all(OLD, [OLD, HAIKU, NEW]))

    update(a)
    const c = new Device("C", cloud)
    await settle(a, b, c)
    for (const device of [a, b, c]) expect(choicesOf(device)).toEqual(all(NEW, [NEW, HAIKU]))
    expect(pushedKeys(a, since)).toEqual([])
    expect(cloudSetting(a, "chat.providerId")).toBe(OLD)
  })

  it("takes a 5.5 a device not yet updated picks later as 5.6, and sends nothing back", async () => {
    const old = new Device("Old", cloud, { context: BEFORE_V161 })
    const updated = new Device("Updated", cloud)
    await settle(old, updated)
    clock.advance(30 * 24 * 60 * 60 * 1000)
    await set(old, "chat.providerId", OLD)
    await old.sync()
    const since = updated.server().requests.length

    await settle(updated, old)

    expect(settingOf(updated.config, "chat.providerId")).toBe(NEW)
    expect(settingOf(old.config, "chat.providerId")).toBe(OLD)
    expect(pushedKeys(updated, since)).toEqual([])
  })

  it("sends a 5.5 picked on this build once, and holds 5.6 from then on", async () => {
    const a = new Device("A", cloud)
    const b = new Device("B", cloud)
    await set(a, "chat.providerId", HAIKU)
    await settle(a, b)
    const since = a.server().requests.length

    await set(a, "chat.providerId", OLD)
    await settle(a, b)
    await settle(a, b)

    expect(pushedKeys(a, since)).toEqual(["setting/chat.providerId"])
    for (const device of [a, b]) expect(settingOf(device.config, "chat.providerId")).toBe(NEW)
  })

  it("keeps the reasoning levels under the old model's record, pushing nothing", async () => {
    const levels = { chat: "high" }
    const a = new Device("A", cloud, { context: BEFORE_V161 })
    await a.edit((config) => {
      config.builtInAi.models["claude-sonnet-5-5"] = { reasoning: levels }
    })
    await a.sync()
    const since = a.server().requests.length

    update(a)
    const b = new Device("B", cloud)
    await settle(a, b)

    expect(pushedKeys(a, since)).toEqual([])
    for (const device of [a, b]) {
      expect(device.config.builtInAi.models).toEqual({ "claude-sonnet-5-5": { reasoning: levels } })
    }
  })
})

describe("the Toolkit's tool for pictures, which v163 keeps off the column", () => {
  const UNPINNED = "floatingButton.unpinned"
  // The build before v163. No value here reaches another conversion.
  const BEFORE_V163: SyncFormatContext = { ...DEFAULT_FORMAT_CONTEXT, conversions: [] }

  function update(device: Device) {
    device.writeUnnoted((config) => migratePictureTool(config))
    device.restart()
  }

  it("is unpinned on every device of a user who changed the pins before, and nothing is sent", async () => {
    const a = new Device("A", cloud, { context: BEFORE_V163 })
    const b = new Device("B", cloud, { context: BEFORE_V163 })
    await set(a, UNPINNED, ["difficultWords"])
    await settle(a, b)
    const since = b.server().requests.length

    update(b)
    await b.sync()
    expect(pushedKeys(b, since)).toEqual([])
    expect(settingOf(b.config, UNPINNED)).toEqual(["difficultWords", "imageTranslation"])

    update(a)
    const c = new Device("C", cloud)
    await settle(a, b, c)
    for (const device of [a, b, c]) {
      expect(settingOf(device.config, UNPINNED)).toEqual(["difficultWords", "imageTranslation"])
    }
    expect(pushedKeys(a, since)).toEqual([])
    expect(cloudSetting(a, UNPINNED)).toEqual(["difficultWords"])
  })

  it("stays pinned for a user who pins it on this build", async () => {
    clock.advance(400 * 24 * 60 * 60 * 1000)
    const a = new Device("A", cloud)
    const b = new Device("B", cloud)
    await settle(a, b)
    await set(a, UNPINNED, ["difficultWords"])
    await settle(a, b)
    for (const device of [a, b]) {
      expect(settingOf(device.config, UNPINNED)).toEqual(["difficultWords"])
    }
  })
})

describe("AI segmentation, a switch until v168 made it off, short or whole", () => {
  const AI = "videoSubtitles.aiSegmentation"

  // The build before v168, which stores a switch and refuses anything else. Here its config holds
  // the choice that means the same; what it sends, reads and compares is the switch.
  const toSwitch = (config: Config) => settingOf(config, AI) !== "off"
  const BEFORE_V168: SyncFormatContext = {
    ...DEFAULT_FORMAT_CONTEXT,
    conversions: [],
    kinds: DEFAULT_FORMAT_CONTEXT.kinds.map((kind): RecordKind => {
      if (kind.kind !== "setting") return kind
      const startsOff =
        (isStart: RecordKind["isDefault"]): RecordKind["isDefault"] =>
        (id, field, value) =>
          id === AI ? value === false : isStart(id, field, value)
      return {
        ...kind,
        read: (config) => new Map([...kind.read(config), [AI, { value: toSwitch(config) }]]),
        isDefault: startsOff(kind.isDefault),
        unchosen: startsOff(kind.unchosen!),
        defaultValue: (id, field) => (id === AI ? false : kind.defaultValue(id, field)),
        defaultFields: (id) => (id === AI ? { value: false } : kind.defaultFields(id)),
        write: (config, records, landing) => {
          const known = new Map(records)
          const value = known.get(AI)?.value
          const isRefused = value !== undefined && typeof value !== "boolean"
          if (isRefused) known.delete(AI)
          else if (value !== undefined) known.set(AI, { value: value ? "short" : "off" })
          const result = kind.write(config, known, landing)
          return { ...result, rejected: [...result.rejected, ...(isRefused ? [AI] : [])] }
        },
      }
    }),
  }

  function before(name: string) {
    const config = defaultConfig()
    setSetting(config, AI, "off")
    return new Device(name, cloud, { config, context: BEFORE_V168 })
  }

  function update(device: Device) {
    device.writeUnnoted((config) => {
      setSetting(config, AI, toSwitch(config))
      return migrateAiSegmentation(config)
    })
    device.restart()
  }

  function newInstall() {
    return new Device("New", cloud, { config: configSchema.parse(buildFreshDefaultConfig()) })
  }

  it("keeps each device's own start where no user chose, and sends nothing", async () => {
    const old = before("Old")
    const updated = before("Updated")
    await settle(old, updated)
    update(updated)
    const fresh = newInstall()

    await settle(old, updated, fresh)

    expect(toSwitch(old.config)).toBe(false)
    expect(settingOf(updated.config, AI)).toBe("off")
    expect(settingOf(fresh.config, AI)).toBe("short")
    expect(pushedKeys(old)).toEqual([])
  })

  it.each([
    { chosen: true, reads: "short" },
    { chosen: false, reads: "off" },
  ])(
    "reads a switch set to $chosen before the update as $reads, and sends nothing of it",
    async ({ chosen, reads }) => {
      const old = before("Old")
      const updated = before("Updated")
      await set(old, AI, "short")
      if (!chosen) await set(old, AI, "off")
      await settle(old, updated)
      expect(cloudSetting(old, AI)).toBe(chosen)
      const since = old.server().requests.length

      update(updated)
      const fresh = newInstall()
      await settle(updated, fresh, old)

      expect(settingOf(updated.config, AI)).toBe(reads)
      expect(settingOf(fresh.config, AI)).toBe(reads)
      expect(toSwitch(old.config)).toBe(chosen)
      expect(pushedKeys(old, since)).toEqual([])
    },
  )

  it("reads a switch a device not yet updated sets later", async () => {
    const old = before("Old")
    const fresh = newInstall()
    await settle(old, fresh)
    clock.advance(30 * 24 * 60 * 60 * 1000)
    await set(old, AI, "short")
    await set(old, AI, "off")
    await old.sync()
    expect(cloudSetting(old, AI)).toBe(false)
    const since = fresh.server().requests.length

    await settle(fresh, old)

    expect(settingOf(fresh.config, AI)).toBe("off")
    expect(pushedKeys(fresh, since)).toEqual([])
  })

  it("keeps whole sentences a user picks here through a device not yet updated", async () => {
    const old = before("Old")
    const fresh = newInstall()
    await set(old, AI, "short")
    await settle(old, fresh)
    await set(fresh, AI, "whole")
    await fresh.sync()
    const since = old.server().requests.length

    await settle(old, fresh)
    await set(old, "videoSubtitles.pauseOnHover", true)
    await settle(old, fresh)

    expect(toSwitch(old.config)).toBe(true)
    expect(cloudSetting(old, AI)).toBe("whole")
    expect(settingOf(fresh.config, AI)).toBe("whole")
    update(old)
    await settle(old, fresh)
    expect(settingOf(old.config, AI)).toBe("whole")
    expect(pushedKeys(old, since)).toEqual(["setting/videoSubtitles.pauseOnHover"])
  })
})

describe("every setting at once", () => {
  it("carries a config with every part changed to a device that never synced", async () => {
    const config = defaultConfig()
    config.language.sourceCode = "en"
    config.language.level = "advanced"
    config.pageTranslation.mode = "translationOnly"
    config.pageTranslation.page.autoTranslatePatterns = ["a.example"]
    config.pageTranslation.translationNodeStyle = {
      preset: "blur",
      isCustom: true,
      customCSS: ".t { color: red }",
    }
    config.tts.rate = 10
    config.tts.languageVoices.ja = "ja-JP-NanamiNeural"
    config.videoSubtitles.platforms.youtube = "auto"
    config.videoSubtitles.style.main.color = "#FF0000"
    config.siteControl.mode = "whitelist"
    config.siteControl.whitelistPatterns = ["a.example"]
    config.siteRules.disabledBuiltInRules = ["some-built-in-rule"]
    config.uiLanguage = "ja"
    config.theme = "dark"
    config.translationHub.selectedProviderIds = ["openai-default"]
    config.translationHub.sourceCode = "auto"
    config.difficultWords.shortcut = "Alt+Shift+9"
    config.sidePanel.followSelection = true
    config.pageTranslation.customPromptsConfig = {
      promptId: "p1",
      patterns: [{ id: "p1", name: "Mine", systemPrompt: "Be brief", prompt: "{{input}}" }],
    }
    config.videoSubtitles.customPromptsConfig = {
      promptId: "s1",
      patterns: [{ id: "s1", name: "Subtitles", systemPrompt: "", prompt: "{{input}}" }],
    }
    config.siteRules.userRules = [
      { id: "r1", matches: ["a.example", "b.example"], "excludeSelectors.add": [".ad"] },
    ]
    config.builtInAi.models = { "some-model": { reasoning: { chat: "high" } } }
    const a = usedBefore("A", (draft) => Object.assign(draft, configSchema.parse(config)))
    const b = new Device("B", cloud)

    await settle(a, b)

    expect(settingsOf(b.config)).toEqual(settingsOf(a.config))
    expect(recordsOf(b.config)).toEqual(recordsOf(a.config))
    expect(settingOf(b.config, "pageTranslation.customPromptsConfig.promptId")).toBe("p1")
    expectSound(b)
  })
})

/* ──────────────────────────────
  What a record refers to
  ────────────────────────────── */

describe("a site rule or a prompt a config holds twice under one id", () => {
  // The editors refuse two of one id, the schema does not: an imported config
  // can hold them. The last one is the record sync reads.
  it("takes another device's change of it, and sends nothing of the copy after", async () => {
    const a = new Device("A", cloud)
    const b = new Device("B", cloud)
    await a.edit((config) => {
      config.siteRules.userRules = [
        { id: "r", matches: "one.example" },
        { id: "r", matches: "two.example" },
      ]
      config.pageTranslation.customPromptsConfig.patterns = [
        { id: "p", name: "One", systemPrompt: "", prompt: "{{input}}" },
        { id: "p", name: "Two", systemPrompt: "", prompt: "{{input}}" },
      ]
    })
    await settle(a, b)
    expect(b.config.siteRules.userRules).toEqual([{ id: "r", matches: "two.example" }])

    await b.edit((config) => {
      config.siteRules.userRules[0]!.matches = "three.example"
      config.pageTranslation.customPromptsConfig.patterns[0]!.name = "Three"
    })
    await settle(b, a)

    expect(a.config.siteRules.userRules).toEqual([{ id: "r", matches: "three.example" }])
    expect(
      a.config.pageTranslation.customPromptsConfig.patterns.map((prompt) => prompt.name),
    ).toEqual(["Three"])
    // Another change on A counts the records again: nothing of them goes back.
    const since = a.server().requests.length
    await set(a, "tts.rate", 10)
    await settle(a, b)
    expect(pushedKeys(a, since)).toEqual(["setting/tts.rate"])
    expect(b.config.siteRules.userRules).toEqual([{ id: "r", matches: "three.example" }])
    expect(b.config.pageTranslation.customPromptsConfig.patterns[0]!.name).toBe("Three")
  })
})

const PROMPT_IN_USE = "pageTranslation.customPromptsConfig.promptId"
const OTHER_BUILT_IN_PROMPT = BUILT_IN_PAGE_TRANSLATE_PROMPT_IDS.find((id) => id !== "default")!

function promptInUse(device: Device) {
  return device.config.pageTranslation.customPromptsConfig.promptId
}

function iso() {
  return new Date(clock.now()).toISOString()
}

describe("a setting that names something else", () => {
  it("lands with the prompt it selects when both come together", async () => {
    const a = new Device("A", cloud)
    const b = new Device("B", cloud)
    await settle(a, b)

    await a.edit((config) => {
      config.pageTranslation.customPromptsConfig = {
        promptId: "p1",
        patterns: [{ id: "p1", name: "Mine", systemPrompt: "", prompt: "{{input}}" }],
      }
      config.videoSubtitles.customPromptsConfig = {
        promptId: "s1",
        patterns: [{ id: "s1", name: "Subtitles", systemPrompt: "", prompt: "{{input}}" }],
      }
      config.translationHub.promptId = "p1"
    })
    await a.sync()
    await b.sync()

    expect(promptInUse(b)).toBe("p1")
    expect(b.config.videoSubtitles.customPromptsConfig.promptId).toBe("s1")
    expect(b.config.translationHub.promptId).toBe("p1")
    expectSound(b)
  })

  it("is held back until the prompt it selects is there, the config sound meanwhile", async () => {
    const b = new Device("B", cloud)
    await b.sync()
    const server = b.server()
    server.seed({
      kind: "setting",
      id: PROMPT_IN_USE,
      data: { value: "p1" },
      fieldTimes: { value: iso() },
      minFormat: 1,
    })
    const since = server.requests.length

    await settle(b, b)

    expect(promptInUse(b)).toBe("default")
    expectSound(b)
    expect(pushedKeys(b, since)).toEqual([])
    expect(cloudSetting(b, PROMPT_IN_USE)).toBe("p1")
    const written = b.lastModifiedAt

    // Held back, it is tried at every sync, and changes nothing.
    await settle(b, b)
    expect(b.lastModifiedAt).toBe(written)

    server.seed({
      kind: "prompt_page",
      id: "p1",
      data: { name: "Mine", systemPrompt: "", prompt: "{{input}}" },
      fieldTimes: { name: iso(), systemPrompt: iso(), prompt: iso() },
      minFormat: 1,
    })
    await settle(b, b)

    expect(promptInUse(b)).toBe("p1")
    expectSound(b)
    expect(pushedKeys(b, since)).toEqual([])
  })

  it("stays held back when a page writes over the landing that put the default prompt in", async () => {
    const b = new Device("B", cloud)
    await set(b, PROMPT_IN_USE, OTHER_BUILT_IN_PROMPT)
    await b.sync()
    b.server().seed({
      kind: "setting",
      id: PROMPT_IN_USE,
      data: { value: "p1" },
      fieldTimes: { value: iso() },
      minFormat: 1,
    })
    // What a page open meanwhile read: the prompt this device used until the landing.
    const before = structuredClone(b.config)
    await b.sync()
    expect(promptInUse(b)).toBe("default")
    const since = b.server().requests.length

    await b.edit(() => {
      const written = structuredClone(before)
      written.pageTranslation.mode = "translationOnly"
      return written
    })
    await settle(b, b)

    expect(promptInUse(b)).toBe("default")
    expect(b.config.pageTranslation.mode).toBe("translationOnly")
    expect(pushedKeys(b, since)).toEqual(["setting/pageTranslation.mode"])
    expect(cloudSetting(b, PROMPT_IN_USE)).toBe("p1")
    expect(isLockedRecord(b.state, `setting/${PROMPT_IN_USE}`)).toBe(true)
  })

  describe("held back, with a prompt picked while nothing was noting", () => {
    /** A device whose cloud selects a prompt it lacks: the default prompt is in use meanwhile. */
    async function holdingBackTheSelection() {
      const b = new Device("B", cloud)
      await b.sync()
      b.server().seed({
        kind: "setting",
        id: PROMPT_IN_USE,
        data: { value: "p1" },
        fieldTimes: { value: iso() },
        minFormat: 1,
      })
      await settle(b, b)
      expect(promptInUse(b)).toBe("default")
      return b
    }

    it("keeps the pick over the default prompt, and sends it", async () => {
      const b = await holdingBackTheSelection()

      b.writeUnnoted((config) => setSetting(config, PROMPT_IN_USE, OTHER_BUILT_IN_PROMPT), {
        touch: true,
      })
      await b.turnBetaOn()
      expect(promptInUse(b)).toBe(OTHER_BUILT_IN_PROMPT)
      await settle(b, b)

      expect(promptInUse(b)).toBe(OTHER_BUILT_IN_PROMPT)
      expect(cloudSetting(b, PROMPT_IN_USE)).toBe(OTHER_BUILT_IN_PROMPT)
      expect(isLockedRecord(b.state, `setting/${PROMPT_IN_USE}`)).toBe(false)
    })

    it("sends a prompt made then with the pick of it", async () => {
      const b = await holdingBackTheSelection()
      const since = b.server().requests.length

      b.writeUnnoted(
        (config) => {
          config.pageTranslation.customPromptsConfig = {
            promptId: "q",
            patterns: [{ id: "q", name: "Mine", systemPrompt: "", prompt: "{{input}}" }],
          }
        },
        { touch: true },
      )
      await b.turnBetaOn()
      await settle(b, b)

      expect(promptInUse(b)).toBe("q")
      expect(pushedKeys(b, since).toSorted()).toEqual(["prompt_page/q", `setting/${PROMPT_IN_USE}`])
      expect(cloudSetting(b, PROMPT_IN_USE)).toBe("q")
    })

    it("gives way to the cloud's selection when the pick is older than it", async () => {
      const b = await holdingBackTheSelection()
      const since = b.server().requests.length

      // An older copy (Google Drive's, say) brings it, dated to before the cloud's selection.
      b.writeUnnoted((config) => setSetting(config, PROMPT_IN_USE, OTHER_BUILT_IN_PROMPT))
      await b.turnBetaOn()
      await settle(b, b)

      expect(promptInUse(b)).toBe("default")
      expect(pushedKeys(b, since)).toEqual([])
      expect(cloudSetting(b, PROMPT_IN_USE)).toBe("p1")
      expect(isLockedRecord(b.state, `setting/${PROMPT_IN_USE}`)).toBe(true)
    })

    it("sends nothing of the default prompt when another setting changed then", async () => {
      const b = await holdingBackTheSelection()
      const since = b.server().requests.length

      b.writeUnnoted((config) => setSetting(config, "tts.rate", 12), { touch: true })
      await b.turnBetaOn()
      await settle(b, b)

      expect(promptInUse(b)).toBe("default")
      expect(pushedKeys(b, since)).toEqual(["setting/tts.rate"])
      expect(cloudSetting(b, PROMPT_IN_USE)).toBe("p1")
    })
  })

  it("goes back to the default prompt where the prompt in use was deleted elsewhere", async () => {
    const a = new Device("A", cloud)
    const b = new Device("B", cloud)
    await a.edit((config) => {
      config.pageTranslation.customPromptsConfig.patterns = [
        { id: "p1", name: "Mine", systemPrompt: "", prompt: "{{input}}" },
      ]
    })
    await settle(a, b)

    await a.edit((config) => {
      config.pageTranslation.customPromptsConfig.patterns = []
    })
    await a.sync()
    // B's user picks it, not knowing.
    await set(b, PROMPT_IN_USE, "p1")
    await settle(b, a)

    for (const device of [a, b]) {
      expect(device.config.pageTranslation.customPromptsConfig).toEqual({
        promptId: "default",
        patterns: [],
      })
      expectSound(device)
    }
    const since = a.server().requests.length
    const written = [a.lastModifiedAt, b.lastModifiedAt]
    await settle(a, b)
    expect(pushedKeys(a, since)).toEqual([])
    expect([a.lastModifiedAt, b.lastModifiedAt]).toEqual(written)

    // The cloud still names the deleted prompt: picking another goes through.
    await a.edit((config) => {
      config.pageTranslation.customPromptsConfig = {
        promptId: "p2",
        patterns: [{ id: "p2", name: "Another", systemPrompt: "", prompt: "{{input}}" }],
      }
    })
    await settle(a, b)
    expect(promptInUse(a)).toBe("p2")
    expect(promptInUse(b)).toBe("p2")
    expectSound(b)
  })

  // Each device keeping what it had would leave them apart for good: the
  // prompt is deleted, so no device can ever take the cloud's selection.
  it("is the default prompt on every device while the cloud selects a deleted prompt", async () => {
    const a = new Device("A", cloud)
    const b = new Device("B", cloud)
    const d = new Device("D", cloud)
    await set(a, PROMPT_IN_USE, OTHER_BUILT_IN_PROMPT)
    await settle(a, b, d)
    await b.edit((config) => {
      config.pageTranslation.customPromptsConfig.patterns = [
        { id: "p1", name: "Mine", systemPrompt: "", prompt: "{{input}}" },
      ]
    })
    await settle(b, d)

    // B selects the prompt while D, which has not heard of that, deletes it.
    await set(b, PROMPT_IN_USE, "p1")
    await b.sync()
    await d.edit((config) => {
      config.pageTranslation.customPromptsConfig.patterns = []
    })
    await settle(d, b, a)

    expect(cloudSetting(a, PROMPT_IN_USE)).toBe("p1")
    for (const device of [a, b, d]) {
      expect(device.config.pageTranslation.customPromptsConfig).toEqual({
        promptId: "default",
        patterns: [],
      })
      expectSound(device)
    }
    const since = a.server().requests.length
    const written = [a, b, d].map((device) => device.lastModifiedAt)
    await settle(a, b, d)
    expect(pushedKeys(a, since)).toEqual([])
    expect([a, b, d].map((device) => device.lastModifiedAt)).toEqual(written)
  })

  it("stays on its own device when the cloud would not take the prompt it selects", async () => {
    const a = new Device("A", cloud)
    const b = new Device("B", cloud)
    await settle(a, b)

    await a.edit((config) => {
      config.pageTranslation.customPromptsConfig = {
        promptId: "huge",
        patterns: [{ id: "huge", name: "Huge", systemPrompt: "x".repeat(300_000), prompt: "" }],
      }
    })
    await settle(a, b)

    expect(a.state.parked["prompt_page/huge"]).toMatchObject({ reason: "too_large" })
    expect(promptInUse(a)).toBe("huge")
    expect(promptInUse(b)).toBe("default")
    expect(b.config.pageTranslation.customPromptsConfig.patterns).toEqual([])
    expectSound(b)
    const since = a.server().requests.length
    await settle(a, b)
    expect(pushedKeys(a, since)).toEqual([])
  })

  it("lands as it is when it names an action or a provider, there or not", async () => {
    const a = new Device("A", cloud)
    const b = new Device("B", cloud)
    await settle(a, b)

    await a.edit((config) => {
      config.selectionToolbar.customActions.push(customAction("x"))
      config.providersConfig.push(compatibleProvider("mine", "Mine", "sk-only-on-a"))
      config.selectionToolbar.noteSuggestion.actionId = "x"
      config.difficultWords.lookupActionId = "x"
      config.pageTranslation.providerId = "mine"
      config.translationHub.selectedProviderIds = ["mine", "not-anywhere"]
    })
    await settle(a, b)

    expect(b.config.selectionToolbar.noteSuggestion.actionId).toBe("x")
    expect(b.config.pageTranslation.providerId).toBe("mine")
    expect(b.config.translationHub.selectedProviderIds).toEqual(["mine", "not-anywhere"])
    // The provider is here without its key, which never leaves A.
    expect(findProvider(b.config, "mine")).toBeDefined()
    expect(findProvider(b.config, "mine")!.apiKey).toBeUndefined()
    expectSound(b)

    // The action goes: the settings still name it, on both, and nothing breaks.
    await a.edit((config) => {
      config.selectionToolbar.customActions = []
    })
    await settle(a, b)
    expect(b.config.difficultWords.lookupActionId).toBe("x")
    expectSound(a)
    expectSound(b)
    const since = a.server().requests.length
    await settle(a, b)
    expect(pushedKeys(a, since)).toEqual([])
  })
})

/* ──────────────────────────────
  Other builds
  ────────────────────────────── */

/** A build whose settings cannot hold `value` in the setting `id`: an older one, to the build that can. */
function buildWithout(id: string, value: unknown): SyncFormatContext {
  const write: RecordKind["write"] = (config, records, landing) => {
    const refused = [...records]
      .filter(([each, fields]) => each === id && dequal(fields?.value, value))
      .map(([each]) => each)
    const result = settingKind.write(
      config,
      new Map([...records].filter(([each]) => !refused.includes(each))),
      landing,
    )
    return { ...result, rejected: [...result.rejected, ...refused] }
  }
  return {
    ...DEFAULT_FORMAT_CONTEXT,
    kinds: DEFAULT_FORMAT_CONTEXT.kinds.map((kind) =>
      kind.kind === "setting" ? { ...kind, write } : kind,
    ),
  }
}

/** A build whose records of `kind` cannot hold what `refuses` tells: an older one, to the build that can. */
function buildRefusing(kind: string, refuses: (fields: SyncFields) => boolean): SyncFormatContext {
  return {
    ...DEFAULT_FORMAT_CONTEXT,
    kinds: DEFAULT_FORMAT_CONTEXT.kinds.map((recordKind) => {
      if (recordKind.kind !== kind) return recordKind
      const write: RecordKind["write"] = (config, records, landing) => {
        const refused = [...records]
          .filter(([, fields]) => fields !== null && refuses(fields))
          .map(([id]) => id)
        const result = recordKind.write(
          config,
          new Map([...records].filter(([id]) => !refused.includes(id))),
          landing,
        )
        return { ...result, rejected: [...result.rejected, ...refused] }
      }
      return { ...recordKind, write }
    }),
  }
}

describe("a value from a newer build", () => {
  it("holds back only the setting this build cannot store, and takes it once updated", async () => {
    const a = new Device("A", cloud)
    const b = new Device("B", cloud, {
      context: buildWithout("pageTranslation.mode", "translationOnly"),
    })
    await settle(a, b)

    await set(a, "pageTranslation.mode", "translationOnly")
    await set(a, "pageTranslation.page.range", "main")
    await a.sync()
    const since = b.server().requests.length
    await settle(b, b)

    expect(b.config.pageTranslation.mode).toBe("bilingual")
    expect(b.config.pageTranslation.page.range).toBe("main")
    expect(lockedRecordKeys(b.state, () => true)).toEqual(["setting/pageTranslation.mode"])
    expect(pushedKeys(b, since)).toEqual([])

    // The rest of the section still goes both ways.
    await set(b, "pageTranslation.page.minCharactersPerNode", 9)
    await settle(b, a)
    expect(a.config.pageTranslation.page.minCharactersPerNode).toBe(9)
    expect(a.config.pageTranslation.mode).toBe("translationOnly")

    b.restart()
    const sinceUpdate = b.server().requests.length
    expect((await b.sync()).status).toBe("synced")

    expect(b.config.pageTranslation.mode).toBe("translationOnly")
    expect(pushedKeys(b, sinceUpdate)).toEqual([])
    expect(lockedRecordKeys(b.state, () => true)).toEqual([])
  })

  it("leaves a setting this build does not have in the cloud, with no notice of it anywhere", async () => {
    const b = new Device("B", cloud)
    await b.sync()
    const server = b.server()
    for (const [id, value] of [
      ["videoSubtitles.platforms.someNewSite", "auto"],
      ["videoSubtitles.platforms.youtube", "auto"],
      ["somethingNew.enabled", true],
    ] as const) {
      server.seed({
        kind: "setting",
        id,
        data: { value },
        fieldTimes: { value: iso() },
        minFormat: 1,
      })
    }
    const since = server.requests.length

    await settle(b, b)
    await set(b, "videoSubtitles.platforms.netflix", "off")
    await settle(b, b)

    expect(b.config.videoSubtitles.platforms.youtube).toBe("auto")
    expect(b.config.videoSubtitles.platforms).not.toHaveProperty("someNewSite")
    expect(pushedKeys(b, since)).toEqual(["setting/videoSubtitles.platforms.netflix"])
    expect(cloudSetting(b, "videoSubtitles.platforms.someNewSite")).toBe("auto")
    expect(cloudSetting(b, "somethingNew.enabled")).toBe(true)
    expectSound(b)
    // The pages hold back nothing of the user's for it, and the options page counts nothing.
    expect(lockedRecordKeys(b.state, (kind) => !kind.alwaysEditable)).toEqual([])
    expect(lockedRecordKeys(b.state, (kind) => !kind.isSetting)).toEqual([])
  })

  it("counts a prompt or a site rule it could not take as needing an update, and holds back no page for it", async () => {
    const b = new Device("B", cloud)
    await b.sync()
    const server = b.server()
    server.seed({
      kind: "site_rule",
      id: "r1",
      data: { matches: { anyOf: ["a.example"] } },
      fieldTimes: { matches: iso() },
      minFormat: 1,
    })
    server.seed({
      kind: "prompt_page",
      id: "default",
      data: { name: "Takes a built-in prompt's id", systemPrompt: "", prompt: "" },
      fieldTimes: { name: iso(), systemPrompt: iso(), prompt: iso() },
      minFormat: 1,
    })
    server.seed({
      kind: "builtin_ai_model",
      id: "some-model",
      data: { reasoning: 7 },
      fieldTimes: { reasoning: iso() },
      minFormat: 1,
    })

    await settle(b, b)

    expect(b.config.siteRules.userRules).toEqual([])
    expect(b.config.pageTranslation.customPromptsConfig.patterns).toEqual([])
    expect(b.config.builtInAi.models).toEqual({})
    expectSound(b)
    expect(lockedRecordKeys(b.state, (kind) => !kind.isSetting)).toEqual([
      "prompt_page/default",
      "site_rule/r1",
    ])
    expect(lockedRecordKeys(b.state, (kind) => !kind.alwaysEditable)).toEqual([])
  })

  it("sends a change the user makes to a setting it could not take, and that change wins", async () => {
    const id = "pageTranslation.node.hotkey"
    const a = new Device("A", cloud)
    const b = new Device("B", cloud, { context: buildWithout(id, "backtick") })
    await settle(a, b)
    await set(a, id, "backtick")
    await a.sync()
    await b.sync()
    expect(isLockedRecord(b.state, `setting/${id}`)).toBe(true)

    await set(b, id, "alt")
    await settle(b, a)

    expect(isLockedRecord(b.state, `setting/${id}`)).toBe(false)
    expect(cloudSetting(a, id)).toBe("alt")
    expect(a.config.pageTranslation.node.hotkey).toBe("alt")
  })

  // A record of several fields is held back whole for the one it cannot
  // store. What else this build holds of it is older than the cloud's, and
  // no change of the user's.
  it("sends only what the user changed in a site rule it could not take, and holds back the rest", async () => {
    const a = new Device("A", cloud)
    const b = new Device("B", cloud, {
      context: buildRefusing("site_rule", (fields) => fields.injectedCss === "NEW css"),
    })
    const old = { id: "r", matches: "a.example", description: "old desc", injectedCss: "old css" }
    await a.edit((config) => {
      config.siteRules.userRules = [{ ...old }]
    })
    await settle(a, b)
    await a.edit((config) => {
      Object.assign(config.siteRules.userRules[0]!, {
        description: "new desc",
        injectedCss: "NEW css",
      })
    })
    await a.sync()
    await b.sync()
    expect(isLockedRecord(b.state, "site_rule/r")).toBe(true)
    expect(b.config.siteRules.userRules).toEqual([old])

    const since = b.server().requests.length
    await b.edit((config) => {
      config.siteRules.userRules[0]!.minWords = 5
    })
    await settle(b, a)

    expect(
      pushedChanges(b, since).map((change) => [change.id, Object.keys(change.fields!)]),
    ).toEqual([["r", ["minWords"]]])
    const newer = { ...old, description: "new desc", injectedCss: "NEW css", minWords: 5 }
    expect(a.config.siteRules.userRules).toEqual([newer])
    expect(b.config.siteRules.userRules).toEqual([{ ...old, minWords: 5 }])
    expect(isLockedRecord(b.state, "site_rule/r")).toBe(true)

    b.restart()
    const sinceUpdate = b.server().requests.length
    await settle(b, a)
    expect(b.config.siteRules.userRules).toEqual([newer])
    expect(isLockedRecord(b.state, "site_rule/r")).toBe(false)
    expect(pushedKeys(b, sinceUpdate)).toEqual([])
  })

  // Two landings one after the other: the second brings what this build
  // cannot store, and a page writes on the config from before the first.
  it("keeps a site rule held back when a page's write over the landings puts back what they left", async () => {
    const a = new Device("A", cloud)
    const b = new Device("B", cloud, {
      context: buildRefusing("site_rule", (fields) => fields.injectedCss === "NEW css"),
    })
    const first = { id: "r", matches: "a.example", description: "first", injectedCss: "old css" }
    await a.edit((config) => {
      config.siteRules.userRules = [{ ...first }]
    })
    await settle(a, b)
    await a.edit((config) => {
      config.siteRules.userRules[0]!.description = "second"
    })
    await a.sync()
    const before = structuredClone(b.config)
    await b.sync()
    // A newer device changes the rule again at once.
    const server = b.server()
    const stored = server.record("site_rule", "r")!
    server.rev += 1
    Object.assign(stored, {
      rev: server.rev,
      data: { ...stored.data, description: "third", injectedCss: "NEW css" },
      fieldTimes: { ...stored.fieldTimes, description: iso(), injectedCss: iso() },
    })
    await b.sync()
    expect(isLockedRecord(b.state, "site_rule/r")).toBe(true)
    const since = server.requests.length

    await b.edit(() => {
      const written = structuredClone(before)
      written.pageTranslation.mode = "translationOnly"
      return written
    })
    await settle(b, b)

    expect(b.config.siteRules.userRules).toEqual([{ ...first, description: "second" }])
    expect(pushedKeys(b, since)).toEqual(["setting/pageTranslation.mode"])
    expect(server.record("site_rule", "r")!.data).toMatchObject({
      description: "third",
      injectedCss: "NEW css",
    })
    expect(isLockedRecord(b.state, "site_rule/r")).toBe(true)
  })

  describe("a site rule held back for one field", () => {
    const old = { id: "r", matches: "a.example", description: "old desc", injectedCss: "old css" }
    const rulesOf = (device: Device) => device.config.siteRules.userRules

    /** A has the rule with a value B's build cannot store, and a new description. */
    async function oneFieldAhead() {
      const a = new Device("A", cloud)
      const b = new Device("B", cloud, {
        context: buildRefusing("site_rule", (fields) => fields.injectedCss === "NEW css"),
      })
      await a.edit((config) => {
        config.siteRules.userRules = [{ ...old }]
      })
      await settle(a, b)
      await a.edit((config) => {
        Object.assign(config.siteRules.userRules[0]!, {
          description: "new desc",
          injectedCss: "NEW css",
        })
      })
      await a.sync()
      await b.sync()
      expect(isLockedRecord(b.state, "site_rule/r")).toBe(true)
      return { a, b }
    }

    it("takes the rest of the rule once the user changes the field that did not fit", async () => {
      const { a, b } = await oneFieldAhead()

      await b.edit((config) => {
        config.siteRules.userRules[0]!.injectedCss = "my css"
      })
      await settle(b, a)

      for (const device of [a, b]) {
        expect(rulesOf(device)).toEqual([
          { ...old, description: "new desc", injectedCss: "my css" },
        ])
      }
      expect(isLockedRecord(b.state, "site_rule/r")).toBe(false)
    })

    it("sends nothing of a change made with the Beta off, which the update replaces", async () => {
      const { a, b } = await oneFieldAhead()
      const since = b.server().requests.length

      b.writeUnnoted(
        (config) => {
          config.siteRules.userRules[0]!.minWords = 5
        },
        { touch: true },
      )
      await b.turnBetaOn()
      await settle(b, a)
      expect(pushedKeys(b, since)).toEqual([])
      expect(rulesOf(b)).toEqual([{ ...old, minWords: 5 }])

      b.restart()
      await settle(b, a)
      for (const device of [a, b]) {
        expect(rulesOf(device)).toEqual([
          { ...old, description: "new desc", injectedCss: "NEW css" },
        ])
      }
    })
  })

  it("sends only what the user changed in a prompt it could not take, and holds back the rest", async () => {
    const a = new Device("A", cloud)
    const b = new Device("B", cloud, {
      context: buildRefusing("prompt_page", (fields) => fields.prompt === "NEW {{input}}"),
    })
    const old = { id: "p", name: "Old name", systemPrompt: "old system", prompt: "{{input}}" }
    const promptsOf = (device: Device) => device.config.pageTranslation.customPromptsConfig.patterns
    await a.edit((config) => {
      config.pageTranslation.customPromptsConfig.patterns = [{ ...old }]
    })
    await settle(a, b)
    await a.edit((config) => {
      Object.assign(config.pageTranslation.customPromptsConfig.patterns[0]!, {
        name: "New name",
        prompt: "NEW {{input}}",
      })
    })
    await a.sync()
    await b.sync()
    expect(isLockedRecord(b.state, "prompt_page/p")).toBe(true)
    expect(promptsOf(b)).toEqual([old])

    const since = b.server().requests.length
    await b.edit((config) => {
      config.pageTranslation.customPromptsConfig.patterns[0]!.systemPrompt = "my system"
    })
    await settle(b, a)

    expect(
      pushedChanges(b, since).map((change) => [change.id, Object.keys(change.fields!)]),
    ).toEqual([["p", ["systemPrompt"]]])
    expect(promptsOf(a)).toEqual([
      { id: "p", name: "New name", systemPrompt: "my system", prompt: "NEW {{input}}" },
    ])
    expect(promptsOf(b)).toEqual([{ ...old, systemPrompt: "my system" }])
    expect(isLockedRecord(b.state, "prompt_page/p")).toBe(true)
  })

  // The setting pages show nothing for a record the cloud marked for a newer
  // format, so the user can still change the setting here. The change is not
  // sent, and the cloud's value replaces it after the update. Whoever needs
  // older builds to keep off a setting's value gives it a new id instead.
  it("keeps a setting marked for a newer format as it is here, and lands the cloud's value over a change made meanwhile", async () => {
    const b = new Device("B", cloud)
    await set(b, "tts.rate", 5)
    await b.sync()
    const server = b.server()
    const stored = server.record("setting", "tts.rate")!
    server.rev += 1
    Object.assign(stored, {
      minFormat: CONFIG_SYNC_FORMAT + 1,
      rev: server.rev,
      data: { value: 40 },
      fieldTimes: { value: iso() },
    })

    await b.sync()
    expect(isLockedRecord(b.state, "setting/tts.rate")).toBe(true)
    expect(b.config.tts.rate).toBe(5)

    const since = server.requests.length
    await set(b, "tts.rate", 9)
    await b.sync()
    expect(pushedKeys(b, since)).toEqual([])
    expect(cloudSetting(b, "tts.rate")).toBe(40)

    b.restart({ ...DEFAULT_FORMAT_CONTEXT, format: CONFIG_SYNC_FORMAT + 1 })
    await b.sync()
    expect(b.config.tts.rate).toBe(40)
  })

  it("does not push what a migration made of a setting, read with a conversion", async () => {
    const a = new Device("A", cloud)
    const b = new Device("B", cloud)
    await set(a, "tts.defaultVoice", "en-US-RenamedLaterNeural")
    await settle(a, b)

    // B updates to a build whose migration renamed the voice, and reads the
    // cloud's old name the same way.
    const upgraded: SyncFormatContext = {
      ...DEFAULT_FORMAT_CONTEXT,
      conversions: [
        {
          kind: "setting",
          field: "value",
          convert: (value, record) =>
            record.id === "tts.defaultVoice" && value === "en-US-RenamedLaterNeural"
              ? "en-US-NewNameNeural"
              : value,
        },
      ],
    }
    b.writeUnnoted((config) => {
      config.tts.defaultVoice = "en-US-NewNameNeural"
    })
    b.restart(upgraded)
    const since = b.server().requests.length
    await b.sync()

    expect(pushedKeys(b, since)).toEqual([])
    expect(cloudSetting(b, "tts.defaultVoice")).toBe("en-US-RenamedLaterNeural")
    expect(b.config.tts.defaultVoice).toBe("en-US-NewNameNeural")
  })

  it("keeps each build's own start where nobody chose, when a later build starts a setting elsewhere", async () => {
    // A later build starts the reading rate at 5, and still knows the 0 of the installs before it.
    const later: SyncFormatContext = {
      ...DEFAULT_FORMAT_CONTEXT,
      kinds: DEFAULT_FORMAT_CONTEXT.kinds.map((kind) =>
        kind.kind === "setting"
          ? {
              ...kind,
              unchosen: (id, field, value) =>
                (id === "tts.rate" && value === 5) || settingKind.unchosen!(id, field, value),
            }
          : kind,
      ),
    }
    const fresh = defaultConfig()
    fresh.tts.rate = 5
    const x = new Device("X", cloud, { config: fresh, context: later })
    const y = new Device("Y", cloud)

    await settle(x, y)
    expect(x.config.tts.rate).toBe(5)
    expect(y.config.tts.rate).toBe(0)
    expect(pushedKeys(x)).toEqual([])

    await set(y, "tts.rate", 3)
    await settle(y, x)
    expect(x.config.tts.rate).toBe(3)
  })
})

/* ──────────────────────────────
  The cloud's limits
  ────────────────────────────── */

describe("the cloud's limits", () => {
  it("leaves out a list too large for one record, and sends the rest", async () => {
    const a = new Device("A", cloud)
    const b = new Device("B", cloud)
    await settle(a, b)

    const huge = Array.from(
      { length: 9_000 },
      (_, index) => `site-${index}.a-rather-long-domain-name.example`,
    )
    await a.edit((config) => {
      config.siteControl.blacklistPatterns = huge
      config.tts.rate = 10
    })
    await settle(a, b)

    expect(a.state.parked["setting/siteControl.blacklistPatterns"]).toMatchObject({
      reason: "too_large",
    })
    expect(cloudSetting(a, "siteControl.blacklistPatterns")).toBeUndefined()
    expect(b.config.tts.rate).toBe(10)
    expect(b.config.siteControl.blacklistPatterns).toEqual([])
    expect(a.config.siteControl.blacklistPatterns).toHaveLength(9_000)
  })

  it("sends a config with every setting chosen in pushes the cloud takes, and the other device ends with it", async () => {
    const config = everySettingChosen()
    config.pageTranslation.customPromptsConfig.patterns = Array.from(
      { length: 30 },
      (_, index) => ({
        id: `p${index}`,
        name: `Prompt ${index}`,
        systemPrompt: "Translate with care. ".repeat(40),
        prompt: "{{input}}",
      }),
    )
    config.siteRules.userRules = Array.from({ length: 200 }, (_, index) => ({
      id: `r${index}`,
      matches: `site-${index}.example`,
      "excludeSelectors.add": [".ad", ".banner"],
    }))
    config.selectionToolbar.customActions = Array.from({ length: 20 }, (_, index) =>
      customAction(`action-${String(index).padStart(2, "0")}`),
    )
    const a = usedBefore("A", (draft) => Object.assign(draft, configSchema.parse(config)))
    const b = new Device("B", cloud)

    await settle(a, b)

    const pushes = a
      .server()
      .requests.filter((request) => request.op === "push")
      .map((request) => request.input as { changes: unknown[] })
    expect(pushes.length).toBeGreaterThan(1)
    for (const push of pushes) {
      expect(push.changes.length).toBeLessThanOrEqual(CONFIG_SYNC_MAX_CHANGES)
      expect(configSyncJsonBytes(push)).toBeLessThanOrEqual(CONFIG_SYNC_PUSH_MAX_BYTES)
    }
    expect(Object.keys(a.state.parked)).toEqual([])
    expect(settingsOf(b.config)).toEqual(settingsOf(a.config))
    expect(recordsOf(b.config)).toEqual(recordsOf(a.config))
    expect(b.config.siteRules.userRules).toHaveLength(200)
    expectSound(b)
  })
})

/* ──────────────────────────────
  What never leaves the device
  ────────────────────────────── */

describe("what stays on the device", () => {
  const API_KEY = "sk-sentinel-4f1c9b"
  const HEADER = "header-sentinel-9a2e77"
  const EMAIL = "sentinel-person@example.com"
  const SAMPLE = "sample-sentinel-5d03"
  const POSITION = 0.73195
  const WIDTH = 613
  const PERCENT = 37
  // Their paths as a setting's id would spell them.
  const LOCAL_PATHS = [
    "floatingButton.position",
    "floatingButton.side",
    "sideContent.width",
    "videoSubtitles.position",
    "betaExperience",
  ]

  function withLocalValues(config: Config) {
    config.providersConfig.push({
      ...compatibleProvider("mine", "Mine", API_KEY),
      headers: { Authorization: HEADER },
    } as Config["providersConfig"][number])
    findProvider(config, "openai-default")!.apiKey = API_KEY
    config.selectionToolbar.customActions.push({
      ...customAction("x"),
      sampleData: { selection: SAMPLE, targetCode: "en", values: { word: SAMPLE } },
      notebaseConnection: {
        notebaseId: "nb1",
        notebaseNameSnapshot: "Words",
        connectedAccount: { id: "u1", name: "Sentinel", email: EMAIL, image: null },
        mappings: [],
        skippedFieldIds: [],
      },
    })
    config.floatingButton.position = POSITION
    config.floatingButton.side = "left"
    config.sideContent.width = WIDTH
    config.videoSubtitles.position = { percent: PERCENT, anchor: "top" }
    config.betaExperience = { sidePanel: true }
    // And things that do go, around them.
    config.tts.rate = 10
    config.pageTranslation.mode = "translationOnly"
  }

  /** Every value in `value`, at any depth. */
  function valuesIn(value: unknown): unknown[] {
    if (value === null || typeof value !== "object") return [value]
    return Object.values(value).flatMap(valuesIn)
  }

  it("is in no request: at a first sync, an edit, a reset, a switch of accounts, or after the cloud lost its data", async () => {
    const device = usedBefore("D", withLocalValues, { userId: "alice" })
    const other = new Device("Other", cloud, { userId: "alice" })
    await settle(device, other)

    // Changes of only what stays here send nothing.
    const since = device.server().requests.length
    await device.edit((config) => {
      config.floatingButton.position = POSITION
      config.sideContent.width = WIDTH + 1
      config.videoSubtitles.position.percent = PERCENT + 1
      findProvider(config, "mine")!.apiKey = `${API_KEY}-changed`
      config.sideContent.width = WIDTH
      config.videoSubtitles.position.percent = PERCENT
    })
    await device.sync()
    expect(pushedKeys(device, since)).toEqual([])

    await set(device, "tts.rate", 20)
    await settle(device, other)

    // The cloud loses its data: everything goes up again.
    device.server().resetDataset()
    await settle(device, other)

    // Another account signs in here, then the first one again.
    const bobsOther = new Device("Bob's laptop", cloud, { userId: "bob" })
    await set(bobsOther, "tts.rate", -5)
    await bobsOther.sync()
    device.account = accountOf("bob")
    await settle(device, bobsOther)
    await device.edit(withLocalValues)
    await settle(device, bobsOther)
    device.account = accountOf("alice")
    await settle(device, other)

    // A reset to the defaults, as the options page does it.
    await device.edit(() => configSchema.parse(buildFreshDefaultConfig()))
    await settle(device, other)

    const requests = [...cloud.servers.values()].flatMap((server) => server.requests)
    const text = JSON.stringify(requests)
    for (const secret of [API_KEY, HEADER, EMAIL, SAMPLE]) expect(text).not.toContain(secret)
    const sent = valuesIn(requests)
    expect(sent).not.toContain(POSITION)
    expect(sent).not.toContain(WIDTH)
    expect(sent).not.toContain(PERCENT)

    const changes = requests.flatMap((request) =>
      request.op === "push"
        ? (request.input as { changes: Array<{ kind: string; id: string }> }).changes
        : [],
    )
    expect(changes.length).toBeGreaterThan(10)
    const settingsSent = changes
      .filter((change) => change.kind === "setting")
      .map((change) => change.id)
    expect(settingsSent.filter((id) => !SETTING_IDS.includes(id))).toEqual([])
    expect(settingsSent.filter((id) => LOCAL_PATHS.some((path) => id.startsWith(path)))).toEqual([])
    // Nor did the other devices get any of it.
    for (const each of [other, bobsOther]) {
      expect(JSON.stringify(each.config)).not.toContain(API_KEY)
      expect(each.config.sideContent.width).not.toBe(WIDTH)
      expect(each.config.floatingButton.position).not.toBe(POSITION)
    }
  })
})

/* ──────────────────────────────
  Accounts and resets
  ────────────────────────────── */

describe("another account on the same browser", () => {
  it("puts what the user chose back to the defaults, and keeps what stays on the device", async () => {
    const device = new Device("D", cloud, { userId: "alice" })
    await device.edit((config) => {
      config.tts.rate = 10
      config.pageTranslation.mode = "translationOnly"
      config.siteControl.blacklistPatterns = ["alice.example"]
      config.language.targetCode = "fr"
      config.sideContent.width = 612
      config.pageTranslation.customPromptsConfig = {
        promptId: "p1",
        patterns: [{ id: "p1", name: "Alice's", systemPrompt: "", prompt: "{{input}}" }],
      }
      config.siteRules.userRules = [{ id: "r1", matches: "alice.example" }]
      config.builtInAi.models = { "some-model": { reasoning: { chat: "high" } } }
    })
    await device.sync()
    const before = structuredClone(device.config)
    const bobsOther = new Device("Bob's laptop", cloud, { userId: "bob" })
    await set(bobsOther, "tts.rate", -5)
    await bobsOther.sync()

    device.account = accountOf("bob")
    await settle(device, bobsOther)

    const fresh = defaultConfig()
    expect(device.config.tts.rate).toBe(-5)
    expect(device.config.pageTranslation.mode).toBe(fresh.pageTranslation.mode)
    expect(device.config.siteControl.blacklistPatterns).toEqual([])
    expect(device.config.pageTranslation.customPromptsConfig).toEqual(
      fresh.pageTranslation.customPromptsConfig,
    )
    expect(device.config.siteRules.userRules).toEqual([])
    expect(device.config.builtInAi.models).toEqual({})
    // Of the device, or given to every install: left as it is.
    expect(device.config.sideContent.width).toBe(612)
    expect(device.config.language.targetCode).toBe("fr")
    expect(device.backups).toContainEqual(before)
    expectSound(device)

    // Nothing of Alice's went to Bob.
    const bob = cloud.server("bob")
    expect(bob.record("setting", "pageTranslation.mode")).toBeUndefined()
    expect(bob.record("setting", "siteControl.blacklistPatterns")).toBeUndefined()
    expect(bob.record("prompt_page", "p1")).toBeUndefined()
    expect(bob.record("site_rule", "r1")).toBeUndefined()
    expect(bob.record("builtin_ai_model", "some-model")).toBeUndefined()
    expect(bobsOther.config.pageTranslation.mode).toBe(fresh.pageTranslation.mode)

    // Back as Alice: hers come back from her cloud.
    device.account = accountOf("alice")
    await device.sync()
    expect(device.config.tts.rate).toBe(10)
    expect(device.config.siteControl.blacklistPatterns).toEqual(["alice.example"])
    expect(promptInUse(device)).toBe("p1")
    expect(device.config.siteRules.userRules).toEqual([{ id: "r1", matches: "alice.example" }])
    expectSound(device)
  })
})

describe("the cloud's data reset", () => {
  it("sends again what the user chose, and nothing nobody chose", async () => {
    const a = new Device("A", cloud)
    const b = new Device("B", cloud)
    await set(a, "tts.rate", 10)
    await set(b, "siteControl.blacklistPatterns", ["b.example"])
    await a.edit((config) => {
      config.siteRules.userRules = [{ id: "r1", matches: "a.example" }]
    })
    await settle(a, b)
    const records = a.server().records.size

    a.server().resetDataset()
    await settle(a, b)

    expect(a.server().records.size).toBe(records)
    expect(cloudSetting(a, "tts.rate")).toBe(10)
    expect(cloudSetting(a, "siteControl.blacklistPatterns")).toEqual(["b.example"])
    for (const device of [a, b]) {
      expect(device.config.tts.rate).toBe(10)
      expect(device.config.siteControl.blacklistPatterns).toEqual(["b.example"])
      expect(device.config.siteRules.userRules).toEqual([{ id: "r1", matches: "a.example" }])
    }
  })
})

/* ──────────────────────────────
  Many histories
  ────────────────────────────── */

/** A seeded generator: the same seed plays the same history. */
function seeded(seed: number) {
  let state = seed >>> 0
  const next = () => {
    state = (state + 0x6d2b79f5) >>> 0
    let t = state
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
  return {
    below: (bound: number) => Math.floor(next() * bound),
    pick: <T>(items: readonly T[]): T => items[Math.floor(next() * items.length)]!,
    chance: (probability: number) => next() < probability,
  }
}

describe("any history of changes, syncs, restarts and updates", () => {
  const SETTINGS_PLAYED = [...SETTING_IDS].filter((id) => chosenValuesOf(id).length > 0)

  async function play(seed: number) {
    const random = seeded(seed)
    // Some start on the build that synced no settings, and are updated on the way.
    const older = new Map<Device, boolean>()
    const devices = ["A", "B", "C"].map((name) => {
      const onOlderBuild = random.chance(0.4)
      const device = new Device(name, cloud, {
        context: onOlderBuild ? THREE_KINDS_BUILD : undefined,
      })
      older.set(device, onOlderBuild)
      return device
    })
    let made = 0
    const change = (config: Config) => {
      const roll = random.below(10)
      if (roll < 5) {
        const id = random.pick(SETTINGS_PLAYED)
        const values = chosenValuesOf(id)
        // Now and then back to what it started as.
        const value = random.chance(0.15) ? settingOf(defaultConfig(), id) : random.pick(values)
        const landed = settingKind.write(config, new Map([[id, { value: value! }]]), {
          account: null,
          keyStash: {},
        })
        return landed.config
      }
      if (roll === 5) {
        const prompts = config.pageTranslation.customPromptsConfig
        if (prompts.patterns.length > 0 && random.chance(0.4)) {
          const gone = random.pick(prompts.patterns).id
          prompts.patterns = prompts.patterns.filter((prompt) => prompt.id !== gone)
          if (prompts.promptId === gone) prompts.promptId = "default"
        } else if (prompts.patterns.length > 0 && random.chance(0.5)) {
          prompts.promptId = random.pick(prompts.patterns).id
        } else {
          made += 1
          prompts.patterns.push({
            id: `p${made}`,
            name: `Prompt ${made}`,
            systemPrompt: "",
            prompt: "{{input}}",
          })
        }
        return config
      }
      if (roll === 6) {
        const rules = config.siteRules.userRules
        if (rules.length > 0 && random.chance(0.4)) {
          rules.splice(random.below(rules.length), 1)
        } else if (rules.length > 0 && random.chance(0.5)) {
          random.pick(rules).minCharacters = random.below(50)
        } else {
          made += 1
          rules.push({ id: `r${made}`, matches: `site-${made}.example` })
        }
        return config
      }
      if (roll === 7) {
        const models = config.builtInAi.models
        const id = random.pick(["model-a", "model-b"])
        if (models[id] && random.chance(0.4)) delete models[id]
        else {
          const use = random.pick(["chat", "pageTranslation"])
          models[id] = {
            reasoning: { ...models[id]?.reasoning, [use]: random.pick(["low", "medium", "high"]) },
          }
        }
        return config
      }
      if (roll === 8) {
        const actions = config.selectionToolbar.customActions
        if (actions.length > 0 && random.chance(0.4)) {
          actions.splice(random.below(actions.length), 1)
        } else if (actions.length > 0 && random.chance(0.5)) {
          random.pick(actions).name = `Renamed ${random.below(1000)}`
        } else {
          made += 1
          actions.push(customAction(`action-${made}`))
        }
        return config
      }
      // A drag of the toolbar's items.
      const order = [...config.selectionToolbar.order]
      const from = random.below(order.length)
      const [moved] = order.splice(from, 1)
      order.splice(random.below(order.length + 1), 0, moved!)
      config.selectionToolbar = reorderSelectionToolbarItems(config.selectionToolbar, order)
      return config
    }

    for (let step = 0; step < 70; step++) {
      const device = random.pick(devices)
      const roll = random.below(20)
      if (roll < 9) {
        await device.edit(change)
      } else if (roll < 16) {
        const result = await device.sync()
        if (result.status !== "synced") throw new Error(`${device.name} failed to sync`)
      } else if (roll < 17) {
        // Changed with nothing noting it: Beta off for a while.
        device.writeUnnoted(change, { touch: true })
      } else if (roll < 18) {
        device.restart(older.get(device) ? THREE_KINDS_BUILD : undefined)
      } else if (older.get(device)) {
        older.set(device, false)
        device.restart()
      }
    }
    for (const device of devices) {
      if (!older.get(device)) continue
      older.set(device, false)
      device.restart()
    }
    await settle(...devices)
    await settle(...devices)
    return devices
  }

  for (const seed of Array.from({ length: 16 }, (_, index) => index + 1)) {
    it(`ends with every device the same (history ${seed})`, async () => {
      const [a, b, c] = await play(seed)
      const TOOLBAR = ["setting/selectionToolbar.order", "setting/selectionToolbar.unpinned"]
      const without = (records: Record<string, unknown>) =>
        Object.fromEntries(Object.entries(records).filter(([key]) => !TOOLBAR.includes(key)))

      for (const device of [a!, b!, c!]) expectSound(device)
      expect(without(recordsOf(b!.config))).toEqual(without(recordsOf(a!.config)))
      expect(without(recordsOf(c!.config))).toEqual(without(recordsOf(a!.config)))
      const since = a!.server().requests.length
      await settle(a!, b!, c!)
      expect(pushedKeys(a!, since)).toEqual([])

      // The toolbar's two lists may still differ in the actions the cloud's
      // list does not name. One change the user makes to them ends that.
      await a!.edit((config) => {
        const order = [...config.selectionToolbar.order]
        order.push(order.shift()!)
        config.selectionToolbar = reorderSelectionToolbarItems(config.selectionToolbar, order)
        const { unpinned } = config.selectionToolbar
        config.selectionToolbar.unpinned = unpinned.includes("speak")
          ? unpinned.filter((id) => id !== "speak")
          : [...unpinned, "speak"]
      })
      await settle(a!, b!, c!)
      expect(recordsOf(b!.config)).toEqual(recordsOf(a!.config))
      expect(recordsOf(c!.config)).toEqual(recordsOf(a!.config))
      expect(b!.actions().map((action) => action.id)).toEqual(
        a!.actions().map((action) => action.id),
      )
    })
  }
})
