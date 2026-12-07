import type { Config } from "@/types/config/config"
import type { ProviderConfig } from "@/types/config/provider"
import { dequal } from "dequal"
import { normalizeSelectionToolbarLists } from "@/utils/selection-toolbar-order"
import { getRecordKind } from "./format"

// The parts of a config cloud sync keeps in step: the AI actions, the built-in
// actions' settings, and the providers but for their API keys and headers.
// A new kind of synced record needs a line in each function here. Nothing here
// reads storage, so the pages and content scripts that write the config can
// import it.

// What of a provider stays on the device, and goes through Drive only. Left
// out of a config, it is not removed: clearing the field removes an API key
// (saved as "") or the headers (saved as {}), and a sync carries that like any
// other value. A provider cloud sync brought to a browser comes with neither.
const KEY_FIELDS = ["apiKey", "headers"] as const

/**
 * `incoming` (a config from Drive) with this device's cloud-synced parts in
 * place of its own: the AI actions, the built-in actions' settings, and the
 * providers, which take the API key and headers `incoming` has for them, by
 * id, and keep their own where it has none. Every other setting is Drive's,
 * the toolbar's order brought in step with these actions, as a parse would.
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
  return {
    ...incoming,
    providersConfig,
    selectionToolbar: normalizeSelectionToolbarLists({
      ...incoming.selectionToolbar,
      customActions: local.selectionToolbar.customActions,
      builtInActions: local.selectionToolbar.builtInActions,
    }),
  }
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

/** A Notebase connection as sync sends it: the account it was made with stays here. */
function withoutAccount(connection: unknown): unknown {
  if (typeof connection !== "object" || connection === null) return connection
  const { connectedAccount: _account, ...rest } = connection as Record<string, unknown>
  return rest
}

/**
 * What `config` holds of the parts cloud sync keeps in step, record by record
 * and keyed by id as sync reads them (`readLocalRecords`): the order of a list
 * is no part of them, nor what stays on the device (API keys and headers, an
 * action's sample data, the account of a Notebase connection), nor a field
 * sync sends only once it sees the user change it (`notedOnly`, a default
 * provider's description): what this dates is a change nothing noted, and
 * such a field never has one.
 */
function syncedParts(config: Config) {
  const actions = config.selectionToolbar.customActions.map(
    ({ sampleData: _sampleData, notebaseConnection, ...action }) =>
      [action.id, { ...action, notebaseConnection: withoutAccount(notebaseConnection) }] as const,
  )
  const builtInActions = Object.entries(config.selectionToolbar.builtInActions).map(
    ([id, { notebaseConnection, ...state }]) =>
      [id, { ...state, notebaseConnection: withoutAccount(notebaseConnection) }] as const,
  )
  const providerKind = getRecordKind("provider")
  const providers = config.providersConfig.map((provider) => {
    const { apiKey: _apiKey, headers: _headers, ...synced } = provider as Record<string, unknown>
    for (const field of Object.keys(synced)) {
      if (providerKind?.notedOnly?.(provider.id, field)) delete synced[field]
    }
    return [provider.id, synced] as const
  })
  // As JSON, as sync sends it: a field left undefined is no value.
  return JSON.parse(
    JSON.stringify({
      actions: Object.fromEntries(actions),
      builtInActions: Object.fromEntries(builtInActions),
      providers: Object.fromEntries(providers),
    }),
  ) as unknown
}

/** Whether `after` changes a part cloud sync keeps in step from `before`. */
export function changesCloudSyncedParts(before: Config, after: Config): boolean {
  return !dequal(syncedParts(before), syncedParts(after))
}
