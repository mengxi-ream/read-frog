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
 * providers, whose API keys and headers still come from Drive, matched by id.
 * Every other setting is Drive's, the toolbar's order brought in step with
 * these actions, as a parse would.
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

/**
 * Whether `local` differs from `incoming` (a config from Drive) only in what
 * cloud sync keeps in step: with this device's cloud-synced parts in place of
 * its own, `incoming` is `local` (`keepCloudSyncedParts`). A provider missing
 * from `incoming` had no API key or headers there, so any it has here are a
 * difference.
 */
export function differsOnlyInCloudSyncedParts(local: Config, incoming: Config): boolean {
  const known = new Set(incoming.providersConfig.map((provider) => provider.id))
  const keyedHereOnly = local.providersConfig.some((provider) => {
    const { apiKey, headers } = provider as { apiKey?: unknown; headers?: unknown }
    return !known.has(provider.id) && (apiKey !== undefined || headers !== undefined)
  })
  return !keyedHereOnly && dequal(keepCloudSyncedParts(incoming, local), local)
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
