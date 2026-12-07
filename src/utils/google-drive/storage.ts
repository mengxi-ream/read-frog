import type { Config } from "@/types/config/config"
import type { ConfigValueAndMeta } from "@/types/config/meta"
import { createLogger } from "@/utils/logging/logger"
import { ConfigVersionTooNewError } from "../config/errors"
import { migrateConfigWithRepairs } from "../config/migration"
import { backUpConfigBeforeRepairWrite } from "../config/storage"
import { CONFIG_SCHEMA_VERSION } from "../constants/config"
import { downloadFile, findFileInAppData, uploadFile } from "./api"
import { getGoogleUserInfo, getValidAccessToken } from "./auth"
import { GOOGLE_DRIVE_CONFIG_FILENAME } from "./constants"

const log = createLogger("google-drive/storage")

/**
 * `token` binds every request here to one account. Resolving it per helper
 * instead lets another tab switch accounts mid-sync, which can put the config
 * in one Drive and the glossary in another under a single click.
 */
export async function getRemoteConfigAndMetaWithUserEmail(token?: string): Promise<{
  configValueAndMeta: ConfigValueAndMeta | null
  email: string
}> {
  try {
    const accessToken = token ?? (await getValidAccessToken())

    // Fetch user email from Google API
    const userInfo = await getGoogleUserInfo(accessToken)

    const file = await findFileInAppData(GOOGLE_DRIVE_CONFIG_FILENAME, accessToken)

    if (!file) {
      return { configValueAndMeta: null, email: userInfo.email }
    }

    const content = await downloadFile(file.id, accessToken)
    const remoteData = JSON.parse(content) as ConfigValueAndMeta

    let migratedConfig: Config
    try {
      const migrated = await migrateConfigWithRepairs(
        remoteData.value,
        remoteData.meta.schemaVersion,
      )
      migratedConfig = migrated.config
      // The repaired copy is what a sync may write locally; the Drive file as
      // it was goes into the backups first, once however often it is read.
      await backUpConfigBeforeRepairWrite(
        remoteData.value,
        remoteData.meta.schemaVersion,
        migrated.repairs,
        "googleDrive",
      )
    } catch (error) {
      if (error instanceof ConfigVersionTooNewError) {
        throw error
      }
      log.error("Failed to migrate remote config", { error })
      return { configValueAndMeta: null, email: userInfo.email }
    }

    // When the copy's browser last changed what cloud sync keeps in step; a
    // copy from a build that does not write it has none. Its dates are on
    // that browser's clock, not this one's.
    const { syncedPartsModifiedAt } = remoteData.meta
    return {
      configValueAndMeta: {
        value: migratedConfig,
        meta: {
          schemaVersion: CONFIG_SCHEMA_VERSION,
          lastModifiedAt: remoteData.meta.lastModifiedAt,
          ...(Number.isFinite(syncedPartsModifiedAt) && { syncedPartsModifiedAt }),
          syncedPartsFromDrive: true,
        },
      },
      email: userInfo.email,
    }
  } catch (error) {
    log.error("Failed to get remote config", { error })
    throw error
  }
}

export async function setRemoteConfigAndMeta(
  configValueAndMeta: ConfigValueAndMeta,
  token?: string,
): Promise<void> {
  try {
    const existingFile = await findFileInAppData(GOOGLE_DRIVE_CONFIG_FILENAME, token)

    const content = JSON.stringify(configValueAndMeta, null, 2)
    await uploadFile(GOOGLE_DRIVE_CONFIG_FILENAME, content, existingFile?.id, token)
  } catch (error) {
    log.error("Failed to upload local config", { error })
    throw error
  }
}
