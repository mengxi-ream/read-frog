import { readStoredConfigSyncState } from "./browser-storage"
import { isConfigSyncActiveIn } from "./state"

export { isConfigSyncActiveIn }

// Google Drive sync goes on as it was. On a browser where cloud sync is on,
// though, the parts cloud sync keeps in step are its alone: an older Drive
// file must not put its versions of them back, where they would go up to the
// cloud. Where it is not on (the switch off, signed out, stopped, or not
// answered by the cloud yet), Drive brings everything, and the background
// writes it as no change the user made: once sync is on again, it goes up only
// as a change nothing noted, not as one made now (`writeConfigFromDrive` says
// how it is dated).

/** `isConfigSyncActiveIn` from storage. */
export async function isConfigSyncActive(): Promise<boolean> {
  return isConfigSyncActiveIn(await readStoredConfigSyncState())
}
