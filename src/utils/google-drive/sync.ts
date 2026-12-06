import type { UnresolvedConfigs } from "../atoms/google-drive-sync"
import type { Config } from "@/types/config/config"
import { dequal } from "dequal"
import { configSchema } from "@/types/config/config"
import { cloudSyncOwnsSyncedParts } from "@/utils/config-sync/drive"
import { keepCloudSyncedParts } from "@/utils/config-sync/synced-parts"
import { createLogger } from "@/utils/logging/logger"
import { getLocalConfigAndMeta, setLocalConfigAndMeta } from "../config/storage"
import { getLastSyncedConfigAndMeta, setLastSyncConfigAndMeta } from "../config/sync"
import { CONFIG_SCHEMA_VERSION } from "../constants/config"
import { GoogleAccountChangedError, getGoogleUserInfo, getValidAccessToken } from "./auth"
import { getRemoteConfigAndMetaWithUserEmail, setRemoteConfigAndMeta } from "./storage"

const log = createLogger("google-drive/sync")

export type SyncAction = "uploaded" | "downloaded" | "same-changes" | "no-change"

export type SyncResult =
  | { status: "success"; action: SyncAction }
  | { status: "unresolved"; data: UnresolvedConfigs }
  | { status: "error"; error: Error }

/**
 * Sync merged config after conflict resolution
 * - Save merged config to local storage
 * - Upload merged config to Google Drive
 * - Update last sync time and last synced config
 */
export async function syncMergedConfig(mergedConfig: Config, email: string): Promise<void> {
  try {
    const now = Date.now()

    // Before anything is written. This runs from a dialog the user can leave
    // open indefinitely, so the token has to be resolved again — but the
    // ACCOUNT must still be the one the sync was started for. Uploading to
    // whoever is current would put the merged config in their Drive while
    // `setLastSyncConfigAndMeta` below recorded the original address as having
    // agreed to it, and would leave the glossary half bound to the other one.
    const accessToken = await getValidAccessToken()
    const current = await getGoogleUserInfo(accessToken)
    if (current.email !== email) {
      throw new GoogleAccountChangedError(email, current.email)
    }

    // Validate merged config
    const validatedConfigResult = configSchema.safeParse(mergedConfig)
    if (!validatedConfigResult.success) {
      log.error("Merged config is invalid, cannot sync merged config")
      throw new Error("Merged config is invalid for syncing")
    }

    let validatedConfig = validatedConfigResult.data
    // The dialog can stay open while cloud sync brings changes in: what it
    // keeps in step goes in as it is here now, not as it was when it opened.
    if (await cloudSyncOwnsSyncedParts()) {
      const { value: localNow } = await getLocalConfigAndMeta()
      validatedConfig = keepCloudSyncedParts(validatedConfig, localNow)
    }

    // Save to local storage
    await setLocalConfigAndMeta(validatedConfig, {
      schemaVersion: CONFIG_SCHEMA_VERSION,
      lastModifiedAt: now,
    })

    // Upload to Google Drive, with the token whose account was just verified.
    await setRemoteConfigAndMeta(
      {
        value: validatedConfig,
        meta: { schemaVersion: CONFIG_SCHEMA_VERSION, lastModifiedAt: now },
      },
      accessToken,
    )

    // Update sync metadata
    await setLastSyncConfigAndMeta(validatedConfig, {
      schemaVersion: CONFIG_SCHEMA_VERSION,
      lastModifiedAt: now,
      email,
    })

    log.info("Synced config successfully")
  } catch (error) {
    log.error("Failed to sync config", { error })
    throw error
  }
}

export async function syncConfig(token?: string): Promise<SyncResult> {
  try {
    const lastSyncedConfigValueAndMeta = await getLastSyncedConfigAndMeta()
    const { configValueAndMeta: remoteConfigValueAndMeta, email } =
      await getRemoteConfigAndMetaWithUserEmail(token)
    // Read once Drive's copy is here: what is written below goes over the
    // config as it is now, with what cloud sync landed meanwhile.
    const localConfigValueAndMeta = await getLocalConfigAndMeta()

    const now = Date.now()

    // Where cloud sync owns what it keeps in step, that stays as it is here:
    // Drive brings the other settings and the API keys only.
    const keepSynced = await cloudSyncOwnsSyncedParts(localConfigValueAndMeta.value)
    const fromDrive = (config: Config): Config =>
      keepSynced ? keepCloudSyncedParts(config, localConfigValueAndMeta.value) : config

    if (email !== lastSyncedConfigValueAndMeta?.meta.email) {
      if (remoteConfigValueAndMeta) {
        log.info("Remote config found, saving remote config")
        await setLocalConfigAndMeta(
          fromDrive(remoteConfigValueAndMeta.value),
          remoteConfigValueAndMeta.meta,
        )
        await setLastSyncConfigAndMeta(remoteConfigValueAndMeta.value, {
          ...remoteConfigValueAndMeta.meta,
          email,
          lastSyncedAt: now,
        })
        return { status: "success", action: "downloaded" }
      }
      log.info("No remote config found, uploading local config")
      await setRemoteConfigAndMeta(localConfigValueAndMeta, token)
      await setLastSyncConfigAndMeta(localConfigValueAndMeta.value, {
        ...localConfigValueAndMeta.meta,
        email,
        lastSyncedAt: now,
      })
      return { status: "success", action: "uploaded" }
    }

    // Check if both local and remote changed since last sync
    const localChangedSinceSync =
      localConfigValueAndMeta.meta.lastModifiedAt > lastSyncedConfigValueAndMeta.meta.lastModifiedAt
    const remoteChangedSinceSync =
      remoteConfigValueAndMeta &&
      remoteConfigValueAndMeta.meta.lastModifiedAt >
        lastSyncedConfigValueAndMeta.meta.lastModifiedAt

    if (localChangedSinceSync && remoteChangedSinceSync) {
      log.info("Both local and remote changed since last sync, checking for conflicts")

      const sameLocalAndRemote = dequal(
        localConfigValueAndMeta.value,
        fromDrive(remoteConfigValueAndMeta.value),
      )

      if (sameLocalAndRemote) {
        log.info("Local and remote configurations are the same, no conflicts detected")
        const syncedAt = Date.now()

        // if the schemaVersion is different, use local config's schemaVersion
        const mergedConfigValueAndMeta = {
          value: localConfigValueAndMeta.value,
          meta: { schemaVersion: CONFIG_SCHEMA_VERSION, lastModifiedAt: syncedAt },
        }

        await setLocalConfigAndMeta(mergedConfigValueAndMeta.value, mergedConfigValueAndMeta.meta)
        await setRemoteConfigAndMeta(mergedConfigValueAndMeta, token)
        await setLastSyncConfigAndMeta(mergedConfigValueAndMeta.value, {
          ...mergedConfigValueAndMeta.meta,
          email,
          lastSyncedAt: now,
        })

        return { status: "success", action: "same-changes" }
      }

      return {
        status: "unresolved",
        data: {
          base: fromDrive(lastSyncedConfigValueAndMeta.value),
          local: localConfigValueAndMeta.value,
          remote: fromDrive(remoteConfigValueAndMeta.value),
        },
      }
    } else if (localChangedSinceSync) {
      log.info("Local config is newer, uploading local config")
      await setRemoteConfigAndMeta(localConfigValueAndMeta, token)
      await setLastSyncConfigAndMeta(localConfigValueAndMeta.value, {
        ...localConfigValueAndMeta.meta,
        email,
        lastSyncedAt: now,
      })
      return { status: "success", action: "uploaded" }
    } else if (remoteChangedSinceSync) {
      log.info("Remote config is newer, downloading remote config")
      await setLocalConfigAndMeta(
        fromDrive(remoteConfigValueAndMeta.value),
        remoteConfigValueAndMeta.meta,
      )
      await setLastSyncConfigAndMeta(remoteConfigValueAndMeta.value, {
        ...remoteConfigValueAndMeta.meta,
        email,
        lastSyncedAt: now,
      })
      return { status: "success", action: "downloaded" }
    }
    log.info("No changes, skipping sync")
    await setLastSyncConfigAndMeta(localConfigValueAndMeta.value, {
      ...localConfigValueAndMeta.meta,
      email,
      lastSyncedAt: now,
    })
    return { status: "success", action: "no-change" }
  } catch (error) {
    log.error("Config sync failed", { error })
    return {
      status: "error",
      error: error instanceof Error ? error : new Error(String(error)),
    }
  }
}
