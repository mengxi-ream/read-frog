import type { Config } from "@/types/config/config"
import type { ProviderConfig } from "@/types/config/provider"
import { dequal } from "dequal"

// The parts of a config cloud sync keeps in step: the AI actions, the built-in
// actions' settings, and the providers but for their API keys and headers.
// A new kind of synced record needs a line in each function here. Nothing here
// reads storage, so the pages and content scripts that write the config can
// import it.

/**
 * `incoming` (a config from Drive) with this device's cloud-synced parts in
 * place of its own: the AI actions, the built-in actions' settings, and the
 * providers, whose API keys and headers still come from Drive, matched by id.
 * Every other setting is Drive's.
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
    selectionToolbar: {
      ...incoming.selectionToolbar,
      customActions: local.selectionToolbar.customActions,
      builtInActions: local.selectionToolbar.builtInActions,
    },
  }
}

/** What `config` holds of the parts cloud sync keeps in step, as sync sends them. */
function syncedParts(config: Config) {
  return {
    customActions: config.selectionToolbar.customActions.map(
      ({ sampleData: _sampleData, ...action }) => action,
    ),
    builtInActions: config.selectionToolbar.builtInActions,
    providers: config.providersConfig.map((provider) => {
      const { apiKey: _apiKey, headers: _headers, ...synced } = provider as Record<string, unknown>
      return synced
    }),
  }
}

/** Whether `after` changes a part cloud sync keeps in step from `before`. */
export function changesCloudSyncedParts(before: Config, after: Config): boolean {
  return !dequal(syncedParts(before), syncedParts(after))
}
