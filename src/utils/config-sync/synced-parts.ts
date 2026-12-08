import type { RecordKind, SyncFields } from "./format"
import type { Config } from "@/types/config/config"
import type { ProviderConfig } from "@/types/config/provider"
import { dequal } from "dequal"
import { normalizeSelectionToolbarLists } from "@/utils/selection-toolbar-order"
import { RECORD_KINDS, recordKey } from "./format"

// The parts of a config cloud sync keeps in step: every record of the kinds
// in `RECORD_KINDS`, which is the AI actions, the built-in actions' settings,
// the providers but for their API keys and headers, the custom prompts, the
// site rules, the Built-in AI models' settings, and the settings `settings.ts`
// lists. Nothing here reads storage, so the pages and content scripts that
// write the config can import it.

// What of a provider stays on the device, and goes through Drive only. Left
// out of a config, it is not removed: clearing the field removes an API key
// (saved as "") or the headers (saved as {}), and a sync carries that like any
// other value. A provider cloud sync brought to a browser comes with neither.
const KEY_FIELDS = ["apiKey", "headers"] as const

// The actions and providers are taken over by hand in `keepCloudSyncedParts`:
// a provider takes Drive's API key and headers there.
const KINDS_TAKEN_BY_HAND: ReadonlySet<string> = new Set([
  "ai_action",
  "builtin_action",
  "provider",
])

/**
 * `target` with `source`'s records of the kind in place of its own, the ones
 * that can leave a config in `source`'s order.
 */
function withRecordsOf(recordKind: RecordKind, target: Config, source: Config): Config {
  const context = { account: null, keyStash: {} }
  const removals = new Map<string, null>()
  for (const id of recordKind.read(target).keys()) {
    if (recordKind.canRemove(id)) removals.set(id, null)
  }
  const emptied = recordKind.write(target, removals, context).config
  return recordKind.write(emptied, recordKind.read(source), context).config
}

/**
 * `incoming` (a config from Drive) with this device's cloud-synced parts in
 * place of its own: the AI actions, the built-in actions' settings, the
 * providers, which take the API key and headers `incoming` has for them, by
 * id, and keep their own where it has none, and every record of the other
 * kinds (`RECORD_KINDS`), the synced settings among them. What stays on a
 * device and every setting sync does not keep is Drive's.
 */
export function keepCloudSyncedParts(incoming: Config, local: Config): Config {
  const fromDrive = new Map(incoming.providersConfig.map((provider) => [provider.id, provider]))
  const providersConfig = local.providersConfig.map((provider) => {
    const driveProvider = fromDrive.get(provider.id) as Record<string, unknown> | undefined
    if (!driveProvider) return provider
    return {
      ...provider,
      ...(driveProvider.apiKey !== undefined && { apiKey: driveProvider.apiKey }),
      ...(driveProvider.headers !== undefined && { headers: driveProvider.headers }),
    } as ProviderConfig
  })
  let kept: Config = {
    ...incoming,
    providersConfig,
    // In step with these actions, as a parse would leave them, before this
    // device's own order lands on them below.
    selectionToolbar: normalizeSelectionToolbarLists({
      ...incoming.selectionToolbar,
      customActions: local.selectionToolbar.customActions,
      builtInActions: local.selectionToolbar.builtInActions,
    }),
  }
  for (const recordKind of RECORD_KINDS) {
    if (!KINDS_TAKEN_BY_HAND.has(recordKind.kind)) kept = withRecordsOf(recordKind, kept, local)
  }
  return kept
}

/**
 * `target`, its providers given the API key and headers `source` has for them
 * where they have none (see `KEY_FIELDS`). `target` itself when there is
 * nothing to give.
 */
export function fillProviderKeys(target: Config, source: Config): Config {
  const fromSource = new Map(source.providersConfig.map((provider) => [provider.id, provider]))
  let filled = false
  const providersConfig = target.providersConfig.map((provider) => {
    const other = fromSource.get(provider.id) as Record<string, unknown> | undefined
    const own = provider as Record<string, unknown>
    const missing = KEY_FIELDS.filter(
      (field) => own[field] === undefined && other?.[field] !== undefined,
    )
    if (missing.length === 0) return provider
    filled = true
    return {
      ...own,
      ...Object.fromEntries(missing.map((field) => [field, other![field]])),
    } as ProviderConfig
  })
  return filled ? { ...target, providersConfig } : target
}

/**
 * `target`, its providers' API key and headers cleared ("" and {}) where
 * `source` has them for the same provider: a removal a sync carries, as
 * leaving them out would not be (see `KEY_FIELDS`).
 */
export function clearProviderKeys(target: Config, source: Config): Config {
  const fromSource = new Map(source.providersConfig.map((provider) => [provider.id, provider]))
  return {
    ...target,
    providersConfig: target.providersConfig.map((provider) => {
      const other = fromSource.get(provider.id) as Record<string, unknown> | undefined
      return {
        ...provider,
        ...(other?.apiKey !== undefined && { apiKey: "" }),
        ...(other?.headers !== undefined && { headers: {} }),
      }
    }),
  }
}

/**
 * Whether what changed here since the last sync (`synced`) and what changed in
 * Drive's copy (`incoming`) go together with no question, where cloud sync is
 * on: here, nothing changed but what it keeps in step, and no provider has an
 * API key or headers both sides set to different values (one this browser
 * still has from the last sync gives way to Drive's).
 */
export function mergesWithDrive(local: Config, incoming: Config, synced: Config): boolean {
  const otherSettingsKept = dequal(
    { ...keepCloudSyncedParts(synced, local), providersConfig: local.providersConfig },
    local,
  )
  const fromDrive = new Map(incoming.providersConfig.map((provider) => [provider.id, provider]))
  const atSync = new Map(synced.providersConfig.map((provider) => [provider.id, provider]))
  const keysDiffer = local.providersConfig.some((provider) => {
    const other = fromDrive.get(provider.id) as Record<string, unknown> | undefined
    const before = atSync.get(provider.id) as Record<string, unknown> | undefined
    const own = provider as Record<string, unknown>
    return KEY_FIELDS.some(
      (field) =>
        own[field] !== undefined &&
        other?.[field] !== undefined &&
        !dequal(own[field], other[field]) &&
        !dequal(own[field], before?.[field]),
    )
  })
  return otherSettingsKept && !keysDiffer
}

/**
 * What `config` holds of the parts cloud sync keeps in step, record by record
 * and keyed by id as sync reads them (`RecordKind.read`): the order of a list
 * is no part of them, nor what stays on the device (API keys and headers, an
 * action's sample data, the account of a Notebase connection). Nor a field
 * sync sends only once it sees the user change it (`notedOnly`, a default
 * provider's description): what this dates is a change nothing noted, and
 * such a field never has one. Unless its kind tells what nobody chose
 * (`unchosen`, the toolbar's order): such a field has one, the first time
 * the device counts the kind.
 */
function syncedParts(config: Config) {
  const parts: Record<string, SyncFields> = {}
  for (const recordKind of RECORD_KINDS) {
    const dated = (id: string, field: string) =>
      recordKind.unchosen !== undefined || !recordKind.notedOnly?.(id, field)
    for (const [id, fields] of recordKind.read(config)) {
      parts[recordKey(recordKind.kind, id)] = Object.fromEntries(
        Object.entries(fields).filter(([field]) => dated(id, field)),
      )
    }
  }
  return parts
}

/** Whether `after` changes a part cloud sync keeps in step from `before`. */
export function changesCloudSyncedParts(before: Config, after: Config): boolean {
  return !dequal(syncedParts(before), syncedParts(after))
}
