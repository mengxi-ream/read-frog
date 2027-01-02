import type { ProviderConfig } from "@read-frog/providers"
import type { Config } from "@/types/config/config"
import type {
  SelectionToolbarBuiltInActionState,
  SelectionToolbarCustomAction,
  SelectionToolbarCustomActionNotebaseAccount,
  SelectionToolbarCustomActionNotebaseConnection,
} from "@/types/config/selection-toolbar"
import {
  DEFAULT_BUILT_IN_AI_PROVIDER_ID,
  DEFAULT_PROVIDER_CONFIG_LIST,
  providerConfigItemSchema,
  providerConfigSchemaList,
} from "@read-frog/providers"
import { dequal } from "dequal"
import {
  selectionToolbarBuiltInActionStateSchema,
  selectionToolbarCustomActionSchema,
} from "@/types/config/selection-toolbar"
import {
  BUILT_IN_ACTION_DEFAULT_SHORTCUTS,
  BUILT_IN_ACTION_KEYS,
  isBuiltInActionId,
  isBuiltInActionOnByDefault,
} from "@/utils/constants/custom-action"
import { layoutUsesCalls } from "@/utils/layout-calls/detect"
import { defaultProviderDescriptions } from "./default-descriptions"
import { builtInAiModelKind, pagePromptKind, siteRuleKind, subtitlePromptKind } from "./item-kinds"
import { settingKind } from "./settings"

// The sync format, version 2 (`CONFIG_SYNC_FORMAT`). It is defined here, by
// the extension, and only grows: a kind, a field or a way of writing a value
// is never changed or taken away, since devices of every older version read
// what this one writes. Version 2 came with layouts that call functions
// (`aiActionKind`); every other value is still of version 1. How the local
// config stores a setting can change freely; only the conversion below
// (local ↔ sync) follows it.
//
// A record is one item of a list the user keeps (an AI action, a built-in
// action, an API provider, a custom prompt, a site rule, what is set for a
// Built-in AI model), or one setting (`settings.ts`). It is known by its id and
// holds top-level fields, which the cloud merges one by one. What stays on this
// device is never in a record: the providers' API keys and request headers, an
// action's sample data, the account a Notebase connection was made with, and
// the settings `settings.ts` names. AnkiConnect's key is a setting, and syncs.

export type SyncJson = null | boolean | number | string | SyncJson[] | { [key: string]: SyncJson }

/** A record's fields as the sync format writes them. A field with no value is left out. */
export type SyncFields = Record<string, SyncJson>

/** What landing a record needs from this device. */
export interface LandingContext {
  /** The signed-in account: a Notebase connection made on another device is made with it here. */
  account: SelectionToolbarCustomActionNotebaseAccount | null
  /** API keys and headers of providers sync took away, by provider id (see `ConfigSyncState.keyStash`). */
  keyStash: Record<string, ProviderKeys>
}

export interface ProviderKeys {
  apiKey?: string
  headers?: Record<string, unknown>
}

export interface RecordWriteResult {
  config: Config
  /**
   * Ids whose fields this build cannot store. They are left as they were, but
   * for a setting that says what it is meanwhile (`settings.ts`).
   */
  rejected: string[]
  /** Keys of the providers this write removed, to keep for when they come back. */
  removedKeys: Record<string, ProviderKeys>
  /** Stashed keys this write gave back to providers that came back. */
  restoredKeys: string[]
}

export interface RecordKind {
  readonly kind: string
  /** Every record of this kind on this device, by id, in the sync format. */
  read: (config: Config) => Map<string, SyncFields>
  /** The fields this build knows in a record holding `fields`. Any other field is left alone. */
  knownFields: (fields: SyncFields) => readonly string[]
  /**
   * Every set of fields `knownFields` can give, by name, when it depends on
   * the record (providers: one per provider type). Left out: one set, named
   * "", of `knownFields({})`.
   */
  fieldSets?: () => Readonly<Record<string, readonly string[]>>
  /** The name of the set (see `fieldSets`) of a record holding `fields`. Left out: "". */
  fieldSetOf?: (fields: SyncFields) => string
  /**
   * For a record the user made: what this build makes of a field the record,
   * holding `fields`, lacks. That is what landing it would write, a default
   * the schema gives a missing field, or undefined for no value. Left out:
   * undefined.
   */
  missingValue?: (id: string, field: string, fields: SyncFields) => SyncJson | undefined
  /**
   * The lowest sync format that reads this value of the field right, for a
   * value an older format would misread (left out, or 1: any format reads
   * it). It goes with the value as its `minFormat`, so older builds lock the
   * record instead of misreading it (see `CONFIG_SYNC_FORMAT`). Worked out
   * from the value at every push, so a record pushed whole carries it too,
   * and a field put back to a value older builds read unlocks the record.
   */
  minFormatOf?: (field: string, value: SyncJson) => number
  /**
   * A fixed record: one every build knows at its defaults, a built-in action
   * or a default provider, whether this install started with it or not. Only
   * what the user changed from the defaults is synced, and it lands on this
   * build's defaults.
   */
  isFixed: (id: string) => boolean
  /** The fixed records (`isFixed`). */
  fixedIds: () => readonly string[]
  /**
   * For a fixed record, or one that cannot leave the config: whether `value`
   * (undefined: no value) is a default of the field. A kind may count more
   * than this build's own default: a setting counts every value a device may
   * hold though no user chose it (`unchosen`), of an older build too.
   */
  isDefault: (id: string, field: string, value: SyncJson | undefined) => boolean
  /** For such a record: this build's default for the field (undefined: no value). */
  defaultValue: (id: string, field: string) => SyncJson | undefined
  /** For such a record: all of it as this build starts it. */
  defaultFields: (id: string) => SyncFields
  /**
   * A field this device may hold a value of though the user never set it: a
   * default an older build wrote and none has brought up to date since (a
   * default provider's description). A difference nothing noted is no change
   * of the user's; it goes up only once the change tracker sees the user make
   * it (but see `unchosen`). Until the cloud has a change of it, a landing of
   * a fixed record leaves the device's value, but for a switch to another
   * account, which puts the default (`fixedRecordFields`). Left out: none.
   */
  notedOnly?: (id: string, field: string) => boolean
  /**
   * For a kind the cloud keeps whole, with no default left out (a setting):
   * whether `value` is one the device may hold though no user chose it: a
   * default of this build or of an older one, or a value that goes by the
   * device. While the cloud has had no change of the field, a difference
   * nothing noted in such a value is no change of the user's: the value stays
   * here and is not sent. Any other value nothing noted is the user's. Once
   * the cloud has a change of the field, the other rules decide.
   *
   * A `notedOnly` field of such a kind is counted this way once, the first
   * time this device counts the kind: what the device holds then is the
   * user's, unless it is such a value. Later, what a parse or a landing made
   * of it is not. Left out: no value is such a one.
   */
  unchosen?: (id: string, field: string, value: SyncJson | undefined) => boolean
  /**
   * Set for a kind the pages show no "needs an update" state for (`locked.ts`
   * names the kinds they do): the user can change a record of it whatever the
   * cloud holds. What the user changes in a record this build could not take
   * from the cloud (`unlandable`) is then noted like any other and goes up,
   * field by field, for the cloud to decide by time. The rest of the record
   * stays held back. One the cloud marked for a newer format sends nothing.
   */
  readonly alwaysEditable?: boolean
  /**
   * What `write` leaves in the config of a record whose fields this build
   * cannot store, when that is something of the kind's own (a setting's
   * `orElse`); undefined when the record stays as the device had it. Anything
   * else found there at a count is a change of the user's, which the tracker
   * noted or nothing did (one made with the Beta off, or that Google Drive
   * sync brought): the record is let go, and counted like any other.
   */
  heldBackFields?: (id: string) => SyncFields | undefined
  /**
   * Set for a kind whose records are settings, not things the user made. The
   * options page's count of what needs a newer build leaves them out: no page
   * could show which setting it is.
   */
  readonly isSetting?: boolean
  /**
   * Whether the record can leave the config. A built-in action cannot, nor a
   * setting: it goes back to its defaults.
   */
  canRemove: (id: string) => boolean
  /** Writes records into the config: their new fields, or null to remove them. */
  write: (
    config: Config,
    records: ReadonlyMap<string, SyncFields | null>,
    context: LandingContext,
  ) => RecordWriteResult
  /** A name to show for the record, when it has one. */
  label: (fields: SyncFields) => string | undefined
  /**
   * The records of other kinds that a record holding `fields` names: the provider a setting or
   * an action runs on, the providers the Translation Hub compares. A landing that writes the
   * record brings in a fixed one the config lacks (`landRecords`). Left out: none.
   */
  names?: (id: string, fields: SyncFields) => NamedRecord[]
}

export interface NamedRecord {
  kind: string
  id: string
}

/** The provider record an action's `providerId` names. */
function providerNamed(providerId: SyncJson | undefined): NamedRecord[] {
  return typeof providerId === "string" ? [{ kind: "provider", id: providerId }] : []
}

/**
 * A copy of a value as the cloud keeps it: an object leaves out a key whose
 * value is undefined, as the request that pushes it does. Otherwise the value
 * here never equals the one the cloud sends back, and goes out at every sync.
 * Anything else stays as it is, for the check before a push to judge.
 */
function toSyncJson(value: unknown): SyncJson {
  if (Array.isArray(value)) return value.map((item) => toSyncJson(item))
  if (typeof value !== "object" || value === null) return value as SyncJson
  const result: Record<string, SyncJson> = {}
  for (const [key, item] of Object.entries(value)) {
    if (item !== undefined) result[key] = toSyncJson(item)
  }
  return result
}

/** Drops fields with no value and copies the rest, so a record never shares objects with the config. */
function toSyncFields(source: Record<string, unknown>, fields: readonly string[]): SyncFields {
  const result: SyncFields = {}
  for (const field of fields) {
    const value = source[field]
    if (value !== undefined) {
      result[field] = toSyncJson(value)
    }
  }
  return result
}

/* ──────────────────────────────
  Notebase connection
  ────────────────────────────── */

// The account a connection was made with stays on the device that made it.
// Another device makes the same connection with its own signed-in account.
function connectionToSync(connection: SelectionToolbarCustomActionNotebaseConnection): SyncJson {
  const { connectedAccount: _account, ...rest } = connection
  return toSyncJson(rest)
}

function connectionFromSync(
  value: SyncJson | undefined,
  existing: SelectionToolbarCustomActionNotebaseConnection | undefined,
  account: SelectionToolbarCustomActionNotebaseAccount | null,
): Record<string, unknown> | undefined | null {
  if (value === undefined) return undefined
  if (typeof value !== "object" || value === null || Array.isArray(value)) return null
  const notebaseId = (value as Record<string, unknown>).notebaseId
  const connectedAccount =
    existing && existing.notebaseId === notebaseId ? existing.connectedAccount : account
  if (!connectedAccount) return null
  return { ...structuredClone(value), connectedAccount }
}

/* ──────────────────────────────
  AI actions
  ────────────────────────────── */

const AI_ACTION_FIELDS = [
  "name",
  "icon",
  "systemPrompt",
  "prompt",
  "outputSchema",
  "layout",
  "enabled",
  "providerId",
  "notebaseConnection",
  "shortcut",
  "saveDestination",
  "anki",
  "maimemo",
] as const

function aiActionToSync(action: SelectionToolbarCustomAction): SyncFields {
  const fields = toSyncFields(action, AI_ACTION_FIELDS)
  if (action.notebaseConnection) {
    fields.notebaseConnection = connectionToSync(action.notebaseConnection)
  }
  return fields
}

const aiActionKind: RecordKind = {
  kind: "ai_action",
  names: (_id, fields) => providerNamed(fields.providerId),
  read: (config) =>
    new Map(
      config.selectionToolbar.customActions.map((action) => [action.id, aiActionToSync(action)]),
    ),
  knownFields: () => AI_ACTION_FIELDS,
  missingValue: (id, field, fields) => {
    // The account of a connection is added as it lands, and no default of
    // another field hangs on the connection: it is left out of the check.
    const { notebaseConnection: _connection, ...rest } = fields
    const parsed = selectionToolbarCustomActionSchema.safeParse({ ...structuredClone(rest), id })
    return parsed.success ? toSyncFields(parsed.data, [field])[field] : undefined
  },
  // A build of format 1 takes any text for a layout, but has no functions. One
  // that calls them shows there as the plain list of fields, or without its
  // buttons, and a change made there would replace the layout here.
  minFormatOf: (field, value) =>
    field === "layout" && typeof value === "string" && layoutUsesCalls(value) ? 2 : 1,
  isFixed: () => false,
  fixedIds: () => [],
  isDefault: () => false,
  defaultValue: () => undefined,
  defaultFields: () => ({}),
  canRemove: () => true,
  label: (fields) => (typeof fields.name === "string" ? fields.name : undefined),
  write: (config, records, context) => {
    const rejected: string[] = []
    const existingById = new Map(
      config.selectionToolbar.customActions.map((action) => [action.id, action]),
    )
    const built = new Map<string, SelectionToolbarCustomAction | null>()
    for (const [id, fields] of records) {
      if (fields === null) {
        built.set(id, null)
        continue
      }
      const existing = existingById.get(id)
      const connection = connectionFromSync(
        fields.notebaseConnection,
        existing?.notebaseConnection,
        context.account,
      )
      const parsed = isBuiltInActionId(id)
        ? null
        : selectionToolbarCustomActionSchema.safeParse({
            ...structuredClone(fields),
            id,
            notebaseConnection: connection ?? undefined,
            // Stays on this device: the preview makes one when there is none.
            sampleData: existing?.sampleData,
          })
      if (connection === null || !parsed?.success) {
        rejected.push(id)
        continue
      }
      built.set(id, parsed.data)
    }

    const customActions: SelectionToolbarCustomAction[] = []
    for (const action of config.selectionToolbar.customActions) {
      if (!built.has(action.id)) {
        customActions.push(action)
        continue
      }
      const next = built.get(action.id)
      if (next) customActions.push(next)
      built.delete(action.id)
    }
    for (const next of built.values()) {
      if (next) customActions.push(next)
    }

    return {
      config: { ...config, selectionToolbar: { ...config.selectionToolbar, customActions } },
      rejected,
      removedKeys: {},
      restoredKeys: [],
    }
  },
}

/* ──────────────────────────────
  Built-in actions
  ────────────────────────────── */

const BUILT_IN_ACTION_FIELDS = [
  "enabled",
  "providerId",
  "notebaseConnection",
  "shortcut",
  "saveDestination",
  "anki",
  "maimemo",
] as const

type BuiltInActionsKey = keyof Config["selectionToolbar"]["builtInActions"]

const BUILT_IN_ACTION_IDS = Object.keys(
  BUILT_IN_ACTION_KEYS,
) as (keyof typeof BUILT_IN_ACTION_KEYS)[]

function builtInActionToSync(state: SelectionToolbarBuiltInActionState): SyncFields {
  const fields = toSyncFields(state, BUILT_IN_ACTION_FIELDS)
  if (state.notebaseConnection) {
    fields.notebaseConnection = connectionToSync(state.notebaseConnection)
  }
  return fields
}

const builtInActionKind: RecordKind = {
  kind: "builtin_action",
  names: (_id, fields) => providerNamed(fields.providerId),
  read: (config) =>
    new Map(
      BUILT_IN_ACTION_IDS.map((id) => [
        id,
        builtInActionToSync(config.selectionToolbar.builtInActions[BUILT_IN_ACTION_KEYS[id]]),
      ]),
    ),
  knownFields: () => BUILT_IN_ACTION_FIELDS,
  isFixed: () => true,
  fixedIds: () => BUILT_IN_ACTION_IDS,
  isDefault: (id, field, value) => {
    switch (field) {
      case "enabled":
        return value === isBuiltInActionOnByDefault(id)
      case "providerId":
        return value === DEFAULT_BUILT_IN_AI_PROVIDER_ID
      case "shortcut":
        // No key of its own means the action's default key.
        return (
          value === undefined ||
          value === BUILT_IN_ACTION_DEFAULT_SHORTCUTS[id as keyof typeof BUILT_IN_ACTION_KEYS]
        )
      default:
        return value === undefined
    }
  },
  defaultValue: (id, field) => {
    switch (field) {
      case "enabled":
        return isBuiltInActionOnByDefault(id)
      case "providerId":
        return DEFAULT_BUILT_IN_AI_PROVIDER_ID
      default:
        return undefined
    }
  },
  defaultFields: (id) => ({
    enabled: isBuiltInActionOnByDefault(id),
    providerId: DEFAULT_BUILT_IN_AI_PROVIDER_ID,
  }),
  canRemove: () => false,
  label: () => undefined,
  write: (config, records, context) => {
    const rejected: string[] = []
    const builtInActions = { ...config.selectionToolbar.builtInActions }
    for (const [id, fields] of records) {
      if (!isBuiltInActionId(id)) {
        rejected.push(id)
        continue
      }
      const key: BuiltInActionsKey = BUILT_IN_ACTION_KEYS[id]
      const existing = builtInActions[key]
      // A built-in action stays: one deleted elsewhere goes back to its defaults.
      const source = fields ?? builtInActionKind.defaultFields(id)
      const connection = connectionFromSync(
        source.notebaseConnection,
        existing.notebaseConnection,
        context.account,
      )
      const parsed = selectionToolbarBuiltInActionStateSchema.safeParse({
        ...structuredClone(source),
        notebaseConnection: connection ?? undefined,
      })
      if (connection === null || !parsed.success) {
        rejected.push(id)
        continue
      }
      builtInActions[key] = parsed.data
    }
    return {
      config: { ...config, selectionToolbar: { ...config.selectionToolbar, builtInActions } },
      rejected,
      removedKeys: {},
      restoredKeys: [],
    }
  },
}

/* ──────────────────────────────
  API providers
  ────────────────────────────── */

const PROVIDER_LOCAL_FIELDS = new Set(["id", "apiKey", "headers"])
const PROVIDER_BASE_FIELDS = ["name", "description", "enabled", "provider"] as const

const PROVIDER_FIELDS_BY_TYPE: ReadonlyMap<string, readonly string[]> = new Map(
  providerConfigSchemaList.map((schema) => [
    schema.shape.provider.value as string,
    Object.keys(schema.shape).filter((field) => !PROVIDER_LOCAL_FIELDS.has(field)),
  ]),
)

/**
 * The default providers, by id, taken from the defaults: the ones a fresh
 * install starts with and the ones older installs did
 * (`buildDefaultProviderConfigList`). The cloud keeps each as only the fields
 * the user changed from these defaults, so the format only grows: an id has to
 * stay here, with its defaults, even once fresh installs no longer start with
 * it. A test holds the list.
 */
const FIXED_PROVIDERS: ReadonlyMap<string, ProviderConfig> = new Map(
  DEFAULT_PROVIDER_CONFIG_LIST.map((provider) => [provider.id, provider]),
)

function providerToSync(provider: ProviderConfig): SyncFields {
  return toSyncFields(
    provider,
    Object.keys(provider).filter((field) => !PROVIDER_LOCAL_FIELDS.has(field)),
  )
}

const providerKind: RecordKind = {
  kind: "provider",
  read: (config) =>
    new Map(config.providersConfig.map((provider) => [provider.id, providerToSync(provider)])),
  knownFields: (fields) =>
    PROVIDER_FIELDS_BY_TYPE.get(fields.provider as string) ?? PROVIDER_BASE_FIELDS,
  fieldSets: () => ({ "": PROVIDER_BASE_FIELDS, ...Object.fromEntries(PROVIDER_FIELDS_BY_TYPE) }),
  fieldSetOf: (fields) =>
    PROVIDER_FIELDS_BY_TYPE.has(fields.provider as string) ? (fields.provider as string) : "",
  missingValue: (id, field, fields) => {
    const parsed = providerConfigItemSchema.safeParse({ ...structuredClone(fields), id })
    return parsed.success ? toSyncFields(parsed.data, [field])[field] : undefined
  },
  isFixed: (id) => FIXED_PROVIDERS.has(id),
  fixedIds: () => [...FIXED_PROVIDERS.keys()],
  // Written at install, in that install's language, and never brought up to
  // date: an install from before a description changed holds one this build
  // does not know, which would otherwise pass for the user's.
  notedOnly: (id, field) => field === "description" && FIXED_PROVIDERS.has(id),
  isDefault: (id, field, value) => {
    const defaults = FIXED_PROVIDERS.get(id) as Record<string, unknown> | undefined
    if (!defaults) return false
    if (field === "description" && typeof value === "string") {
      return defaultProviderDescriptions(defaults.provider as string).has(value)
    }
    return dequal(value, defaults[field])
  },
  defaultValue: (id, field) => {
    const defaults = FIXED_PROVIDERS.get(id) as Record<string, unknown> | undefined
    const value = defaults?.[field]
    return value === undefined ? undefined : toSyncJson(value)
  },
  defaultFields: (id) => {
    const defaults = FIXED_PROVIDERS.get(id)
    return defaults ? providerToSync(defaults) : {}
  },
  canRemove: () => true,
  label: (fields) => (typeof fields.name === "string" ? fields.name : undefined),
  write: (config, records, context) => {
    const rejected: string[] = []
    const removedKeys: Record<string, ProviderKeys> = {}
    const restoredKeys: string[] = []
    const existingById = new Map(config.providersConfig.map((provider) => [provider.id, provider]))
    const built = new Map<string, ProviderConfig | null>()

    for (const [id, fields] of records) {
      const existing = existingById.get(id)
      if (fields === null) {
        if (existing) {
          const keys = providerKeysOf(existing)
          if (keys) removedKeys[id] = keys
        }
        built.set(id, null)
        continue
      }
      // Keys stay on the device: the ones it has, or the ones kept from when
      // sync took the provider away.
      const stashed = existing ? undefined : context.keyStash[id]
      const keys = existing ? providerKeysOf(existing) : stashed
      const parsed = providerConfigItemSchema.safeParse({
        ...structuredClone(fields),
        id,
        ...(keys?.apiKey !== undefined && { apiKey: keys.apiKey }),
        ...(keys?.headers !== undefined && { headers: keys.headers }),
      })
      if (!parsed.success) {
        rejected.push(id)
        continue
      }
      if (stashed) restoredKeys.push(id)
      built.set(id, parsed.data)
    }

    const providersConfig: ProviderConfig[] = []
    for (const provider of config.providersConfig) {
      if (!built.has(provider.id)) {
        providersConfig.push(provider)
        continue
      }
      const next = built.get(provider.id)
      if (next) providersConfig.push(next)
      built.delete(provider.id)
    }
    for (const next of built.values()) {
      if (next) providersConfig.push(next)
    }

    return { config: { ...config, providersConfig }, rejected, removedKeys, restoredKeys }
  },
}

/** The API keys and headers of each provider in `config` that has some, by id. */
export function providerKeysIn(config: Config): Record<string, ProviderKeys> {
  const keys: Record<string, ProviderKeys> = {}
  for (const provider of config.providersConfig) {
    const found = providerKeysOf(provider)
    if (found) keys[provider.id] = found
  }
  return keys
}

function providerKeysOf(provider: ProviderConfig): ProviderKeys | undefined {
  const { apiKey, headers } = provider as { apiKey?: string; headers?: Record<string, unknown> }
  if (apiKey === undefined && headers === undefined) return undefined
  return {
    ...(apiKey !== undefined && { apiKey }),
    ...(headers !== undefined && { headers: structuredClone(headers) }),
  }
}

/**
 * The kinds of record this build syncs. The engine reads, compares, pushes and
 * lands every kind the same way, and `synced-parts.ts` reads them all from
 * here. A landing writes the kinds in this order. The settings come last: one
 * that selects a prompt, or lists the toolbar's items, is written against the
 * prompts and actions the config then holds (`writeSetting`), those of the
 * same landing among them. The order promises nothing else: a reference no
 * write checks, such as an action's provider, lands as named whether the
 * provider is there or not. A kind whose records the pages hold back while
 * they need a newer build is named in `locked.ts` too.
 */
export const RECORD_KINDS: readonly RecordKind[] = [
  aiActionKind,
  builtInActionKind,
  providerKind,
  pagePromptKind,
  subtitlePromptKind,
  siteRuleKind,
  builtInAiModelKind,
  settingKind,
]

export function getRecordKind(kind: string): RecordKind | undefined {
  return RECORD_KINDS.find((recordKind) => recordKind.kind === kind)
}

export type RecordKey = string

export function recordKey(kind: string, id: string): RecordKey {
  return `${kind}/${id}`
}

export function parseRecordKey(key: RecordKey): { kind: string; id: string } {
  const slash = key.indexOf("/")
  return { kind: key.slice(0, slash), id: key.slice(slash + 1) }
}

/** Every record on this device, in the sync format, by key. */
export function readLocalRecords(config: Config): Map<RecordKey, SyncFields> {
  const records = new Map<RecordKey, SyncFields>()
  for (const recordKind of RECORD_KINDS) {
    for (const [id, fields] of recordKind.read(config)) {
      records.set(recordKey(recordKind.kind, id), fields)
    }
  }
  return records
}

/**
 * The fields a record has a value of its own for: all of them for a record
 * the user made, only the ones that differ from the defaults for a fixed one.
 * This is what the cloud keeps of it.
 *
 * In a fixed record, `null` is a field the user left without a value where
 * the default has one (a default provider's reasoning level taken away, say).
 * No field of a fixed record holds `null` in the config itself.
 */
export function syncedValues(recordKind: RecordKind, id: string, fields: SyncFields): SyncFields {
  if (!recordKind.isFixed(id)) return fields
  const values: SyncFields = {}
  for (const field of recordKind.knownFields(fields)) {
    const value = fields[field]
    if (!recordKind.isDefault(id, field, value)) values[field] = value === undefined ? null : value
  }
  return values
}

/**
 * A fixed record's fields as the config holds them, from what the cloud keeps
 * of it: each field it has no value for is this device's default, or what the
 * device has when that is a default too (a description installed in another
 * language, say).
 *
 * A field that goes up only once seen changed (`notedOnly`) keeps what the
 * device has while the cloud has had no change of it (`changedInCloud`): it
 * is this device's own, as installed or as the user left it. Once the cloud
 * has had one, no value there is the default, as for any other field: a
 * reset made elsewhere comes here too. With nothing known of the cloud
 * (`changedInCloud` left out), as at a switch to another account, it is the
 * default as well.
 */
export function fixedRecordFields(
  recordKind: RecordKind,
  id: string,
  values: SyncFields,
  local: SyncFields | undefined,
  changedInCloud: (field: string) => boolean = () => true,
): SyncFields {
  const fields: SyncFields = {}
  const start = local ?? recordKind.defaultFields(id)
  const known = recordKind.knownFields({ ...start, ...values })
  for (const field of known) {
    let value: SyncJson | undefined
    if (Object.hasOwn(values, field)) {
      value = values[field] === null ? undefined : values[field]
    } else if (
      recordKind.isDefault(id, field, start[field]) ||
      (recordKind.notedOnly?.(id, field) && !changedInCloud(field))
    ) {
      value = start[field]
    } else {
      value = recordKind.defaultValue(id, field)
    }
    if (value !== undefined) fields[field] = value
  }
  return fields
}
