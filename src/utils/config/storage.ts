import type { ConfigRepair } from "./repair"
import type { Config } from "@/types/config/config"
import type { ConfigMeta, ConfigValueAndMeta } from "@/types/config/meta"
import { storage } from "#imports"
import { configSchema } from "@/types/config/config"
import { addBackup, isInBackups } from "@/utils/backup/storage"
import { changesCloudSyncedParts } from "@/utils/config-sync/synced-parts"
import { EXTENSION_VERSION } from "@/utils/constants/app"
import { createLogger } from "@/utils/logging/logger"
import { CONFIG_SCHEMA_VERSION, CONFIG_STORAGE_KEY } from "../constants/config"
import { describeConfigRepairs, parseConfig } from "./repair"

const log = createLogger("config/storage")

export interface StoredConfig {
  /** As every reader gets it: each part that fails the schema repaired. */
  config: Config
  /** What was repaired; empty when the stored value was valid. */
  repairs: ConfigRepair[]
  /** The value as stored. */
  raw: unknown
  /** The schema version the stored value was written in. */
  schemaVersion: number
  /** When it was last written, if known. */
  lastModifiedAt: number | undefined
  /** What cloud sync dates a change of its parts it did not note to, if known (`ConfigMetaFields`). */
  syncedPartsModifiedAt: number | undefined
  /** Whether that date is a Google Drive copy's, on another browser's clock (`ConfigMetaFields`). */
  syncedPartsFromDrive: boolean
}

/**
 * Reads the stored config. A part that fails the schema is repaired on its own
 * (`parseConfig`); the rest is read as stored. Null when nothing is stored.
 */
export async function readStoredConfig(): Promise<StoredConfig | null> {
  const [raw, meta] = await Promise.all([
    storage.getItem<unknown>(`local:${CONFIG_STORAGE_KEY}`),
    storage.getMeta<ConfigMeta>(`local:${CONFIG_STORAGE_KEY}`),
  ])
  if (raw === null || raw === undefined) {
    return null
  }
  const { config, repairs } = parseConfig(raw)
  if (repairs.length > 0) {
    // Debug, not warn: readers run per translation batch, and only a write
    // makes the repair stick (and is logged then).
    log.debug("Stored config read with repairs", { repairs: describeConfigRepairs(repairs) })
  }
  return {
    config,
    repairs,
    raw,
    schemaVersion: meta?.schemaVersion ?? CONFIG_SCHEMA_VERSION,
    lastModifiedAt: meta?.lastModifiedAt,
    syncedPartsModifiedAt: meta?.syncedPartsModifiedAt,
    syncedPartsFromDrive: meta?.syncedPartsFromDrive === true,
  }
}

/**
 * Keeps a config that needed repairs as it was, before its repaired form is
 * written anywhere: it goes into the config backups, where the user can see
 * and restore it, and the log says what was repaired. Throws when it cannot
 * be kept, so the caller does not write over it.
 */
export async function backUpConfigBeforeRepairWrite(
  raw: unknown,
  schemaVersion: number,
  repairs: readonly ConfigRepair[],
  source: string,
): Promise<void> {
  if (repairs.length === 0) {
    return
  }
  log.warn("Config needed repairs; keeping the original in the backups", {
    source,
    repairs: describeConfigRepairs(repairs),
  })
  // Kept as found, which may not be a valid config of any version. Restoring
  // it repairs a broken part the same way again; a value that is not a config,
  // or lacks a whole part of one, is refused (`partsMissing`), and the copy is
  // there to be read.
  const original = raw as Config
  // Kept once: a value read again and again (a Google Drive file, at every
  // sync) does not push the other backups out.
  if (await isInBackups(original, schemaVersion)) {
    return
  }
  await addBackup(original, EXTENSION_VERSION, schemaVersion)
}

/**
 * `backUpConfigBeforeRepairWrite` for a value just read from the config's
 * storage key, written in the schema version stored with it.
 */
export async function backUpStoredConfigBeforeRepairWrite(
  raw: unknown,
  repairs: readonly ConfigRepair[],
  source: string,
): Promise<void> {
  if (repairs.length === 0) {
    return
  }
  const meta = await storage.getMeta<ConfigMeta>(`local:${CONFIG_STORAGE_KEY}`)
  await backUpConfigBeforeRepairWrite(
    raw,
    meta?.schemaVersion ?? CONFIG_SCHEMA_VERSION,
    repairs,
    source,
  )
}

/**
 * Before a write replaces the stored config: keeps the stored one if it needed
 * repairs. Returns it as read.
 */
export async function backUpStoredConfigIfRepaired(source: string): Promise<StoredConfig | null> {
  const stored = await readStoredConfig()
  if (stored && stored.repairs.length > 0) {
    await backUpConfigBeforeRepairWrite(stored.raw, stored.schemaVersion, stored.repairs, source)
  }
  return stored
}

export async function getLocalConfig() {
  const stored = await readStoredConfig()
  if (!stored) {
    log.warn("No config found in storage")
    return null
  }
  return stored.config
}

/**
 * Writes the config, as a change of the user's made through the background (a
 * Notebase connection made for a note's save, say): one that changes a part
 * cloud sync keeps in step moves `syncedPartsModifiedAt`, as a page's write
 * does (`writeConfigAtom`). A write that is no change of the user's (cloud
 * sync's own landing, the recovery reset) says so with `ownWrite`.
 *
 * A writer that kept a stored config that needed repairs itself
 * (`backUpStoredConfigIfRepaired`), before checking that the config is still
 * the one it read, says so with `repairsKept`: nothing is read again between
 * that check and the write.
 */
export async function setLocalConfig(
  config: Config,
  options: { repairsKept?: boolean; ownWrite?: boolean } = {},
) {
  const parsedConfig = configSchema.safeParse(config)
  if (!parsedConfig.success) {
    throw new Error("Config is invalid")
  }
  const stored = options.repairsKept ? null : await backUpStoredConfigIfRepaired("setLocalConfig")
  const changesSyncedParts =
    !options.ownWrite &&
    stored !== null &&
    changesCloudSyncedParts(stored.config, parsedConfig.data)
  await storage.setItem<Config>(`local:${CONFIG_STORAGE_KEY}`, parsedConfig.data)
  const writtenAt = Date.now()
  await storage.setMeta<Partial<ConfigMeta>>(`local:${CONFIG_STORAGE_KEY}`, {
    lastModifiedAt: writtenAt,
    ...(changesSyncedParts && { syncedPartsModifiedAt: writtenAt, syncedPartsFromDrive: false }),
  })
}

/** The stored config and its meta, with when the parts cloud sync keeps in step last changed here. */
export async function getLocalConfigAndMeta(): Promise<ConfigValueAndMeta> {
  try {
    const stored = await readStoredConfig()
    if (!stored) {
      throw new Error("Local config not found")
    }

    return {
      value: stored.config,
      meta: {
        schemaVersion: stored.schemaVersion,
        lastModifiedAt: stored.lastModifiedAt ?? Date.now(),
        ...(stored.syncedPartsModifiedAt !== undefined && {
          syncedPartsModifiedAt: stored.syncedPartsModifiedAt,
        }),
      },
    }
  } catch (error) {
    log.error("Failed to get local config", { error })
    throw error
  }
}

export async function setLocalConfigAndMeta(config: Config, meta: Partial<ConfigMeta>) {
  const lastModifiedAt = meta.lastModifiedAt ?? Date.now()
  const parsedConfig = configSchema.safeParse(config)
  if (!parsedConfig.success) {
    throw new Error("Config is invalid")
  }
  await backUpStoredConfigIfRepaired("setLocalConfigAndMeta")
  await storage.setItem<Config>(`local:${CONFIG_STORAGE_KEY}`, parsedConfig.data)
  await storage.setMeta<Partial<ConfigMeta>>(`local:${CONFIG_STORAGE_KEY}`, {
    ...meta,
    lastModifiedAt,
  })
}
