import type { Config } from "@/types/config/config"
import { storage } from "#imports"
import { readStoredConfig, setLocalConfig } from "@/utils/config/storage"
import { createLogger } from "@/utils/logging/logger"
import { sendMessage } from "@/utils/message"
import {
  backUpConfig,
  CONFIG_SYNC_STATE_ITEM,
  hasStoredConfigSyncState,
  readStoredConfigSyncState,
} from "./browser-storage"
import { resetForReinstall } from "./changes"

const log = createLogger("config-sync/reinstall-reset")

/**
 * The recovery page's reset, done as a reinstall: this browser only. It keeps
 * a backup, forgets what it synced and with which account (the switch stays),
 * and connects again later like a browser that never synced, so nothing it
 * drops here is deleted in the cloud.
 *
 * The background does it at once: a sync begun before it changes nothing
 * after it, what the cloud answers included (`ConfigSyncEngine.resetCount`).
 * Only when the background can't be reached is it done here.
 */
export async function resetConfigForReinstall(defaults: Config): Promise<void> {
  try {
    await sendMessage("resetConfigForReinstall", { config: defaults })
    return
  } catch (error) {
    log.warn("The background could not reset the config; resetting it here", { error })
  }
  const stored = await readStoredConfig()
  if (stored) await backUpConfig(stored.config)
  if (await hasStoredConfigSyncState()) {
    const state = await readStoredConfigSyncState()
    resetForReinstall(state)
    await storage.setItem(CONFIG_SYNC_STATE_ITEM, state)
  }
  await setLocalConfig(defaults, { ownWrite: true })
}
