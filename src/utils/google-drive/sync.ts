import type { UnresolvedConfigs } from "../atoms/google-drive-sync"
import type { Config } from "@/types/config/config"
import type { ConfigMeta, ConfigValueAndMeta } from "@/types/config/meta"
import { dequal } from "dequal"
import { configSchema } from "@/types/config/config"
import { readStoredConfigSyncState } from "@/utils/config-sync/browser-storage"
import { isConfigSyncActive } from "@/utils/config-sync/drive"
import {
  fillProviderKeys,
  keepCloudSyncedParts,
  mergesWithDrive,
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
    // As a change of the user's, which the change tracker dates itself.
    const { syncedPartsModifiedAt: _changedThere, ...rest } = meta
    await setLocalConfigAndMeta(config, rest)
  }
}

/**
 * This browser's config and meta, as Drive gets them. The parts cloud sync
 * keeps in step are dated to the latest their values can have been made: the
 * user's last change of them, what Drive brought of them (both the meta's
 * `syncedPartsModifiedAt`), or the cloud's last answer, no earlier than what
 * cloud sync landed. Where the copy is downloaded, that dates them
 * (`writeConfigFromDrive`).
 */
async function readLocalConfig(): Promise<ConfigValueAndMeta> {
  const local = await getLocalConfigAndMeta()
  const { baseTakenAt } = await readStoredConfigSyncState()
  const changedAt = Math.max(
    local.meta.syncedPartsModifiedAt ?? Number.NEGATIVE_INFINITY,
    baseTakenAt ?? Number.NEGATIVE_INFINITY,
  )
  if (!Number.isFinite(changedAt)) return local
  return { ...local, meta: { ...local.meta, syncedPartsModifiedAt: changedAt } }
}

/**
 * Drive's meta for a copy saved now that holds this browser's version of the
 * parts cloud sync keeps in step (`local`, as `readLocalConfig` reads it),
 * dated as they are here.
 */
function savedNow(lastModifiedAt: number, local: Partial<ConfigMeta>): ConfigMeta {
  return {
    schemaVersion: CONFIG_SCHEMA_VERSION,
    lastModifiedAt,
    ...(local.syncedPartsModifiedAt !== undefined && {
      syncedPartsModifiedAt: local.syncedPartsModifiedAt,
    }),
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
    // A change the user chose here of what cloud sync keeps in step is dated now.
    const { meta: written } = await readLocalConfig()

    // Upload to Google Drive, with the token whose account was just verified.
    await setRemoteConfigAndMeta(
      { value: validatedConfig, meta: savedNow(now, written) },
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
    const localConfigValueAndMeta = await readLocalConfig()

    const now = Date.now()

    // Where cloud sync is on, what it keeps in step stays as it is here: Drive
    // brings the other settings, and the API keys and headers only. Either
    // way, an API key or headers Drive's copy leaves out of a provider stay
    // as they are here (`fillProviderKeys`).
    const keepSynced = await isConfigSyncActive(localConfigValueAndMeta.value)
    const fromDrive = (config: Config): Config =>
      keepSynced
        ? keepCloudSyncedParts(config, localConfigValueAndMeta.value)
        : fillProviderKeys(config, localConfigValueAndMeta.value)

    if (email !== lastSyncedConfigValueAndMeta?.meta.email) {
      if (remoteConfigValueAndMeta) {
        log.info("Remote config found, saving remote config")
        await writeLocalConfig(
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
      const fromRemote = fromDrive(remoteConfigValueAndMeta.value)

      if (dequal(localConfigValueAndMeta.value, fromRemote)) {
        log.info("Local and remote configurations are the same, no conflicts detected")
        const syncedAt = Date.now()

        // if the schemaVersion is different, use local config's schemaVersion
        const mergedConfigValueAndMeta = {
          value: localConfigValueAndMeta.value,
          meta: savedNow(syncedAt, localConfigValueAndMeta.meta),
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
      // or a provider) cannot conflict with Drive's changes, unless an API key
      // or headers differ: Drive's come down, and those parts go up with them.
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
          meta: savedNow(Date.now(), localConfigValueAndMeta.meta),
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
      // A provider that came here through cloud sync has none of the API key
      // and headers Drive's copy may have for it: they stay, and come here.
      const uploaded = {
        value: remoteConfigValueAndMeta
          ? fillProviderKeys(localConfigValueAndMeta.value, remoteConfigValueAndMeta.value)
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
      await writeLocalConfig(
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
