import type { ConfigSyncStorage } from "./engine"
import type { ConfigSyncState } from "./state"
import type { Config } from "@/types/config/config"
import type { ConfigMeta } from "@/types/config/meta"
import type { StoredConfig } from "@/utils/config/storage"
import { storage } from "#imports"
import { configSchema } from "@/types/config/config"
import { addBackup, isSameAsLatestBackup } from "@/utils/backup/storage"
import {
  backUpStoredConfigIfRepaired,
  readStoredConfig,
  setLocalConfig,
  setLocalConfigAndMeta,
} from "@/utils/config/storage"
import { EXTENSION_VERSION } from "@/utils/constants/app"
import { CONFIG_SCHEMA_VERSION } from "@/utils/constants/config"
import { CONFIG_SYNC_STATE_STORAGE_KEY } from "./constants"
import { expectConfigWrite, writeChangesNothing } from "./own-writes"
import { readConfigSyncState } from "./state"
import { changesCloudSyncedParts } from "./synced-parts"

export { CONFIG_SYNC_LOCKED_ITEM } from "./locked"

export const CONFIG_SYNC_STATE_ITEM = `local:${CONFIG_SYNC_STATE_STORAGE_KEY}` as const

export async function readStoredConfigSyncState(): Promise<ConfigSyncState> {
  return readConfigSyncState(await storage.getItem<unknown>(CONFIG_SYNC_STATE_ITEM))
}

/** Whether this browser ever kept a sync state: only a browser that had Beta on did. */
export async function hasStoredConfigSyncState(): Promise<boolean> {
  return (await storage.getItem<unknown>(CONFIG_SYNC_STATE_ITEM)) !== null
}

/** Keeps the config in the backups, unless the newest backup is the same. */
export async function backUpConfig(config: Config): Promise<void> {
  if (await isSameAsLatestBackup(config, CONFIG_SCHEMA_VERSION)) return
  await addBackup(config, EXTENSION_VERSION, CONFIG_SCHEMA_VERSION)
}

/**
 * Writes a config that is not a change the user made, through the normal
 * checked write, announced first so the change tracker skips it.
 */
export async function writeConfigAsOwnWrite(config: Config): Promise<void> {
  const parsed = configSchema.parse(config)
  expectConfigWrite(parsed)
  await setLocalConfig(parsed, { ownWrite: true })
}

/**
 * Writes the config Google Drive sync brought, from a page, as a write that
 * is not a change the user made. The change tracker notes none of it as a
 * change made now: with Beta on, what it brings of the parts cloud sync keeps
 * in step is counted at once as changes nothing noted (`reconcile`, from the
 * service's `onConfigChanged`), dated as `setLocalConfigFromDrive` says. A
 * record it takes out comes back from the cloud's copy once a sync the cloud
 * answers goes through: until then, Drive carries the config as it is. With
 * Beta off, it is counted when Beta goes on, as every change made then.
 * Announced only when it changes the stored value, as a write that changes
 * nothing fires no change to take the announcement back.
 */
export async function writeConfigFromDrive(
  config: Config,
  meta: Partial<ConfigMeta>,
): Promise<void> {
  const parsed = configSchema.parse(config)
  const stored = await readStoredConfig()
  if (!writeChangesNothing(parsed, stored?.raw)) expectConfigWrite(parsed, "drive")
  await setLocalConfigFromDrive(parsed, meta, stored)
}

/**
 * Writes what Google Drive sync brought over `stored`, announcing nothing (a
 * page writes it so when the background does not answer). What it changes of
 * the parts cloud sync keeps in step is dated to when the copy's browser last
 * changed them (`syncedPartsModifiedAt` in Drive's meta), or, for a copy from
 * a build that does not write it, to when the copy was saved: the latest its
 * values can have been made, on that browser's clock (`syncedPartsFromDrive`).
 * So a value older than the cloud's gives way to it, and a later one counts as
 * a change. What the user chose in the conflict dialog, which comes with no
 * copy's meta, is dated to when it is saved, on this browser's clock.
 */
export async function setLocalConfigFromDrive(
  config: Config,
  meta: Partial<ConfigMeta>,
  stored: StoredConfig | null,
): Promise<void> {
  const { syncedPartsModifiedAt: changedThere, syncedPartsFromDrive, ...rest } = meta
  const lastModifiedAt = rest.lastModifiedAt ?? Date.now()
  const changesSyncedParts = !!stored && changesCloudSyncedParts(stored.config, config)
  await setLocalConfigAndMeta(config, {
    ...rest,
    lastModifiedAt,
    ...(changesSyncedParts && {
      syncedPartsModifiedAt: changedThere ?? lastModifiedAt,
      syncedPartsFromDrive: syncedPartsFromDrive === true,
    }),
  })
}

/**
 * The engine's write of a config it landed: as `writeConfigAsOwnWrite`, but a
 * stored config that needed repairs was kept before the engine checked the
 * config is still the one it read (`keepRepairedConfig`), so nothing is read
 * between that check and this write.
 */
async function writeLandedConfig(config: Config): Promise<Config> {
  const parsed = configSchema.parse(config)
  expectConfigWrite(parsed)
  await setLocalConfig(parsed, { repairsKept: true, ownWrite: true })
  return parsed
}

/** The sync engine's storage in the background: the browser's local storage. */
export function createBrowserConfigSyncStorage(): ConfigSyncStorage {
  return {
    readState: readStoredConfigSyncState,
    writeState: async (state) => {
      await storage.setItem(CONFIG_SYNC_STATE_ITEM, state)
    },
    readConfig: async () => {
      const stored = await readStoredConfig()
      if (!stored) throw new Error("No config is stored")
      const lastModifiedAt = stored.lastModifiedAt ?? 0
      return {
        config: stored.config,
        lastModifiedAt,
        changedAt: stored.syncedPartsModifiedAt ?? lastModifiedAt,
        changedHere: !stored.syncedPartsFromDrive,
      }
    },
    writeConfig: writeLandedConfig,
    keepRepairedConfig: async () => {
      await backUpStoredConfigIfRepaired("config-sync")
    },
    backupConfig: backUpConfig,
  }
}
