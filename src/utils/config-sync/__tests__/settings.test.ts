import type { LandingContext, SyncFields } from "../format"
import type { Config } from "@/types/config/config"
import type { TranslatePromptObj } from "@/types/config/translate"
import {
  CONFIG_SYNC_MAX_FIELDS,
  configSyncFieldNameSchema,
  configSyncKindSchema,
  configSyncRecordIdSchema,
} from "@read-frog/api-contract"
import { dequal } from "dequal"
import { describe, expect, it } from "vitest"
import { builtInAiModelSettingsSchema } from "@/types/config/built-in-ai"
import { configSchema } from "@/types/config/config"
import { siteRuleSchema } from "@/types/config/site-rules"
import { translatePromptObjSchema } from "@/types/config/translate"
import { RECORD_KINDS } from "../format"
import { SITE_RULE_FIELDS } from "../item-kinds"
import { SYNCED_SETTING_PATHS } from "../settings"
import { defaultConfig } from "./harness"
import { RETIRED_SETTING_IDS, SETTING_IDS } from "./setting-ids"
import { leavesOf } from "./settings-harness"

// What the `setting` kind and the kinds of `item-kinds.ts` are made of: the
// names the cloud keeps, and which part of the config each one holds.

function kindOf(kind: string) {
  return RECORD_KINDS.find((recordKind) => recordKind.kind === kind)!
}

const settings = kindOf("setting")
const LANDING: LandingContext = { account: null, keyStash: {} }

function valueOf(config: Config, id: string) {
  return settings.read(config).get(id)?.value
}

/** `config` with the cloud's `value` of the setting landed, and whether this build took it. */
function land(config: Config, id: string, value: SyncFields["value"]) {
  const result = settings.write(config, new Map([[id, { value }]]), LANDING)
  return { config: result.config, taken: !result.rejected.includes(id) }
}

/** Whether the value landed, or changed anything though refused. */
function takenAsGiven(config: Config, id: string, value: SyncFields["value"]) {
  const landed = land(config, id, value)
  return landed.taken || !dequal(landed.config, config)
}

describe("the settings' ids", () => {
  // The cloud keeps records under these ids. For a setting that moved, keep
  // the id and change only its path in `settings.ts`. For one that is gone,
  // move the id to `RETIRED_SETTING_IDS`.
  it("still has every id the sync format has had: none renamed, none gone", () => {
    expect(SETTING_IDS.filter((id) => !SYNCED_SETTING_PATHS.has(id))).toEqual([])
  })

  // A new setting adds its id to `setting-ids.ts`. From then on it is a name
  // of the sync format.
  it("lists every id, a new setting's too", () => {
    expect([...SYNCED_SETTING_PATHS.keys()].filter((id) => !SETTING_IDS.includes(id))).toEqual([])
    expect(new Set(SETTING_IDS).size).toBe(SETTING_IDS.length)
  })

  it("gives no setting the id of one that is gone", () => {
    expect(RETIRED_SETTING_IDS.filter((id) => SYNCED_SETTING_PATHS.has(id))).toEqual([])
    expect(RETIRED_SETTING_IDS.filter((id) => SETTING_IDS.includes(id))).toEqual([])
  })

  it("fit what the cloud takes as a record id", () => {
    expect(SETTING_IDS.filter((id) => !configSyncRecordIdSchema.safeParse(id).success)).toEqual([])
  })

  it("each read a value from a config, and the default config has them all", () => {
    const records = settings.read(defaultConfig())
    expect([...records.keys()]).toEqual([...SYNCED_SETTING_PATHS.keys()])
    const withoutValue = [...records].filter(
      ([, fields]) => !dequal(Object.keys(fields), ["value"]),
    )
    expect(withoutValue).toEqual([])
  })
})

describe("the names of the sync format", () => {
  it("are kinds and fields the cloud takes, no more fields than a record may have", () => {
    const config = defaultConfig()
    const refused: string[] = []
    for (const recordKind of RECORD_KINDS) {
      if (!configSyncKindSchema.safeParse(recordKind.kind).success) refused.push(recordKind.kind)
      const fields = new Set<string>(recordKind.knownFields({}))
      for (const record of recordKind.read(config).values()) {
        for (const field of recordKind.knownFields(record)) fields.add(field)
      }
      for (const field of fields) {
        if (!configSyncFieldNameSchema.safeParse(field).success) {
          refused.push(`${recordKind.kind}: ${field}`)
        }
      }
      if (fields.size > CONFIG_SYNC_MAX_FIELDS) refused.push(`${recordKind.kind}: too many fields`)
    }
    expect(refused).toEqual([])
  })

  it("has a custom prompt's name and its two prompts as fields", () => {
    const fields = Object.keys(translatePromptObjSchema.shape).filter((key) => key !== "id")
    expect([...kindOf("prompt_page").knownFields({})].sort()).toEqual(fields.sort())
    expect([...kindOf("prompt_subtitle").knownFields({})].sort()).toEqual(fields.sort())
  })

  // A rule's key may hold a dot, which a field name may not: the table in
  // `item-kinds.ts` matches the two by hand. A key left out never syncs, and a
  // landing from the cloud would drop it from the rule on this device.
  it("has a field for every key of a site rule but its id", () => {
    expect(SITE_RULE_FIELDS.map(([key]) => key).sort()).toEqual(
      Object.keys(siteRuleSchema.shape)
        .filter((key) => key !== "id")
        .sort(),
    )
  })

  it("keeps the site rule fields' names", () => {
    const names = SITE_RULE_FIELDS.map(([, field]) => field)
    expect(new Set(names).size).toBe(names.length)
    expect(names).toEqual(
      expect.arrayContaining([
        "description",
        "matches",
        "excludeMatches",
        "contentTypes",
        "excludeSelectors",
        "excludeSelectors_add",
        "excludeSelectors_remove",
        "includeSelectors",
        "includeSelectors_add",
        "includeSelectors_remove",
        "forceBlockNodeSelectors",
        "forceBlockNodeSelectors_add",
        "forceBlockNodeSelectors_remove",
        "forceBlockStyleSelectors",
        "forceBlockStyleSelectors_add",
        "forceBlockStyleSelectors_remove",
        "forceInlineNodeSelectors",
        "forceInlineNodeSelectors_add",
        "forceInlineNodeSelectors_remove",
        "forceInlineStyleSelectors",
        "forceInlineStyleSelectors_add",
        "forceInlineStyleSelectors_remove",
        "preserveTextSelectors",
        "preserveTextSelectors_add",
        "preserveTextSelectors_remove",
        "atomSelectors",
        "atomSelectors_add",
        "atomSelectors_remove",
        "walkHiddenSelectors",
        "walkHiddenSelectors_add",
        "walkHiddenSelectors_remove",
        "dontWalkTags_add",
        "dontWalkTags_remove",
        "dontWalkButTranslateTags_add",
        "dontWalkButTranslateTags_remove",
        "mainContentIgnoreTags_add",
        "mainContentIgnoreTags_remove",
        "forceBlockTags_add",
        "forceBlockTags_remove",
        "forceInlineTranslationTags_add",
        "forceInlineTranslationTags_remove",
        "minCharacters",
        "minWords",
        "injectIntoIframes",
        "reflowLatexmlTextBoxes",
        "injectedCss",
        "injectedCss_add",
        "manga",
        "enabled",
      ]),
    )
  })

  it("reads a site rule's dotted keys as their fields, and writes the fields back as those keys", () => {
    const rules = kindOf("site_rule")
    const config = defaultConfig()
    config.siteRules.userRules = [
      {
        id: "r1",
        matches: "example.com",
        "excludeSelectors.add": [".ad"],
        "dontWalkTags.remove": ["CODE"],
        "injectedCss.add": ["p { color: red }"],
      },
    ]
    const fields = rules.read(config).get("r1")!
    expect(fields).toEqual({
      matches: "example.com",
      excludeSelectors_add: [".ad"],
      dontWalkTags_remove: ["CODE"],
      injectedCss_add: ["p { color: red }"],
    })

    const landed = rules.write(defaultConfig(), new Map([["r1", fields]]), LANDING)
    expect(landed.rejected).toEqual([])
    expect(landed.config.siteRules.userRules).toEqual(config.siteRules.userRules)
    expect(configSchema.safeParse(landed.config).success).toBe(true)
  })

  // The editors refuse two items of one id, the schema does not: an imported
  // config can hold them, and the record sync reads is the last.
  it("writes a site rule or a prompt over every item of its id, and takes them all out with it", () => {
    const config = defaultConfig()
    config.siteRules.userRules = [
      { id: "r", matches: "one.example" },
      { id: "kept", matches: "kept.example" },
      { id: "r", matches: "two.example" },
    ]
    const prompt = (id: string, name: string) => ({
      id,
      name,
      systemPrompt: "",
      prompt: "{{input}}",
    })
    config.pageTranslation.customPromptsConfig.patterns = [
      prompt("p", "One"),
      prompt("kept", "Kept"),
      prompt("p", "Two"),
    ]
    const rules = kindOf("site_rule")
    const prompts = kindOf("prompt_page")

    const written = prompts.write(
      rules.write(config, new Map([["r", { matches: "three.example" }]]), LANDING).config,
      new Map([["p", { name: "Three", systemPrompt: "", prompt: "{{input}}" }]]),
      LANDING,
    ).config
    expect(written.siteRules.userRules).toEqual([
      { id: "r", matches: "three.example" },
      { id: "kept", matches: "kept.example" },
    ])
    expect(written.pageTranslation.customPromptsConfig.patterns).toEqual([
      prompt("p", "Three"),
      prompt("kept", "Kept"),
    ])

    const removed = prompts.write(
      rules.write(config, new Map([["r", null]]), LANDING).config,
      new Map([["p", null]]),
      LANDING,
    ).config
    expect(removed.siteRules.userRules).toEqual([{ id: "kept", matches: "kept.example" }])
    expect(removed.pageTranslation.customPromptsConfig.patterns).toEqual([prompt("kept", "Kept")])
  })

  // Listed by hand in `item-kinds.ts`. A setting left out never syncs, and a
  // landing from the cloud would drop it from the model on this device.
  it("has a field for every setting of a Built-in AI model", () => {
    expect([...kindOf("builtin_ai_model").knownFields({})].sort()).toEqual(
      Object.keys(builtInAiModelSettingsSchema.shape).sort(),
    )
  })

  // These kinds read a record as the cloud has it: nothing stands in for a
  // field it came without (`RecordKind.missingValue`). With a default in the
  // schema, a prompt from before the field would go up from every updated
  // device, and a site rule or a model's settings would no longer land. A new
  // field is optional, with no default, and none is required: the records the
  // cloud has lack it.
  it("adds no field to a custom prompt, a site rule or a model's settings from before it", () => {
    const prompt = { id: "p", name: "Mine", systemPrompt: "", prompt: "{{input}}" }
    expect(translatePromptObjSchema.parse(prompt)).toEqual(prompt)
    const rule = { id: "r", matches: "a.example" }
    expect(siteRuleSchema.parse(rule)).toEqual(rule)
    expect(builtInAiModelSettingsSchema.parse({})).toEqual({})
  })

  // A field that is listed and not read never syncs either, and a landing
  // drops it the same way.
  it("reads every field of a custom prompt and of a Built-in AI model's settings", () => {
    const filled = (keys: string[]) => Object.fromEntries(keys.map((key) => [key, `the ${key}`]))
    const promptFields = Object.keys(translatePromptObjSchema.shape).filter((key) => key !== "id")
    const modelFields = Object.keys(builtInAiModelSettingsSchema.shape)
    const prompt = { ...filled(promptFields), id: "p" } as TranslatePromptObj
    const config = defaultConfig()
    config.pageTranslation.customPromptsConfig.patterns = [prompt]
    config.videoSubtitles.customPromptsConfig.patterns = [prompt]
    config.builtInAi.models = { m: filled(modelFields) }

    expect(kindOf("prompt_page").read(config).get("p")).toEqual(filled(promptFields))
    expect(kindOf("prompt_subtitle").read(config).get("p")).toEqual(filled(promptFields))
    expect(kindOf("builtin_ai_model").read(config).get("m")).toEqual(filled(modelFields))
  })

  it("reads a Built-in AI model's settings as its fields, none for a setting it lacks", () => {
    const config = defaultConfig()
    config.builtInAi.models = {
      "claude-haiku-5-5": { reasoning: { chat: "high", pageTranslation: "none" } },
      other: {},
    }
    const records = kindOf("builtin_ai_model").read(config)
    expect(Object.fromEntries(records)).toEqual({
      "claude-haiku-5-5": { reasoning: { chat: "high", pageTranslation: "none" } },
      other: {},
    })
  })
})

/* ──────────────────────────────
  Every leaf of the config
  ────────────────────────────── */

/** What the other kinds hold: a list or a map of things, one record each. */
const HELD_BY_ANOTHER_KIND = [
  "providersConfig",
  "selectionToolbar.customActions",
  "selectionToolbar.builtInActions",
  "pageTranslation.customPromptsConfig.patterns",
  "videoSubtitles.customPromptsConfig.patterns",
  "siteRules.userRules",
  "builtInAi.models",
]

/**
 * What stays on the device: where things were dragged to on this screen, and
 * the Beta switches, all of them per device.
 */
const STAYS_ON_THE_DEVICE = [
  "floatingButton.position",
  "floatingButton.side",
  "sideContent.width",
  "videoSubtitles.position.percent",
  "videoSubtitles.position.anchor",
  // Kept only for a config read ahead of the v155 migration (beta-experience.ts).
  "betaExperience.sidePanel",
  // Kept only for a browser still on a build that kept cloud sync in the beta (beta-experience.ts).
  "betaExperience.cloudSync",
]

describe("every leaf of the config schema", () => {
  const leaves = leavesOf(configSchema)
  const settingPaths = new Set([...SYNCED_SETTING_PATHS.values()].map((path) => path.join(".")))
  const heldBy = (leaf: string) =>
    HELD_BY_ANOTHER_KIND.find((held) => leaf === held || leaf.startsWith(`${held}.`))

  const placesOf = (leaf: string) =>
    [settingPaths.has(leaf), heldBy(leaf) !== undefined, STAYS_ON_THE_DEVICE.includes(leaf)].filter(
      Boolean,
    ).length

  // A new part of the config: list it in `settings.ts` (and in
  // `setting-defaults.ts`) to sync it, or here as staying on the device.
  it("is a setting, part of what another kind holds, or named as staying on the device", () => {
    expect(leaves.filter((leaf) => placesOf(leaf) === 0)).toEqual([])
  })

  it("is only one of them", () => {
    expect(leaves.filter((leaf) => placesOf(leaf) > 1)).toEqual([])
  })

  it("is there for every setting and every part named here", () => {
    expect([...settingPaths].filter((path) => !leaves.includes(path))).toEqual([])
    expect(STAYS_ON_THE_DEVICE.filter((leaf) => !leaves.includes(leaf))).toEqual([])
    expect(
      HELD_BY_ANOTHER_KIND.filter((held) => !leaves.some((leaf) => heldBy(leaf) === held)),
    ).toEqual([])
  })
})

/* ──────────────────────────────
  Landing a value
  ────────────────────────────── */

describe("a setting's value from the cloud", () => {
  it("lands when the config's schema takes it, and is refused when it does not", () => {
    const config = defaultConfig()
    const landed = land(config, "pageTranslation.page.range", "main")
    expect(landed.taken).toBe(true)
    expect(landed.config.pageTranslation.page.range).toBe("main")

    const values: Array<[string, SyncFields["value"]]> = [
      ["pageTranslation.page.range", "paragraphs"],
      ["pageTranslation.page.range", null],
      ["tts.rate", "fast"],
      ["tts.rate", 9_999],
      ["videoSubtitles.platforms.youtube", "always"],
      ["pageTranslation.page.autoTranslatePatterns", "news.ycombinator.com"],
      ["uiLanguage", "tlh"],
      ["theme", "sepia"],
      ["selectionToolbar.order", "speak"],
      ["selectionToolbar.unpinned", 7],
    ]
    expect(values.filter(([id, value]) => takenAsGiven(config, id, value))).toEqual([])
  })

  it("is refused for a setting this build does not have", () => {
    const config = defaultConfig()
    expect(land(config, "videoSubtitles.platforms.someNewSite", "auto").taken).toBe(false)
    expect(land(config, "pageTranslation.somethingNew", true).taken).toBe(false)
  })

  // Landed all the same, the device would hold another value than the cloud
  // and push it back.
  it("is refused when the config would not read it back as given", () => {
    const config = defaultConfig()
    const values: Array<[string, SyncFields["value"]]> = [
      // A tier's id from before v127, which a parse reads as a model's.
      ["pageTranslation.providerId", "read-frog-free-ai"],
      ["translationHub.selectedProviderIds", ["read-frog-free-ai", "read-frog-advance-ai"]],
      // "No prompt" from before v092, which a parse reads as the default one.
      ["pageTranslation.customPromptsConfig.promptId", null],
    ]
    expect(values.filter(([id, value]) => takenAsGiven(config, id, value))).toEqual([])
  })

  it("leaves a config that passes its schema, whatever the value refers to", () => {
    const config = defaultConfig()
    // The prompt is not here (yet): the selection waits for it.
    const early = land(config, "pageTranslation.customPromptsConfig.promptId", "p1")
    expect(early.taken).toBe(false)
    expect(early.config).toEqual(config)
    // An action or a provider that is not here breaks nothing: the pages ask
    // for another one where it is used.
    const naming = [
      "pageTranslation.providerId",
      "difficultWords.lookupActionId",
      "videoSubtitles.wordLookupActionId",
      "selectionToolbar.noteSuggestion.actionId",
      "translationHub.promptId",
    ]
    const unsound = naming.filter((id) => {
      const landed = land(config, id, "not-on-this-device")
      return !landed.taken || !configSchema.safeParse(landed.config).success
    })
    expect(unsound).toEqual([])
  })

  it("leaves the default prompt in use where it selects a prompt that is not here", () => {
    const id = "pageTranslation.customPromptsConfig.promptId"
    const config = defaultConfig()
    config.pageTranslation.customPromptsConfig = {
      promptId: "mine",
      patterns: [{ id: "mine", name: "Mine", systemPrompt: "", prompt: "{{input}}" }],
    }
    const landed = land(config, id, "of-another-device")
    expect(landed.taken).toBe(false)
    expect(landed.config.pageTranslation.customPromptsConfig.promptId).toBe("default")
    expect(landed.config.pageTranslation.customPromptsConfig.patterns).toHaveLength(1)
    expect(configSchema.safeParse(landed.config).success).toBe(true)
    // Landed again, it changes nothing more.
    expect(land(landed.config, id, "of-another-device").config).toEqual(landed.config)
  })

  it("is null where the setting may have no value, written by leaving it out", () => {
    const config = defaultConfig()
    expect(valueOf(config, "languageDetection.providerId")).toBeNull()
    const set = land(config, "languageDetection.providerId", "openai-default")
    expect(set.config.languageDetection.providerId).toBe("openai-default")
    const cleared = land(set.config, "languageDetection.providerId", null)
    expect(cleared.taken).toBe(true)
    expect("providerId" in cleared.config.languageDetection).toBe(false)

    const withNoValue = [
      "translationHub.selectedProviderIds",
      "translationHub.sourceCode",
      "translationHub.targetCode",
      "pageTranslation.translationNodeStyle.customCSS",
      "videoSubtitles.style.customCSS",
    ]
    expect(withNoValue.filter((id) => valueOf(config, id) !== null)).toEqual([])
  })

  it("is the default key where an older config leaves a shortcut out", () => {
    const config = defaultConfig()
    const stored = structuredClone(config)
    delete (stored.selectionToolbar.features.speak as { shortcut?: string }).shortcut
    delete (stored.difficultWords as { shortcut?: string }).shortcut
    expect(valueOf(stored, "selectionToolbar.features.speak.shortcut")).toBe(
      valueOf(config, "selectionToolbar.features.speak.shortcut"),
    )
    expect(valueOf(stored, "difficultWords.shortcut")).toBe(
      valueOf(config, "difficultWords.shortcut"),
    )
    // No key at all is a value of its own: the empty string.
    expect(land(config, "difficultWords.shortcut", "").config.difficultWords.shortcut).toBe("")
  })

  it("lands the toolbar's order in step with the actions this device has", () => {
    const config = defaultConfig()
    const landed = land(config, "selectionToolbar.order", [
      "an-action-of-another-device",
      "speak",
      "translate",
    ])
    expect(landed.taken).toBe(true)
    expect(landed.config.selectionToolbar.order).toEqual([
      "speak",
      "default-dictionary",
      "default-sentence-analysis",
      "default-sentence-analysis-with-words",
      "default-improve-writing",
      "translate",
    ])
    expect(configSchema.parse(landed.config).selectionToolbar.order).toEqual(
      landed.config.selectionToolbar.order,
    )
  })
})
