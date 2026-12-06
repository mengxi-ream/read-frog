import type { UnresolvedConfigs } from "../atoms/google-drive-sync"
import type { Config } from "@/types/config/config"
import type { ConfigMeta } from "@/types/config/meta"
import { dequal } from "dequal"
import { configSchema } from "@/types/config/config"
import { isConfigSyncActive } from "@/utils/config-sync/drive"
import {
  fillProviderKeys,
  keepCloudSyncedParts,
  mergeFromDrive,
  mergesWithDrive,
  recordOfSync,
} from "@/utils/config-sync/synced-parts"
import { createLogger } from "@/utils/logging/logger"
import { sendMessage } from "@/utils/message"
import { getLocalConfigAndMeta, setLocalConfigAndMeta } from "../config/storage"
import { getLastSyncedConfigAndMeta, setLastSyncConfigAndMeta } from "../config/sync"
import { CONFIG_SCHEMA_VERSION } from "../constants/config"
import { GoogleAccountChangedError, getGoogleUserInfo, getValidAccessToken } from "./auth"
import { getRemoteConfigAndMetaWithUserEmail, setRemoteConfigAndMeta } from "./storage"

const log = createLogger("google-drive/sync")

export type SyncAction = "uploaded" | "downloaded" | "same-changes" | "no-change"

/**
 * Writes what Drive brought here, through the background, as no change the
 * user made (`writeConfigFromDrive`). Should the background not answer, it is
 * written here, and cloud sync takes it for the user's change.
 */
async function writeLocalConfig(config: Config, meta: Partial<ConfigMeta>): Promise<void> {
  try {
    await sendMessage("writeConfigFromGoogleDrive", { config, meta })
  } catch (error) {
    log.warn("The background could not write what Drive brought; writing it here", { error })
    await setLocalConfigAndMeta(config, meta)
  }
}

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
    if (await isConfigSyncActive()) {
      const { value: localNow } = await getLocalConfigAndMeta()
      validatedConfig = keepCloudSyncedParts(validatedConfig, localNow)
    }

    // Save to local storage
    await writeLocalConfig(validatedConfig, {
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

    // Where cloud sync is on, what it keeps in step stays as it is here: Drive
    // brings the other settings, and the API keys and headers it changed since
    // the last sync with this account (`mergeFromDrive`).
    const keepSynced = await isConfigSyncActive(localConfigValueAndMeta.value)
    const synced =
      email === lastSyncedConfigValueAndMeta?.meta.email ? lastSyncedConfigValueAndMeta.value : null
    const fromDrive = (config: Config): Config =>
      keepSynced ? mergeFromDrive(config, localConfigValueAndMeta.value, synced) : config
    // What a sync that leaves Drive's copy as it is records as its last.
    const recordOf = (drive: Config, here: Config): Config =>
      keepSynced ? recordOfSync(drive, here) : here

    if (email !== lastSyncedConfigValueAndMeta?.meta.email) {
      if (remoteConfigValueAndMeta) {
        log.info("Remote config found, saving remote config")
        const downloaded = fromDrive(remoteConfigValueAndMeta.value)
        await writeLocalConfig(downloaded, remoteConfigValueAndMeta.meta)
        await setLastSyncConfigAndMeta(recordOf(remoteConfigValueAndMeta.value, downloaded), {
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
      const fromRemote = fromDrive(remoteConfigValueAndMeta.value)

      if (dequal(localConfigValueAndMeta.value, fromRemote)) {
        log.info("Local and remote configurations are the same, no conflicts detected")
        const syncedAt = Date.now()

        // if the schemaVersion is different, use local config's schemaVersion
        const mergedConfigValueAndMeta = {
          value: localConfigValueAndMeta.value,
          meta: { schemaVersion: CONFIG_SCHEMA_VERSION, lastModifiedAt: syncedAt },
        }

        await writeLocalConfig(mergedConfigValueAndMeta.value, mergedConfigValueAndMeta.meta)
        await setRemoteConfigAndMeta(mergedConfigValueAndMeta, token)
        await setLastSyncConfigAndMeta(mergedConfigValueAndMeta.value, {
          ...mergedConfigValueAndMeta.meta,
          email,
          lastSyncedAt: now,
        })

        return { status: "success", action: "same-changes" }
      }

      // Where cloud sync is on, a change here only to what it keeps in step (a
      // landing of changes made elsewhere, or the user's own edit of an action
      // or a provider), or to an API key or headers Drive's copy did not change
      // too, cannot conflict with Drive's changes: they come down, and this
      // browser's go up with them.
      if (
        keepSynced &&
        mergesWithDrive(
          localConfigValueAndMeta.value,
          remoteConfigValueAndMeta.value,
          lastSyncedConfigValueAndMeta.value,
        )
      ) {
        log.info("The changes on both sides go together, taking the remote changes")
        const mergedConfigValueAndMeta = {
          value: fromRemote,
          meta: { schemaVersion: CONFIG_SCHEMA_VERSION, lastModifiedAt: Date.now() },
        }
        await writeLocalConfig(mergedConfigValueAndMeta.value, mergedConfigValueAndMeta.meta)
        await setRemoteConfigAndMeta(mergedConfigValueAndMeta, token)
        await setLastSyncConfigAndMeta(mergedConfigValueAndMeta.value, {
          ...mergedConfigValueAndMeta.meta,
          email,
          lastSyncedAt: now,
        })
        return { status: "success", action: "downloaded" }
      }

      return {
        status: "unresolved",
        data: {
          base: keepSynced
            ? keepCloudSyncedParts(
                lastSyncedConfigValueAndMeta.value,
                localConfigValueAndMeta.value,
              )
            : lastSyncedConfigValueAndMeta.value,
          local: localConfigValueAndMeta.value,
          remote: fromRemote,
        },
      }
    } else if (localChangedSinceSync) {
      log.info("Local config is newer, uploading local config")
      // A provider that came here through cloud sync since the last sync came
      // without the API key and headers Drive's copy has for it: they stay.
      const uploaded = {
        value:
          keepSynced && remoteConfigValueAndMeta
            ? fillProviderKeys(
                localConfigValueAndMeta.value,
                remoteConfigValueAndMeta.value,
                lastSyncedConfigValueAndMeta.value,
              )
            : localConfigValueAndMeta.value,
        meta: localConfigValueAndMeta.meta,
      }
      if (uploaded.value !== localConfigValueAndMeta.value) {
        await writeLocalConfig(uploaded.value, uploaded.meta)
      }
      await setRemoteConfigAndMeta(uploaded, token)
      await setLastSyncConfigAndMeta(uploaded.value, {
        ...uploaded.meta,
        email,
        lastSyncedAt: now,
      })
      return { status: "success", action: "uploaded" }
    } else if (remoteChangedSinceSync) {
      log.info("Remote config is newer, downloading remote config")
      const downloaded = fromDrive(remoteConfigValueAndMeta.value)
      await writeLocalConfig(downloaded, remoteConfigValueAndMeta.meta)
      await setLastSyncConfigAndMeta(recordOf(remoteConfigValueAndMeta.value, downloaded), {
        ...remoteConfigValueAndMeta.meta,
        email,
        lastSyncedAt: now,
      })
      return { status: "success", action: "downloaded" }
    }
    log.info("No changes, skipping sync")
    await setLastSyncConfigAndMeta(
      remoteConfigValueAndMeta
        ? recordOf(remoteConfigValueAndMeta.value, localConfigValueAndMeta.value)
        : localConfigValueAndMeta.value,
      {
        ...localConfigValueAndMeta.meta,
        email,
        lastSyncedAt: now,
      },
    )
    return { status: "success", action: "no-change" }
  } catch (error) {
    log.error("Config sync failed", { error })
    return {
      status: "error",
      error: error instanceof Error ? error : new Error(String(error)),
    }
  }
}
