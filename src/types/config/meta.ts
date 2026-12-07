import type { Config } from "./config"

/**
 * Metadata stored with config via WXT storage.setMeta
 */
export interface ConfigMetaFields {
  schemaVersion: number
  lastModifiedAt: number
  /**
   * When the user last changed a part cloud sync keeps in step
   * (`changesCloudSyncedParts`), from a page or through the background
   * (`setLocalConfig`), or, for what Google Drive sync brought of them, when
   * the copy's browser last changed them (`writeConfigFromDrive`). Cloud sync
   * dates a change of those it did not note (made while Beta was off, or
   * brought by Drive) to this: `lastModifiedAt` moves with every write,
   * turning Beta on included. Missing in a config from before it; startup
   * sets it from `lastModifiedAt`.
   */
  syncedPartsModifiedAt?: number
  /**
   * True when `syncedPartsModifiedAt` is a Google Drive copy's date, on the
   * clock of the browser that saved it, not this browser's: a copy's meta as
   * Google Drive storage reads it says so, and it stays with the date that
   * copy brought (`writeConfigFromDrive`). A change made here clears it.
   */
  syncedPartsFromDrive?: boolean
}

export interface ConfigMeta extends ConfigMetaFields, Record<string, unknown> {}

export interface ConfigValueAndMeta {
  value: Config
  meta: ConfigMeta
}

/**
 * Metadata stored with lastSyncedConfig via WXT storage.setMeta
 */
export interface LastSyncedConfigMetaFields {
  schemaVersion: number
  lastModifiedAt: number
  lastSyncedAt: number
  email: string
}

export interface LastSyncedConfigMeta extends LastSyncedConfigMetaFields, Record<string, unknown> {}

export interface LastSyncedConfigValueAndMeta {
  value: Config
  meta: LastSyncedConfigMeta
}
