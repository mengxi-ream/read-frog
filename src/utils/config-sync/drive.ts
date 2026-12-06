import type { ConfigSyncState } from "./state"
import type { Config } from "@/types/config/config"
import { readStoredConfig } from "@/utils/config/storage"
import { readStoredConfigSyncState } from "./browser-storage"

// Google Drive sync goes on as it was. On a browser where cloud sync is on,
// though, the parts cloud sync keeps in step are its alone: an older Drive
// file must not put its versions of them back, where they would go up to the
// cloud. Where it is not on (Beta off, the switch off, signed out, stopped),
// Drive brings everything, and the background writes it as no change the user
// made (`writeConfigFromDrive`): once sync is on again, it goes up only as a
// change nothing noted, dated to when the user last changed those parts.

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
