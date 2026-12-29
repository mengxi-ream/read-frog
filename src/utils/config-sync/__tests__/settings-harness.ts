import type { SyncFormatContext } from "../changes"
import type { LandingContext, SyncJson } from "../format"
import type { Device } from "./harness"
import type { Config } from "@/types/config/config"
import { dequal } from "dequal"
import { configSchema } from "@/types/config/config"
import { DEFAULT_CONFIG } from "@/utils/constants/config"
import { BUILT_IN_PAGE_TRANSLATE_PROMPT_IDS } from "@/utils/constants/prompt"
import { DEFAULT_FORMAT_CONTEXT } from "../changes"
import { RECORD_KINDS } from "../format"
import { SYNCED_SETTING_PATHS } from "../settings"

// For the scenarios of the settings and of the kinds added with them.

export const settingKind = RECORD_KINDS.find((recordKind) => recordKind.kind === "setting")!

/**
 * The build that synced the AI actions and the providers only (the first one
 * with cloud sync): every other kind is unknown to it.
 */
export const THREE_KINDS_BUILD: SyncFormatContext = {
  ...DEFAULT_FORMAT_CONTEXT,
  kinds: DEFAULT_FORMAT_CONTEXT.kinds.filter((recordKind) =>
    ["ai_action", "builtin_action", "provider"].includes(recordKind.kind),
  ),
}

export function settingOf(config: Config, id: string): SyncJson | undefined {
  return settingKind.read(config).get(id)?.value
}

/** `config` with the setting at `value`, written where the config keeps it. */
export function setSetting(config: Config, id: string, value: unknown): void {
  const path = SYNCED_SETTING_PATHS.get(id)
  if (!path) throw new Error(`No setting ${id}`)
  let target = config as unknown as Record<string, any>
  for (const key of path.slice(0, -1)) target = target[key]
  target[path.at(-1)!] = value
}

/** Every setting of a config, by id. */
export function settingsOf(config: Config): Record<string, SyncJson | undefined> {
  return Object.fromEntries([...settingKind.read(config)].map(([id, fields]) => [id, fields.value]))
}

interface PushedChange {
  kind: string
  id: string
  op: string
  fields?: Record<string, unknown>
}

export function pushedChanges(device: Device, since = 0): PushedChange[] {
  return device
    .server()
    .requests.slice(since)
    .flatMap((request) =>
      request.op === "push" ? (request.input as { changes: PushedChange[] }).changes : [],
    )
}

export function pushedKeys(device: Device, since = 0): string[] {
  return pushedChanges(device, since).map((change) => `${change.kind}/${change.id}`)
}

/** Everything a device's account was sent, as text. */
export function sentText(device: Device, since = 0): string {
  return JSON.stringify(device.server().requests.slice(since))
}

/** What the cloud holds of a setting, or undefined with no record of it. */
export function cloudSetting(device: Device, id: string): unknown {
  const record = device.server().record("setting", id)
  return record && !record.deletedAt ? record.data.value : undefined
}

/**
 * Everything of a config that sync keeps in step, by record key: the same on
 * every device of an account once they have all synced, but for the settings
 * no user chose, which each device keeps as it started.
 */
export function recordsOf(config: Config): Record<string, unknown> {
  const records: Record<string, unknown> = {}
  for (const recordKind of RECORD_KINDS) {
    for (const [id, fields] of recordKind.read(config)) {
      records[`${recordKind.kind}/${id}`] = fields
    }
  }
  return records
}

/* ──────────────────────────────
  The config schema's leaves, and values for them
  ────────────────────────────── */

export interface Schema {
  _zod: { def: Record<string, any> }
}

const WRAPPERS = new Set(["default", "prefault", "optional", "nullable", "catch", "readonly"])

export function unwrap(schema: Schema): Schema {
  let current = schema
  for (;;) {
    const def = current._zod.def
    if (WRAPPERS.has(def.type)) {
      current = def.innerType
    } else if (def.type === "pipe") {
      // A preprocess has the schema on its way out, a transform on its way in.
      current = def.in._zod.def.type === "transform" ? def.out : def.in
    } else {
      return current
    }
  }
}

function listedKeys(record: Record<string, any>): string[] | null {
  const keys = unwrap(record.keyType)._zod.def
  return keys.type === "enum" ? Object.values(keys.entries as Record<string, string>) : null
}

/** A schema's leaves by path: an object's keys and a map's listed keys go down, the rest is a leaf. */
export function leavesOf(schema: Schema, path: string[] = []): string[] {
  const def = unwrap(schema)._zod.def
  if (def.type === "object") {
    return Object.entries(def.shape as Record<string, Schema>).flatMap(([key, child]) =>
      leavesOf(child, [...path, key]),
    )
  }
  const keys = def.type === "record" ? listedKeys(def) : null
  if (keys) return keys.flatMap((key) => leavesOf(def.valueType, [...path, key]))
  return [path.join(".")]
}

function schemaAt(schema: Schema, path: readonly string[]): Schema {
  let current = schema
  for (const key of path) {
    const def = unwrap(current)._zod.def
    current = def.type === "record" ? def.valueType : def.shape[key]
  }
  return current
}

/** The values a schema lists (an enum's, a literal's), wherever in it. */
function listedValues(schema: Schema): SyncJson[] {
  const def = unwrap(schema)._zod.def
  if (def.type === "enum") return Object.values(def.entries as Record<string, string>)
  if (def.type === "literal") return [...(def.values as SyncJson[])]
  if (def.type === "union") return (def.options as Schema[]).flatMap(listedValues)
  if (def.type === "array") return listedValues(def.element).map((value) => [value])
  return []
}

const LANDING: LandingContext = { account: null, keyStash: {} }

// A little of everything a setting may hold.
const VALUE_POOL: SyncJson[] = [
  true,
  false,
  null,
  -30,
  1,
  2,
  7,
  12,
  40,
  80,
  250,
  700,
  1200,
  9000,
  45000,
  "",
  "Alt+Shift+1",
  "Alt+Shift+2",
  "Ctrl+Alt+9",
  "#123456",
  "serif",
  "zz-ZZ-TestNeural",
  ".chosen { color: red }",
  "some-provider-of-the-user",
  "some-action-of-the-user",
  ...BUILT_IN_PAGE_TRANSLATE_PROMPT_IDS,
  [],
  ["one.example"],
  ["one.example", "*.two.example"],
  ["translate"],
  [
    "speak",
    "translate",
    "default-dictionary",
    "default-sentence-analysis",
    "default-improve-writing",
  ],
]

const cache = new Map<string, SyncJson[]>()

/**
 * Values a default config takes for the setting that a user must have chosen:
 * not the one it starts with, nor any other a device may hold unchosen. Some
 * settings have none on a default config (a prompt in use, with no prompt).
 */
export function chosenValuesOf(id: string): SyncJson[] {
  const cached = cache.get(id)
  if (cached) return cached
  const path = SYNCED_SETTING_PATHS.get(id)
  if (!path) throw new Error(`No setting ${id}`)
  const config = configSchema.parse(structuredClone(DEFAULT_CONFIG))
  const candidates = [...listedValues(schemaAt(configSchema, path))]
  for (const value of VALUE_POOL) {
    if (!candidates.some((candidate) => dequal(candidate, value))) candidates.push(value)
  }
  const values = candidates.filter((value) => {
    if (settingKind.unchosen!(id, "value", value)) return false
    const result = settingKind.write(config, new Map([[id, { value }]]), LANDING)
    return !result.rejected.includes(id) && dequal(settingOf(result.config, id), value)
  })
  cache.set(id, values)
  return values
}

/** A config in which the user chose every setting that can be chosen on a default config. */
export function everySettingChosen(): Config {
  let config = configSchema.parse(structuredClone(DEFAULT_CONFIG))
  for (const id of SYNCED_SETTING_PATHS.keys()) {
    const value = chosenValuesOf(id)[0]
    if (value === undefined) continue
    config = settingKind.write(config, new Map([[id, { value }]]), LANDING).config
  }
  return configSchema.parse(config)
}
