import type { ConfigSyncState } from "./state"
import type { Config } from "@/types/config/config"
import { readStoredConfig } from "@/utils/config/storage"
import { readStoredConfigSyncState } from "./browser-storage"

// Google Drive sync goes on as it was. On a browser that syncs them with an
// account, though, the parts cloud sync keeps in step are its alone: an older
// Drive file must not put its versions of them back, where they would look
// like changes the user just made and go up to the cloud.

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

/**
 * Whether the parts cloud sync keeps in step are its own on this browser, so
 * that Google Drive sync leaves them alone: Beta on, and the browser bound to
 * an account. The change tracker notes every change while Beta is on, so a
 * Drive copy written while sync waits (signed out, the switch off, stopped)
 * would go up as the user's own change once it syncs again.
 */
export function ownsSyncedPartsIn(state: ConfigSyncState, betaEnabled: boolean): boolean {
  return betaEnabled && state.accountId !== null
}

/** `ownsSyncedPartsIn` from storage; `config` is the stored config when the caller has it. */
export async function cloudSyncOwnsSyncedParts(config?: Config): Promise<boolean> {
  const betaEnabled = (config ?? (await readStoredConfig())?.config)?.betaExperience.enabled
  if (betaEnabled !== true) return false
  return ownsSyncedPartsIn(await readStoredConfigSyncState(), true)
}
