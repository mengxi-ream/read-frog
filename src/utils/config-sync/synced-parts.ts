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

/**
 * `incoming` (a config from Drive) with this device's cloud-synced parts in
 * place of its own: the AI actions, the built-in actions' settings, and the
 * providers, whose API keys and headers still come from `incoming`, matched
 * by id. Every other setting is Drive's, the toolbar's order brought in step
 * with these actions, as a parse would.
 */
export function keepCloudSyncedParts(incoming: Config, local: Config): Config {
  const fromDrive = new Map(incoming.providersConfig.map((provider) => [provider.id, provider]))
  const providersConfig = local.providersConfig.map((provider) => {
    const driveProvider = fromDrive.get(provider.id) as Record<string, unknown> | undefined
    if (!driveProvider) return provider
    const { apiKey: _apiKey, headers: _headers, ...synced } = provider as Record<string, unknown>
    return {
      ...synced,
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

// What of a provider stays on the device, and goes through Drive only.
const KEY_FIELDS = ["apiKey", "headers"] as const

/**
 * An API key, or the headers, of a provider both this browser and Drive's copy
 * have: the side's that changed it since the last sync, given `synced`, what
 * it was then. A provider the last sync did not find on both sides (`synced`
 * null) has no such value: there, the side with none has nothing to bring,
 * as a browser the provider reached through cloud sync has none for it. A
 * change on both sides to different values is a conflict, which `prefer`
 * settles.
 */
function mergeKeyField(
  here: unknown,
  drive: unknown,
  synced: { value: unknown } | null,
  prefer: "here" | "drive",
): { value: unknown; conflict: boolean } {
  const driveChanged = synced ? !dequal(drive, synced.value) : drive !== undefined
  const hereChanged = synced ? !dequal(here, synced.value) : here !== undefined
  if (!driveChanged) return { value: here, conflict: false }
  if (!hereChanged || dequal(here, drive)) return { value: drive, conflict: false }
  return { value: prefer === "here" ? here : drive, conflict: true }
}

/**
 * `local`'s providers, with the API keys and headers of each one Drive's copy
 * (`incoming`) also has put together with Drive's (`mergeKeyField`), against
 * `synced`, the config of the last sync (`recordOfSync`); null when there was
 * none with this Drive account. A provider unchanged is the same object.
 */
function mergeProviderKeys(
  local: Config,
  incoming: Config,
  synced: Config | null,
  prefer: "here" | "drive",
): { providersConfig: ProviderConfig[]; conflict: boolean } {
  const fromDrive = new Map(incoming.providersConfig.map((provider) => [provider.id, provider]))
  const atSync = new Map(synced?.providersConfig.map((provider) => [provider.id, provider]))
  let conflict = false
  const providersConfig = local.providersConfig.map((provider) => {
    const driveProvider = fromDrive.get(provider.id) as Record<string, unknown> | undefined
    if (!driveProvider) return provider
    const syncedProvider = atSync.get(provider.id) as Record<string, unknown> | undefined
    const here = provider as Record<string, unknown>
    let merged: Record<string, unknown> | undefined
    for (const field of KEY_FIELDS) {
      const result = mergeKeyField(
        here[field],
        driveProvider[field],
        syncedProvider ? { value: syncedProvider[field] } : null,
        prefer,
      )
      conflict ||= result.conflict
      if (dequal(result.value, here[field])) continue
      merged ??= { ...here }
      if (result.value === undefined) delete merged[field]
      else merged[field] = result.value
    }
    return merged ? (merged as ProviderConfig) : provider
  })
  return { providersConfig, conflict }
}

/**
 * What a sync brings here from Drive's copy (`incoming`) where cloud sync is
 * on: `keepCloudSyncedParts`, with each provider's API key and headers the
 * side's that changed them since the last sync (`synced`, null for none), and
 * Drive's where both did.
 */
export function mergeFromDrive(incoming: Config, local: Config, synced: Config | null): Config {
  return {
    ...keepCloudSyncedParts(incoming, local),
    providersConfig: mergeProviderKeys(local, incoming, synced, "drive").providersConfig,
  }
}

/**
 * `local`, to go up to Drive where cloud sync is on, with the API key and
 * headers Drive's copy (`incoming`) has for a provider that came here without
 * them since the last sync (`synced`): through cloud sync, which leaves them
 * on each device. Otherwise this browser's go up, as they are a change of its
 * own since. `local` itself when there is nothing to add.
 */
export function fillProviderKeys(local: Config, incoming: Config, synced: Config | null): Config {
  const { providersConfig } = mergeProviderKeys(local, incoming, synced, "here")
  return providersConfig.every((provider, index) => provider === local.providersConfig[index])
    ? local
    : { ...local, providersConfig }
}

/**
 * Whether what changed here since the last sync (`synced`) and what changed in
 * Drive's copy (`incoming`) go together with no question, where cloud sync is
 * on: here, only what it keeps in step changed, or an API key or headers that
 * Drive's copy did not change too.
 */
export function mergesWithDrive(local: Config, incoming: Config, synced: Config): boolean {
  const otherSettingsKept = dequal(
    { ...keepCloudSyncedParts(synced, local), providersConfig: local.providersConfig },
    local,
  )
  return otherSettingsKept && !mergeProviderKeys(local, incoming, synced, "drive").conflict
}

/**
 * What a sync with Drive records as its last (`synced` above): Drive's copy,
 * with only the providers this browser has once it is done (`here`). A
 * provider Drive's copy had that did not come here has no API key or headers
 * that both sides agreed on, so one that comes later through cloud sync
 * without them takes Drive's (`fillProviderKeys`), rather than taking them
 * away from Drive.
 */
export function recordOfSync(drive: Config, here: Config): Config {
  const ids = new Set(here.providersConfig.map((provider) => provider.id))
  return {
    ...drive,
    providersConfig: drive.providersConfig.filter((provider) => ids.has(provider.id)),
  }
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
