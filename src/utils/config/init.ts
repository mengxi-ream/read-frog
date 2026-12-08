import type { Config } from "@/types/config/config"
import type { ConfigMeta } from "@/types/config/meta"
import { storage } from "#imports"
import { isAPIProviderConfig } from "@/types/config/provider"
import { BETA_FEATURE_IDS } from "@/utils/beta-features"
import { expectConfigWrite, writeChangesNothing } from "@/utils/config-sync/own-writes"
import { initI18n } from "@/utils/i18n"
import { createLogger } from "@/utils/logging/logger"
import {
  buildFreshDefaultConfig,
  CONFIG_SCHEMA_VERSION,
  CONFIG_STORAGE_KEY,
  DEFAULT_CONFIG,
} from "../constants/config"
import { runMigration } from "./migration"
import { adoptMovedSettings } from "./moved-settings"
import { parseConfig } from "./repair"
import { backUpConfigBeforeRepairWrite } from "./storage"

const log = createLogger("config/init")

export interface InitializeConfigResult {
  /**
   * The config was created from defaults in this run: no config was stored (or what was stored
   * was not a config at all). A stored config that fails validation in parts is repaired part by
   * part and is not fresh. Callers use it to run one-time setup that only makes sense on
   * untouched defaults (see the background's `onInstalled`).
   */
  isFreshInstall: boolean
}

/**
 * Initialize the config, this function should only be called once in the background script
 * @returns The extension config
 */
export async function initializeConfig(): Promise<InitializeConfigResult> {
  const [storedConfig, configMeta] = await Promise.all([
    storage.getItem<unknown>(`local:${CONFIG_STORAGE_KEY}`),
    storage.getMeta<ConfigMeta>(`local:${CONFIG_STORAGE_KEY}`),
  ])
  const storedSchemaVersion = configMeta?.schemaVersion ?? 1

  let config: Config
  let currentVersion: number
  let didConfigChange = false
  let isFreshInstall = false

  const isStoredConfigObject =
    typeof storedConfig === "object" && storedConfig !== null && !Array.isArray(storedConfig)
  if (storedConfig !== null && storedConfig !== undefined && !isStoredConfigObject) {
    // Not a config at all: nothing in it to keep but the value itself.
    try {
      await backUpConfigBeforeRepairWrite(
        storedConfig,
        storedSchemaVersion,
        [{ path: "", kind: "default", message: "The stored config is not an object" }],
        "initializeConfig",
      )
    } catch (error) {
      log.error("Could not back up the stored value before replacing it; leaving it as stored", {
        error,
      })
      return { isFreshInstall: false }
    }
  }

  if (!isStoredConfigObject) {
    // Initialize locale before building defaults used by this browser context.
    await initI18n(DEFAULT_CONFIG.uiLanguage)
    config = buildFreshDefaultConfig()
    currentVersion = CONFIG_SCHEMA_VERSION
    didConfigChange = true
    isFreshInstall = true
  } else {
    config = storedConfig as Config
    currentVersion = storedSchemaVersion
  }

  while (currentVersion < CONFIG_SCHEMA_VERSION) {
    const nextVersion = currentVersion + 1
    try {
      config = await runMigration(nextVersion, config)
      didConfigChange = true
      currentVersion = nextVersion
    } catch (error) {
      log.error("Config migration failed", { version: nextVersion, error })
      currentVersion = nextVersion
    }
  }

  /** Writes `value` if it changes what is stored, and the meta if it is behind. */
  async function store(value: unknown, changed: boolean) {
    // A write that leaves the value as stored fires no change, and must not
    // be announced (`writeChangesNothing`).
    const writesConfig = changed && !writeChangesNothing(value, storedConfig)
    if (writesConfig) {
      // Not a change the user made: cloud sync must not send it as one.
      expectConfigWrite(value)
      await storage.setItem(`local:${CONFIG_STORAGE_KEY}`, value)
    }
    const isMetaBehind =
      configMeta?.schemaVersion !== currentVersion ||
      configMeta?.lastModifiedAt === undefined ||
      configMeta?.syncedPartsModifiedAt === undefined
    if (writesConfig || isMetaBehind) {
      const lastModifiedAt = configMeta?.lastModifiedAt ?? Date.now()
      await storage.setMeta<ConfigMeta>(`local:${CONFIG_STORAGE_KEY}`, {
        schemaVersion: currentVersion,
        lastModifiedAt,
        // For a config from before it, the last write is the latest the user
        // can have changed what cloud sync keeps in step.
        syncedPartsModifiedAt: configMeta?.syncedPartsModifiedAt ?? lastModifiedAt,
      })
    }
  }

  // Stored as every reader gets it: defaults filled in, the selection
  // toolbar's order and pins in step with its actions, and each part that
  // fails validation repaired on its own (never the whole config replaced).
  const migrated = config
  const { config: parsedConfig, repairs } = parseConfig(migrated)
  config = parsedConfig
  if (repairs.length > 0) {
    try {
      // The stored value as found, before any migration: the backups keep
      // exactly what was there.
      await backUpConfigBeforeRepairWrite(
        storedConfig,
        storedSchemaVersion,
        repairs,
        "initializeConfig",
      )
      didConfigChange = true
    } catch (error) {
      // Without a copy of the original, the repairs are not made to stick:
      // readers make them the same way in memory, and the next start tries
      // again. What the migrations changed is stored all the same, at this
      // version, as readers do not migrate.
      log.error("Could not back up the config before repairing it; storing it unrepaired", {
        error,
      })
      await store(migrated, didConfigChange)
      return { isFreshInstall }
    }
  }

  if (import.meta.env.DEV) {
    const apiKeyResult = applyAPIKeysFromEnv(config)
    config = apiKeyResult.config
    didConfigChange = didConfigChange || apiKeyResult.changed

    const betaResult = applyDevBetaExperience(config)
    config = betaResult.config
    didConfigChange = didConfigChange || betaResult.changed
  }

  // Not a change the user made either: it goes in the same write, which cloud
  // sync does not note, and moves neither date in the meta.
  const adopted = await adoptMovedSettings(config)
  await store(adopted.config, didConfigChange || adopted.changed)
  await adopted.forget()
  return { isFreshInstall }
}

function applyAPIKeysFromEnv(config: Config): { config: Config; changed: boolean } {
  let changed = false

  const providersConfig = config.providersConfig.map((providerConfig) => {
    if (!isAPIProviderConfig(providerConfig)) {
      return providerConfig
    }

    const apiKeyEnvName = `WXT_${providerConfig.provider.toUpperCase()}_API_KEY`
    const envApiKey = import.meta.env[apiKeyEnvName] as string | undefined
    if (!envApiKey || providerConfig.apiKey === envApiKey) {
      return providerConfig
    }

    changed = true
    return {
      ...providerConfig,
      apiKey: envApiKey,
    }
  })

  if (!changed) {
    return { config, changed: false }
  }

  return {
    config: {
      ...config,
      providersConfig,
    },
    changed: true,
  }
}

function applyDevBetaExperience(config: Config): { config: Config; changed: boolean } {
  const missingIds = BETA_FEATURE_IDS.filter((id) => !config.betaExperience[id])
  if (missingIds.length === 0) {
    return { config, changed: false }
  }

  const nextBetaExperience = { ...config.betaExperience }
  for (const id of missingIds) {
    nextBetaExperience[id] = true
  }

  return {
    config: {
      ...config,
      betaExperience: nextBetaExperience,
    },
    changed: true,
  }
}
