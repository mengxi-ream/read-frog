import type { ConfigSyncState } from "./state"
import type { Config } from "@/types/config/config"
import { readStoredConfig } from "@/utils/config/storage"
import { readStoredConfigSyncState } from "./browser-storage"

// Google Drive sync goes on as it was. On a browser where cloud sync is on,
// though, the parts cloud sync keeps in step are its alone: an older Drive
// file must not put its versions of them back, where they would go up to the
// cloud. Where it is not on (Beta off, the switch off, signed out, stopped, or
// not answered by the cloud yet), Drive brings everything, and the background
// writes it as no change the user made: once sync is on again, it goes up only
// as a change nothing noted, not as one made now (`writeConfigFromDrive` says
// how it is dated).

/**
 * Whether cloud sync is on in this browser: Beta on, the switch on, signed in,
 * not stopped, and answered by the cloud at least once (`bindOnAnswer`): a
 * browser whose first sync got no answer (the network, a rate limit, another
 * account signing in) has nothing of its records in the cloud yet.
 */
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
