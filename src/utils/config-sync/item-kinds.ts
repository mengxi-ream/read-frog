import type { RecordKind, RecordWriteResult, SyncFields, SyncJson } from "./format"
import type { Config } from "@/types/config/config"
import type { SiteRule } from "@/types/config/site-rules"
import type { TranslatePromptObj } from "@/types/config/translate"
import { dequal } from "dequal"
import { builtInAiConfigSchema } from "@/types/config/built-in-ai"
import { siteRuleSchema } from "@/types/config/site-rules"
import { subtitleCustomPromptsConfigSchema } from "@/types/config/subtitles"
import { pageCustomPromptsConfigSchema } from "@/types/config/translate"
import { DEFAULT_TRANSLATE_PROMPT_ID } from "@/utils/constants/prompt"

// The lists of things the user makes that sync as one record per item, beside
// the AI actions and providers of `format.ts`: the custom translation prompts
// (the page's and the subtitles' are two lists), the user's site rules, and
// what the user set for a Built-in AI model. The order of a list is not
// synced: an item from elsewhere goes at the end.

const WRITTEN: Pick<RecordWriteResult, "removedKeys" | "restoredKeys"> = {
  removedKeys: {},
  restoredKeys: [],
}

/**
 * `items`, each one `built` names replaced or (null) taken out, the new ones
 * at the end. Every item of an id `built` names goes: a list may hold two of
 * one id (the editors refuse that, an imported config can have it), and the
 * record sync reads is the last.
 */
function mergeById<T extends { id: string }>(
  items: readonly T[],
  built: Map<string, T | null>,
): T[] {
  const left = new Map(built)
  const merged: T[] = []
  for (const item of items) {
    if (!left.has(item.id)) {
      if (!built.has(item.id)) merged.push(item)
      continue
    }
    const next = left.get(item.id)
    if (next) merged.push(next)
    left.delete(item.id)
  }
  for (const next of left.values()) {
    if (next) merged.push(next)
  }
  return merged
}

/** The fields `names` lists that `item` has a value of. */
function fieldsOf<T extends object>(item: T, names: readonly (keyof T & string)[]): SyncFields {
  const fields: SyncFields = {}
  for (const name of names) {
    const value = item[name]
    if (value !== undefined) fields[name] = structuredClone(value) as SyncJson
  }
  return fields
}

/* ──────────────────────────────
  Custom translation prompts
  ────────────────────────────── */

const PROMPT_FIELDS = ["name", "systemPrompt", "prompt"] as const

type PromptsPart = "pageTranslation" | "videoSubtitles"

function promptKind(
  kind: string,
  part: PromptsPart,
  schema: typeof pageCustomPromptsConfigSchema,
): RecordKind {
  return {
    kind,
    read: (config) =>
      new Map(
        config[part].customPromptsConfig.patterns.map((prompt) => [
          prompt.id,
          fieldsOf(prompt, PROMPT_FIELDS),
        ]),
      ),
    knownFields: () => PROMPT_FIELDS,
    isFixed: () => false,
    fixedIds: () => [],
    isDefault: () => false,
    defaultValue: () => undefined,
    defaultFields: () => ({}),
    canRemove: () => true,
    alwaysEditable: true,
    label: (fields) => (typeof fields.name === "string" ? fields.name : undefined),
    write: (config, records) => {
      const rejected: string[] = []
      const built = new Map<string, TranslatePromptObj | null>()
      for (const [id, fields] of records) {
        if (fields === null) {
          built.set(id, null)
          continue
        }
        // The config's own schema judges, on a list of this prompt alone. It
        // renames an id kept for a built-in prompt rather than refuse it,
        // which is no way to store the record.
        const parsed = schema.safeParse({
          promptId: DEFAULT_TRANSLATE_PROMPT_ID,
          patterns: [{ ...structuredClone(fields), id }],
        })
        const prompt = parsed.success ? parsed.data.patterns[0] : undefined
        if (prompt?.id !== id) {
          rejected.push(id)
          continue
        }
        built.set(id, prompt)
      }
      const current = config[part].customPromptsConfig
      const patterns = mergeById(current.patterns, built)
      // The prompt in use went: the schema takes no selection of a prompt that
      // is not there, so the default one is in use again.
      const promptId = schema.safeParse({ promptId: current.promptId, patterns }).success
        ? current.promptId
        : DEFAULT_TRANSLATE_PROMPT_ID
      return {
        config: {
          ...config,
          [part]: { ...config[part], customPromptsConfig: { promptId, patterns } },
        },
        rejected,
        ...WRITTEN,
      }
    },
  }
}

export const pagePromptKind = promptKind(
  "prompt_page",
  "pageTranslation",
  pageCustomPromptsConfigSchema,
)

export const subtitlePromptKind = promptKind(
  "prompt_subtitle",
  "videoSubtitles",
  subtitleCustomPromptsConfigSchema,
)

/* ──────────────────────────────
  Site rules
  ────────────────────────────── */

/**
 * A rule's keys and the fields that hold them, both ways. A field name has no
 * dot, which a rule key may: the two are matched here, never worked out from
 * one another. A field name is a name of the sync format and stays, whatever
 * its key is renamed to; a test holds the names, and that every key of the
 * rule schema is here.
 */
export const SITE_RULE_FIELDS: readonly (readonly [key: keyof SiteRule, field: string])[] = [
  ["description", "description"],
  ["matches", "matches"],
  ["excludeMatches", "excludeMatches"],
  ["contentTypes", "contentTypes"],
  ["excludeSelectors", "excludeSelectors"],
  ["excludeSelectors.add", "excludeSelectors_add"],
  ["excludeSelectors.remove", "excludeSelectors_remove"],
  ["includeSelectors", "includeSelectors"],
  ["includeSelectors.add", "includeSelectors_add"],
  ["includeSelectors.remove", "includeSelectors_remove"],
  ["forceBlockNodeSelectors", "forceBlockNodeSelectors"],
  ["forceBlockNodeSelectors.add", "forceBlockNodeSelectors_add"],
  ["forceBlockNodeSelectors.remove", "forceBlockNodeSelectors_remove"],
  ["forceBlockStyleSelectors", "forceBlockStyleSelectors"],
  ["forceBlockStyleSelectors.add", "forceBlockStyleSelectors_add"],
  ["forceBlockStyleSelectors.remove", "forceBlockStyleSelectors_remove"],
  ["forceInlineNodeSelectors", "forceInlineNodeSelectors"],
  ["forceInlineNodeSelectors.add", "forceInlineNodeSelectors_add"],
  ["forceInlineNodeSelectors.remove", "forceInlineNodeSelectors_remove"],
  ["forceInlineStyleSelectors", "forceInlineStyleSelectors"],
  ["forceInlineStyleSelectors.add", "forceInlineStyleSelectors_add"],
  ["forceInlineStyleSelectors.remove", "forceInlineStyleSelectors_remove"],
  ["preserveTextSelectors", "preserveTextSelectors"],
  ["preserveTextSelectors.add", "preserveTextSelectors_add"],
  ["preserveTextSelectors.remove", "preserveTextSelectors_remove"],
  ["atomSelectors", "atomSelectors"],
  ["atomSelectors.add", "atomSelectors_add"],
  ["atomSelectors.remove", "atomSelectors_remove"],
  ["walkHiddenSelectors", "walkHiddenSelectors"],
  ["walkHiddenSelectors.add", "walkHiddenSelectors_add"],
  ["walkHiddenSelectors.remove", "walkHiddenSelectors_remove"],
  ["dontWalkTags.add", "dontWalkTags_add"],
  ["dontWalkTags.remove", "dontWalkTags_remove"],
  ["dontWalkButTranslateTags.add", "dontWalkButTranslateTags_add"],
  ["dontWalkButTranslateTags.remove", "dontWalkButTranslateTags_remove"],
  ["mainContentIgnoreTags.add", "mainContentIgnoreTags_add"],
  ["mainContentIgnoreTags.remove", "mainContentIgnoreTags_remove"],
  ["forceBlockTags.add", "forceBlockTags_add"],
  ["forceBlockTags.remove", "forceBlockTags_remove"],
  ["forceInlineTranslationTags.add", "forceInlineTranslationTags_add"],
  ["forceInlineTranslationTags.remove", "forceInlineTranslationTags_remove"],
  ["minCharacters", "minCharacters"],
  ["minWords", "minWords"],
  ["injectIntoIframes", "injectIntoIframes"],
  ["reflowLatexmlTextBoxes", "reflowLatexmlTextBoxes"],
  ["injectedCss", "injectedCss"],
  ["injectedCss.add", "injectedCss_add"],
  ["manga", "manga"],
  ["enabled", "enabled"],
]

const SITE_RULE_FIELD_NAMES = SITE_RULE_FIELDS.map(([, field]) => field)
const SITE_RULE_KEY_BY_FIELD: ReadonlyMap<string, string> = new Map(
  SITE_RULE_FIELDS.map(([key, field]) => [field, key]),
)

function siteRuleToSync(rule: SiteRule): SyncFields {
  const fields: SyncFields = {}
  for (const [key, field] of SITE_RULE_FIELDS) {
    const value = rule[key]
    if (value !== undefined) fields[field] = structuredClone(value) as SyncJson
  }
  return fields
}

export const siteRuleKind: RecordKind = {
  kind: "site_rule",
  read: (config) =>
    new Map(config.siteRules.userRules.map((rule) => [rule.id, siteRuleToSync(rule)])),
  knownFields: () => SITE_RULE_FIELD_NAMES,
  isFixed: () => false,
  fixedIds: () => [],
  isDefault: () => false,
  defaultValue: () => undefined,
  defaultFields: () => ({}),
  canRemove: () => true,
  alwaysEditable: true,
  label: (fields) => (typeof fields.description === "string" ? fields.description : undefined),
  write: (config, records) => {
    const rejected: string[] = []
    const built = new Map<string, SiteRule | null>()
    for (const [id, fields] of records) {
      if (fields === null) {
        built.set(id, null)
        continue
      }
      const rule: Record<string, unknown> = { id }
      for (const [field, value] of Object.entries(fields)) {
        const key = SITE_RULE_KEY_BY_FIELD.get(field)
        if (key !== undefined) rule[key] = structuredClone(value)
      }
      const parsed = siteRuleSchema.safeParse(rule)
      // Read back as given, or the rule here is not the cloud's.
      if (!parsed.success || !dequal(siteRuleToSync(parsed.data), fields)) {
        rejected.push(id)
        continue
      }
      built.set(id, parsed.data)
    }
    return {
      config: {
        ...config,
        siteRules: {
          ...config.siteRules,
          userRules: mergeById(config.siteRules.userRules, built),
        },
      },
      rejected,
      ...WRITTEN,
    }
  },
}

/* ──────────────────────────────
  Built-in AI models
  ────────────────────────────── */

const BUILT_IN_AI_MODEL_FIELDS = ["reasoning"] as const

type BuiltInAiModelSettings = Config["builtInAi"]["models"][string]

export const builtInAiModelKind: RecordKind = {
  kind: "builtin_ai_model",
  read: (config) =>
    new Map(
      Object.entries(config.builtInAi.models).map(([id, settings]) => [
        id,
        fieldsOf(settings, BUILT_IN_AI_MODEL_FIELDS),
      ]),
    ),
  knownFields: () => BUILT_IN_AI_MODEL_FIELDS,
  isFixed: () => false,
  fixedIds: () => [],
  isDefault: () => false,
  defaultValue: () => undefined,
  defaultFields: () => ({}),
  canRemove: () => true,
  alwaysEditable: true,
  isSetting: true,
  label: () => undefined,
  write: (config, records) => {
    const rejected: string[] = []
    const models: Record<string, BuiltInAiModelSettings> = { ...config.builtInAi.models }
    for (const [id, fields] of records) {
      if (fields === null) {
        delete models[id]
        continue
      }
      // Assigned as a key below, it would set the object's prototype.
      if (id === "__proto__") {
        rejected.push(id)
        continue
      }
      const parsed = builtInAiConfigSchema.safeParse({
        models: { [id]: structuredClone(fields) },
      })
      const settings = parsed.success ? parsed.data.models[id] : undefined
      if (!settings || !dequal(settings, fields)) {
        rejected.push(id)
        continue
      }
      models[id] = settings
    }
    return {
      config: { ...config, builtInAi: { ...config.builtInAi, models } },
      rejected,
      ...WRITTEN,
    }
  },
}
