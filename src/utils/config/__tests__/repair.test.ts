import type { Config } from "@/types/config/config"
import { describe, expect, it } from "vitest"
import { configSchema } from "@/types/config/config"
import { isCustomActionConsistent } from "@/types/config/selection-toolbar"
import { DEFAULT_CONFIG } from "@/utils/constants/config"
import { DEFAULT_PROVIDER_CONFIG } from "@/utils/constants/providers"
import { getBuiltInDictionaryAction } from "@/utils/custom-actions"
import { parseConfig } from "../repair"

const OPENAI_ID = "openai-default"
const GATEWAY_ID = "my-gateway"

type RawConfig = Record<string, any>

function customAction(id: string, name = `Action ${id}`) {
  return { ...getBuiltInDictionaryAction(DEFAULT_CONFIG.selectionToolbar), id, name }
}

/** A valid config holding the user's own records: API keys, a provider of their own, two AI actions. */
function userConfig(): RawConfig {
  const config: RawConfig = structuredClone(DEFAULT_CONFIG)
  config.providersConfig = config.providersConfig.map((provider: RawConfig) =>
    provider.id === OPENAI_ID
      ? { ...provider, apiKey: "sk-user-openai", temperature: 0.4 }
      : provider,
  )
  config.providersConfig.push({
    ...DEFAULT_PROVIDER_CONFIG["openai-compatible"],
    id: GATEWAY_ID,
    name: "My gateway",
    apiKey: "sk-user-gateway",
    baseURL: "https://gateway.example/v1",
  })
  config.selectionToolbar.customActions = [customAction("custom-a"), customAction("custom-b")]
  return config
}

function providerIndex(config: RawConfig, id: string): number {
  const index = config.providersConfig.findIndex((provider: RawConfig) => provider.id === id)
  if (index === -1) throw new Error(`No provider ${id}`)
  return index
}

/** The config the valid `raw` parses to: what a repair must leave everything else as. */
function parsed(raw: RawConfig): Config {
  return configSchema.parse(structuredClone(raw))
}

describe("parseConfig", () => {
  it("reads a valid config as the schema does, with no repairs", () => {
    const raw = userConfig()

    expect(parseConfig(raw)).toEqual({ config: parsed(raw), repairs: [] })
  })

  it("does not change the value it reads", () => {
    const raw = userConfig()
    raw.selectionToolbar.opacity = "high"
    const snapshot = structuredClone(raw)

    parseConfig(raw)

    expect(raw).toEqual(snapshot)
  })

  describe("a provider", () => {
    it("falls back to its kind's default for a part that fails, keeping its key and the rest", () => {
      const raw = userConfig()
      const index = providerIndex(raw, OPENAI_ID)
      raw.providersConfig[index].reasoning = "beyond-anything-known"

      const { config, repairs } = parseConfig(raw)

      const expected = parsed(userConfig())
      ;(expected.providersConfig[index] as RawConfig).reasoning = "none"
      expect(config).toEqual(expected)
      expect(config.providersConfig[index]).toMatchObject({ apiKey: "sk-user-openai" })
      expect(repairs).toEqual([
        {
          path: `providersConfig.${index}.reasoning`,
          kind: "default",
          recordId: OPENAI_ID,
          message: expect.any(String),
        },
      ])
    })

    it("falls back to its kind's default for a model this version does not know", () => {
      const raw = userConfig()
      const index = providerIndex(raw, GATEWAY_ID)
      raw.providersConfig[index].model = {
        ...raw.providersConfig[index].model,
        model: "a-model-from-a-newer-version",
      }

      const { config, repairs } = parseConfig(raw)

      const expected = parsed(userConfig())
      ;(expected.providersConfig[index] as RawConfig).model.model =
        DEFAULT_PROVIDER_CONFIG["openai-compatible"].model.model
      expect(config).toEqual(expected)
      expect(config.providersConfig[index]).toMatchObject({
        apiKey: "sk-user-gateway",
        baseURL: "https://gateway.example/v1",
      })
      expect(repairs).toMatchObject([
        { path: `providersConfig.${index}.model.model`, kind: "default", recordId: GATEWAY_ID },
      ])
    })

    it("loses only a key this version does not know", () => {
      const raw = userConfig()
      const index = providerIndex(raw, OPENAI_ID)
      raw.providersConfig[index].settingFromANewerVersion = { on: true }

      const { config, repairs } = parseConfig(raw)

      expect(config).toEqual(parsed(userConfig()))
      expect(repairs).toMatchObject([
        {
          path: `providersConfig.${index}.settingFromANewerVersion`,
          kind: "removed",
          recordId: OPENAI_ID,
        },
      ])
    })

    it("is dropped, and nothing else, when this version does not know its kind", () => {
      const raw = userConfig()
      raw.providersConfig.push({
        id: "future-1",
        name: "Future",
        enabled: true,
        provider: "a-provider-from-a-newer-version",
        apiKey: "sk-future",
      })

      const { config, repairs } = parseConfig(raw)

      expect(config).toEqual(parsed(userConfig()))
      expect(repairs).toEqual([
        {
          path: `providersConfig.${raw.providersConfig.length - 1}`,
          kind: "dropped",
          recordId: "future-1",
          message: expect.any(String),
        },
      ])
    })

    it("is dropped, and nothing else, when its id is not usable", () => {
      const raw = userConfig()
      raw.providersConfig.push({ ...raw.providersConfig[providerIndex(raw, OPENAI_ID)], id: "" })

      const { config, repairs } = parseConfig(raw)

      expect(config).toEqual(parsed(userConfig()))
      expect(repairs).toMatchObject([
        { path: `providersConfig.${raw.providersConfig.length - 1}`, kind: "dropped" },
      ])
    })

    it("that repeats an id is dropped, keeping the first", () => {
      const raw = userConfig()
      const first = raw.providersConfig[providerIndex(raw, OPENAI_ID)]
      raw.providersConfig.push({ ...first, name: "Second OpenAI", apiKey: "sk-second" })

      const { config, repairs } = parseConfig(raw)

      expect(config).toEqual(parsed(userConfig()))
      expect(repairs).toMatchObject([
        {
          path: `providersConfig.${raw.providersConfig.length - 1}`,
          kind: "dropped",
          recordId: OPENAI_ID,
        },
      ])
    })

    it("dropped takes the repairs made inside it along, listing only the drop", () => {
      const raw = userConfig()
      raw.providersConfig.push({
        ...raw.providersConfig[providerIndex(raw, OPENAI_ID)],
        id: "",
        reasoning: "beyond-anything-known",
        settingFromANewerVersion: true,
      })

      const { config, repairs } = parseConfig(raw)

      expect(config).toEqual(parsed(userConfig()))
      expect(repairs).toHaveLength(1)
      expect(repairs[0]).toMatchObject({ kind: "dropped" })
    })
  })

  describe("an AI action", () => {
    it("loses only a part that fails and can be left out", () => {
      const raw = userConfig()
      raw.selectionToolbar.customActions[0].shortcut = 42

      const { config, repairs } = parseConfig(raw)

      const expected = parsed(userConfig())
      delete (expected.selectionToolbar.customActions[0] as RawConfig).shortcut
      expect(config).toEqual(expected)
      expect(repairs).toMatchObject([
        {
          path: "selectionToolbar.customActions.0.shortcut",
          kind: "removed",
          recordId: "custom-a",
        },
      ])
    })

    it("is dropped, and nothing else, when a part it needs fails", () => {
      const raw = userConfig()
      raw.selectionToolbar.customActions[1].outputSchema = []

      const { config, repairs } = parseConfig(raw)

      const expected = userConfig()
      expected.selectionToolbar.customActions = [expected.selectionToolbar.customActions[0]]
      expect(config).toEqual(parsed(expected))
      expect(config.selectionToolbar.order).not.toContain("custom-b")
      expect(repairs).toEqual([
        {
          path: "selectionToolbar.customActions.1",
          kind: "dropped",
          recordId: "custom-b",
          message: expect.any(String),
        },
      ])
    })

    // An action before it is dropped in the same pass, which moves the
    // indexes of every action after it.
    it("loses only its own bad element of a nested list when an action before it is dropped", () => {
      const connected = (id: string, skippedFieldIds: string[]) => ({
        ...customAction(id),
        notebaseConnection: {
          notebaseId: "words",
          notebaseNameSnapshot: "Words",
          connectedAccount: { id: "reader", name: "Reader", email: "reader@example.com" },
          mappings: [],
          skippedFieldIds,
        },
      })
      const raw = userConfig()
      raw.selectionToolbar.customActions = [
        customAction("a"),
        customAction(""),
        customAction("c"),
        connected("d", ["d1", "", "d3"]),
        connected("e", ["e1", "e2", "e3"]),
      ]

      const { config, repairs } = parseConfig(raw)

      const actions = config.selectionToolbar.customActions
      expect(actions.map((action) => action.id)).toEqual(["a", "c", "d", "e"])
      expect(actions[2]!.notebaseConnection!.skippedFieldIds).toEqual(["d1", "d3"])
      expect(actions[3]!.notebaseConnection!.skippedFieldIds).toEqual(["e1", "e2", "e3"])
      expect(repairs).toMatchObject([
        { path: "selectionToolbar.customActions.1", kind: "dropped" },
        {
          path: "selectionToolbar.customActions.3.notebaseConnection.skippedFieldIds.1",
          kind: "removed",
          recordId: "d",
        },
      ])
    })

    it("is dropped when it takes a built-in action's id", () => {
      const raw = userConfig()
      raw.selectionToolbar.customActions.push(customAction("default-dictionary", "Mine"))

      const { config, repairs } = parseConfig(raw)

      expect(config).toEqual(parsed(userConfig()))
      expect(repairs).toMatchObject([
        {
          path: "selectionToolbar.customActions.2",
          kind: "dropped",
          recordId: "default-dictionary",
        },
      ])
    })

    it("that repeats an id is dropped, keeping the first", () => {
      const raw = userConfig()
      raw.selectionToolbar.customActions.push(customAction("custom-a", "Another"))

      const { config, repairs } = parseConfig(raw)

      expect(config).toEqual(parsed(userConfig()))
      expect(repairs).toMatchObject([
        { path: "selectionToolbar.customActions.2", kind: "dropped", recordId: "custom-a" },
      ])
    })

    it("whose own settings conflict is kept as it is, and cannot run", () => {
      const raw = userConfig()
      const action = raw.selectionToolbar.customActions[0]
      action.outputSchema = [action.outputSchema[0], { ...action.outputSchema[0], id: "copy" }]

      const { config, repairs } = parseConfig(raw)

      expect(repairs).toEqual([])
      expect(config).toEqual(parsed(raw))
      expect(isCustomActionConsistent(config.selectionToolbar.customActions[0]!)).toBe(false)
      expect(isCustomActionConsistent(config.selectionToolbar.customActions[1]!)).toBe(true)
    })
  })

  describe("names and references, which only the features check", () => {
    it("lets providers and AI actions share a name", () => {
      const raw = userConfig()
      raw.providersConfig[providerIndex(raw, GATEWAY_ID)].name = "OpenAI"
      raw.selectionToolbar.customActions[1].name = raw.selectionToolbar.customActions[0].name

      expect(parseConfig(raw)).toEqual({ config: parsed(raw), repairs: [] })
    })

    it("keeps a reference to a provider or an action that is gone or turned off", () => {
      const raw = userConfig()
      raw.providersConfig[providerIndex(raw, GATEWAY_ID)].enabled = false
      raw.pageTranslation.providerId = "a-deleted-provider"
      raw.videoSubtitles.providerId = GATEWAY_ID
      raw.languageDetection = { mode: "llm", providerId: "a-deleted-provider" }
      raw.selectionToolbar.customActions[0].providerId = "a-deleted-provider"
      raw.selectionToolbar.noteSuggestion.actionId = "a-deleted-action"

      const { config, repairs } = parseConfig(raw)

      expect(repairs).toEqual([])
      expect(config).toEqual(parsed(raw))
      expect(config.pageTranslation.providerId).toBe("a-deleted-provider")
      expect(config.languageDetection.providerId).toBe("a-deleted-provider")
      expect(config.selectionToolbar.customActions[0]?.providerId).toBe("a-deleted-provider")
      expect(config.selectionToolbar.noteSuggestion.actionId).toBe("a-deleted-action")
    })
  })

  describe("a setting", () => {
    it("falls back to its default and leaves the rest of its section", () => {
      const raw = userConfig()
      raw.selectionToolbar.opacity = "high"

      const { config, repairs } = parseConfig(raw)

      const expected = parsed(userConfig())
      expected.selectionToolbar.opacity = DEFAULT_CONFIG.selectionToolbar.opacity
      expect(config).toEqual(expected)
      expect(config.selectionToolbar.customActions.map((action) => action.id)).toEqual([
        "custom-a",
        "custom-b",
      ])
      expect(repairs).toMatchObject([{ path: "selectionToolbar.opacity", kind: "default" }])
    })

    it("in a list loses only the element that fails", () => {
      const raw = userConfig()
      raw.selectionToolbar.disabledSelectionToolbarPatterns = ["example.com", 42, "other.org"]

      const { config, repairs } = parseConfig(raw)

      const expected = userConfig()
      expected.selectionToolbar.disabledSelectionToolbarPatterns = ["example.com", "other.org"]
      expect(config).toEqual(parsed(expected))
      expect(repairs).toMatchObject([
        { path: "selectionToolbar.disabledSelectionToolbarPatterns.1", kind: "dropped" },
      ])
    })

    it("in a list keeps the valid elements when two fail and one is dropped before the other", () => {
      const raw = userConfig()
      const rule = (id: string) => ({ id, matches: [`${id}.example`] })
      // The first has no URL patterns and is dropped; the second loses its bad
      // ones, which it needs, and goes in the round after, at the first's index.
      raw.siteRules.userRules = [{ id: "r0" }, { id: "r1", matches: 5 }, rule("r2"), rule("r3")]

      const { config, repairs } = parseConfig(raw)

      const expected = userConfig()
      expected.siteRules.userRules = [rule("r2"), rule("r3")]
      expect(config).toEqual(parsed(expected))
      expect(repairs).toMatchObject([
        { path: "siteRules.userRules.0", kind: "dropped" },
        { path: "siteRules.userRules.1.matches", kind: "removed" },
        { path: "siteRules.userRules.0", kind: "dropped" },
      ])
    })

    it("keeps the custom prompts that are valid, and the one chosen, when two before them fail", () => {
      const raw = userConfig()
      const prompt = (id: string) => ({
        id,
        name: `Prompt ${id}`,
        systemPrompt: "",
        prompt: "{{input}}",
      })
      raw.pageTranslation.customPromptsConfig = {
        promptId: "p2",
        patterns: [
          { name: "No id", systemPrompt: "", prompt: "" },
          { ...prompt("p1"), name: 5 },
          prompt("p2"),
          prompt("p3"),
        ],
      }

      const { config } = parseConfig(raw)

      expect(config.pageTranslation.customPromptsConfig).toEqual({
        promptId: "p2",
        patterns: [prompt("p2"), prompt("p3")],
      })
    })

    it("in a list loses only an element with several parts that fail", () => {
      const raw = userConfig()
      const rule = (id: string) => ({ id, matches: [`${id}.example`] })
      // Half written: no id, no URL patterns.
      raw.siteRules.userRules = [{ description: "half-written" }, rule("r1"), rule("r2")]

      const { config, repairs } = parseConfig(raw)

      const expected = userConfig()
      expected.siteRules.userRules = [rule("r1"), rule("r2")]
      expect(config).toEqual(parsed(expected))
      expect(repairs).toMatchObject([{ path: "siteRules.userRules.0", kind: "dropped" }])
    })

    it("keeps the other custom prompts, and the one chosen, when one lacks several parts", () => {
      const raw = userConfig()
      const prompt = (id: string) => ({
        id,
        name: `Prompt ${id}`,
        systemPrompt: "",
        prompt: "{{input}}",
      })
      raw.pageTranslation.customPromptsConfig = {
        promptId: "p2",
        patterns: [{ id: "p1", name: "x" }, prompt("p2"), prompt("p3")],
      }

      const { config } = parseConfig(raw)

      expect(config.pageTranslation.customPromptsConfig).toEqual({
        promptId: "p2",
        patterns: [prompt("p2"), prompt("p3")],
      })
    })

    it("keeps the rest of the section when two custom prompts fail, one in several parts", () => {
      const raw = userConfig()
      const prompt = (id: string) => ({
        id,
        name: `Prompt ${id}`,
        systemPrompt: "",
        prompt: "{{input}}",
      })
      raw.pageTranslation.enabled = false
      raw.pageTranslation.providerId = OPENAI_ID
      raw.pageTranslation.customPromptsConfig = {
        promptId: "p3",
        patterns: [{ name: "x" }, { ...prompt("p2"), name: 5 }, prompt("p3")],
      }

      const { config } = parseConfig(raw)

      expect(config.pageTranslation).toMatchObject({
        enabled: false,
        providerId: OPENAI_ID,
        customPromptsConfig: { promptId: "p3", patterns: [prompt("p3")] },
      })
    })

    it("section that is not an object falls back to its default, alone", () => {
      const raw = userConfig()
      raw.floatingButton = "on"

      const { config, repairs } = parseConfig(raw)

      expect(config).toEqual(parsed(userConfig()))
      expect(repairs).toMatchObject([{ path: "floatingButton", kind: "default" }])
    })
  })

  it("repairs many broken parts at once and keeps every valid record", () => {
    const raw = userConfig()
    raw.floatingButton = null
    raw.selectionToolbar.opacity = "high"
    raw.providersConfig[providerIndex(raw, OPENAI_ID)].reasoning = "beyond-anything-known"
    raw.providersConfig.push({ id: "future-1", provider: "unknown", name: "x", enabled: true })
    raw.selectionToolbar.customActions[1].outputSchema = []
    raw.language = "fr"

    const { config, repairs } = parseConfig(raw)

    expect(configSchema.safeParse(config).success).toBe(true)
    expect(config.providersConfig.find((provider) => provider.id === OPENAI_ID)).toMatchObject({
      apiKey: "sk-user-openai",
      reasoning: "none",
    })
    expect(config.providersConfig.find((provider) => provider.id === GATEWAY_ID)).toMatchObject({
      apiKey: "sk-user-gateway",
    })
    expect(config.selectionToolbar.customActions.map((action) => action.id)).toEqual(["custom-a"])
    expect(config.language).toEqual(DEFAULT_CONFIG.language)
    expect(repairs.map((repair) => repair.path).sort()).toEqual(
      [
        "floatingButton",
        "language",
        `providersConfig.${providerIndex(raw, OPENAI_ID)}.reasoning`,
        `providersConfig.${raw.providersConfig.length - 1}`,
        "selectionToolbar.customActions.1",
        "selectionToolbar.opacity",
      ].sort(),
    )
  })

  it("reads a value that is not a config at all as the defaults", () => {
    expect(parseConfig("not a config")).toEqual({
      config: parsed(DEFAULT_CONFIG),
      repairs: [{ path: "", kind: "default", message: expect.any(String) }],
    })
    expect(parseConfig([]).config).toEqual(parsed(DEFAULT_CONFIG))
  })
})
