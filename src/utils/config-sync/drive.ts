import type { ConfigSyncState } from "./state"
import type { Config } from "@/types/config/config"
import type { ProviderConfig } from "@/types/config/provider"
import { readStoredConfig } from "@/utils/config/storage"
import { readStoredConfigSyncState } from "./browser-storage"

// Google Drive sync goes on as it was. On a device where cloud sync is on,
// though, the parts cloud sync keeps in step are its alone: an older Drive
// file must not put its versions of them back, where they would look like
// changes the user just made and go up to the cloud.

/** Whether cloud sync is on in this browser: Beta on, the switch on, signed in, not stopped. */
export function isConfigSyncActiveIn(state: ConfigSyncState, betaEnabled: boolean): boolean {
  return (
    betaEnabled &&
    state.enabled &&
    state.accountId !== null &&
    state.session !== null &&
    state.stop === null
  )
}

/** `isConfigSyncActiveIn` from storage; `config` is the stored config when the caller has it. */
export async function isConfigSyncActive(config?: Config): Promise<boolean> {
  const betaEnabled = (config ?? (await readStoredConfig())?.config)?.betaExperience.enabled
  if (betaEnabled !== true) return false
  return isConfigSyncActiveIn(await readStoredConfigSyncState(), true)
}

/**
 * `incoming` (a config from Drive) with this device's cloud-synced parts in
 * place of its own: the AI actions, the built-in actions' settings, and the
 * providers, whose API keys and headers still come from Drive, matched by id.
 * Every other setting is Drive's.
 *
 * A new kind of synced record needs a line here too.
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
