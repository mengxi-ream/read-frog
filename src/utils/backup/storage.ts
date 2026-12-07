import type { ConfigBackup, ConfigBackupMetadata, ConfigBackupWithMetadata } from "@/types/backup"
import type { Config } from "@/types/config/config"
import { dequal } from "dequal"
import { storage } from "#imports"
import { BACKUP_ID_PREFIX, MAX_BACKUPS_COUNT } from "@/utils/constants/backup"
import { CONFIG_SCHEMA_VERSION } from "@/utils/constants/config"
import { getRandomUUID } from "@/utils/crypto-polyfill"
import { createLogger } from "@/utils/logging/logger"

const log = createLogger("backup/storage")

/**
 * Generate a unique ID for a backup based on timestamp
 */
function generateBackupId(timestamp: number): string {
  const uuid = getRandomUUID()
  return `${BACKUP_ID_PREFIX}_${timestamp}_${uuid}`
}

/**
 * Get all backups sorted by timestamp (newest first)
 */
export async function getAllBackupsWithMetadata(): Promise<Array<ConfigBackupWithMetadata>> {
  const backupIds = (await storage.getItem<string[]>("local:backup_ids")) ?? []

  const backups: Array<ConfigBackupWithMetadata> = []

  for (const id of backupIds) {
    const backup = await storage.getItem<ConfigBackup>(`local:${id}`)
    const metadata = await storage.getMeta<ConfigBackupMetadata>(`local:${id}`)

    if (backup && metadata) {
      backups.push({ ...backup, metadata, id })
    }
  }

  // Sort by timestamp descending (newest first)
  return backups.sort((a, b) => b.metadata.createdAt - a.metadata.createdAt)
}

/**
 * Check if config is the same as the latest backup
 */
export async function isSameAsLatestBackup(
  config: Config,
  configSchemaVersion: number,
): Promise<boolean> {
  const backupsWithMetadata = await getAllBackupsWithMetadata()
  if (backupsWithMetadata.length === 0) {
    return false
  }

  const latestBackupWithMetadata = backupsWithMetadata[0]

  // Compare schema version
  if (latestBackupWithMetadata!.schemaVersion !== configSchemaVersion) {
    return false
  }

  return dequal(latestBackupWithMetadata!.config, config)
}

/**
 * Whether a backup, the newest or an older one, holds exactly `config` written
 * in `configSchemaVersion`.
 */
export async function isInBackups(config: Config, configSchemaVersion: number): Promise<boolean> {
  const backups = await getAllBackupsWithMetadata()
  return backups.some(
    (backup) => backup.schemaVersion === configSchemaVersion && dequal(backup.config, config),
  )
}

/**
 * Add a new backup to storage
 * Automatically removes oldest backup if limit is exceeded
 *
 * `schemaVersion` is the version `config` was written in. A config kept as it
 * was found (one about to be repaired, say) can be an older one, or not pass
 * the schema at all. Restoring it migrates it, and repairs a broken part, like
 * any other; a value that is not a config, or lacks a whole part of one, is
 * refused (`migrateConfigWithRepairs`).
 */
export async function addBackup(
  config: Config,
  extensionVersion: string,
  schemaVersion: number = CONFIG_SCHEMA_VERSION,
): Promise<void> {
  try {
    const timestamp = Date.now()
    const backupId = generateBackupId(timestamp)

    const backup: ConfigBackup = {
      schemaVersion,
      config,
    }

    // Get current backup IDs
    const backupIds = (await storage.getItem<string[]>("local:backup_ids")) ?? []

    // Add new backup ID to the beginning
    backupIds.unshift(backupId)

    // If we exceed max backups, remove the oldest ones
    if (backupIds.length > MAX_BACKUPS_COUNT) {
      const removedIds = backupIds.splice(MAX_BACKUPS_COUNT)

      // Remove the old backup items from storage
      await storage.removeItems(
        removedIds.map((id) => ({ key: `local:${id}` as const, options: { removeMeta: true } })),
      )
    }

    // Save the backup with metadata
    await storage.setItem(`local:${backupId}`, backup)
    await storage.setMeta(`local:${backupId}`, { createdAt: timestamp, extensionVersion })

    // Update backup IDs list
    await storage.setItem("local:backup_ids", backupIds)

    log.info("Backup created", { backupId })
  } catch (error) {
    log.error("Error adding backup", { error })
    throw error
  }
}

/**
 * Remove a specific backup by timestamp
 */
export async function removeBackup(backupId: string): Promise<void> {
  try {
    const backupIds = (await storage.getItem<string[]>("local:backup_ids")) ?? []

    const updatedIds = backupIds.filter((id: string) => id !== backupId)
    await storage.setItem("local:backup_ids", updatedIds)
    await storage.removeItem(`local:${backupId}`, { removeMeta: true })

    log.info("Backup removed", { backupId })
  } catch (error) {
    log.error("Error removing backup", { error })
    throw error
  }
}

/**
 * Clear all backups
 */
export async function clearAllBackups(): Promise<void> {
  try {
    const backupIds = (await storage.getItem<string[]>("local:backup_ids")) ?? []

    // Remove all backup items
    await storage.removeItems(
      backupIds.map((id) => ({ key: `local:${id}` as const, options: { removeMeta: true } })),
    )

    // Clear backup IDs list
    await storage.removeItem("local:backup_ids")

    log.info("All backups cleared")
  } catch (error) {
    log.error("Error clearing backups", { error })
    throw error
  }
}
