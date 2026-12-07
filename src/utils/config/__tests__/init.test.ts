import type { Config } from "@/types/config/config"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { isAPIProviderConfig } from "@/types/config/provider"
import { buildAllBetaFeaturesConfig } from "@/utils/beta-features"
import { CONFIG_SCHEMA_VERSION, DEFAULT_CONFIG } from "@/utils/constants/config"
import { DEFAULT_BUILT_IN_AI_PROVIDER_ID } from "@/utils/constants/provider-ids"

const getItemMock = vi.fn<(...args: any[]) => any>()
const getMetaMock = vi.fn<(...args: any[]) => any>()
const setItemMock = vi.fn<(...args: any[]) => any>()
const setMetaMock = vi.fn<(...args: any[]) => any>()
const runMigrationMock = vi.fn<(...args: any[]) => any>()

vi.mock("#imports", () => ({
  storage: {
    getItem: getItemMock,
    getMeta: getMetaMock,
    setItem: setItemMock,
    setMeta: setMetaMock,
  },
}))

vi.mock("wxt/utils/storage", () => ({
  storage: {
    getItem: getItemMock,
    getMeta: getMetaMock,
    setItem: setItemMock,
    setMeta: setMetaMock,
  },
}))

vi.mock("../migration", () => ({
  runMigration: runMigrationMock,
}))

function buildStableConfig(): Config {
  const config = structuredClone(DEFAULT_CONFIG)
  // In DEV mode, all beta features are enabled. Keep them true so no extra write is introduced.
  config.betaExperience = buildAllBetaFeaturesConfig(true)
  config.providersConfig = config.providersConfig.map((providerConfig) => {
    if (!isAPIProviderConfig(providerConfig)) {
      return providerConfig
    }

    const apiKeyEnvName = `WXT_${providerConfig.provider.toUpperCase()}_API_KEY`
    const envApiKey = import.meta.env[apiKeyEnvName] as string | undefined
    if (!envApiKey) {
      return providerConfig
    }

    return {
      ...providerConfig,
      apiKey: envApiKey,
    }
  })
  return config
}

describe("initializeConfig", () => {
  beforeEach(() => {
    vi.resetModules()
    vi.clearAllMocks()
    setItemMock.mockResolvedValue(undefined)
    setMetaMock.mockResolvedValue(undefined)
    runMigrationMock.mockImplementation(async (_nextVersion: number, config: Config) => config)
  })

  function translateProviderIdsOf(config: Config) {
    return [
      config.pageTranslation.providerId,
      config.selectionToolbar.features.translate.providerId,
      config.inputTranslation.providerId,
      config.videoSubtitles.providerId,
    ]
  }

  it("does not write when config and meta are already up to date", async () => {
    const config = buildStableConfig()
    getItemMock.mockResolvedValueOnce(config)
    getMetaMock.mockResolvedValueOnce({
      schemaVersion: CONFIG_SCHEMA_VERSION,
      lastModifiedAt: 123,
      syncedPartsModifiedAt: 100,
    })

    const { initializeConfig } = await import("../init")
    await initializeConfig()

    expect(runMigrationMock).not.toHaveBeenCalled()
    expect(setItemMock).not.toHaveBeenCalled()
    expect(setMetaMock).not.toHaveBeenCalled()
  })

  it("writes config and meta when config is missing", async () => {
    getItemMock.mockResolvedValueOnce(null)
    getMetaMock.mockResolvedValueOnce(null)

    const { initializeConfig } = await import("../init")
    await initializeConfig()

    expect(setItemMock).toHaveBeenCalledTimes(1)
    expect(setItemMock).toHaveBeenCalledWith("local:config", expect.any(Object))
    const freshConfig = setItemMock.mock.calls[0]?.[1] as Config
    for (const providerId of ["openai-default", "jalapenocloud-default", "deepseek-default"]) {
      expect(freshConfig.providersConfig.find((provider) => provider.id === providerId)).toEqual(
        expect.objectContaining({ description: expect.any(String) }),
      )
    }
    expect(setMetaMock).toHaveBeenCalledTimes(1)
    expect(setMetaMock).toHaveBeenCalledWith(
      "local:config",
      expect.objectContaining({
        schemaVersion: CONFIG_SCHEMA_VERSION,
        lastModifiedAt: expect.any(Number),
      }),
    )
  })

  it("starts every translate feature on Built-in AI's default model", async () => {
    getItemMock.mockResolvedValueOnce(null)
    getMetaMock.mockResolvedValueOnce(null)

    const { initializeConfig } = await import("../init")
    const { isFreshInstall } = await initializeConfig()

    expect(isFreshInstall).toBe(true)
    const freshConfig = setItemMock.mock.calls[0]?.[1] as Config
    expect(translateProviderIdsOf(freshConfig)).toEqual([
      DEFAULT_BUILT_IN_AI_PROVIDER_ID,
      DEFAULT_BUILT_IN_AI_PROVIDER_ID,
      DEFAULT_BUILT_IN_AI_PROVIDER_ID,
      DEFAULT_BUILT_IN_AI_PROVIDER_ID,
    ])
  })

  it("does not report a fresh install when a stored config is reused", async () => {
    const config = buildStableConfig()
    getItemMock.mockResolvedValueOnce(config)
    getMetaMock.mockResolvedValueOnce({
      schemaVersion: CONFIG_SCHEMA_VERSION,
      lastModifiedAt: 123,
    })

    const { initializeConfig } = await import("../init")
    const { isFreshInstall } = await initializeConfig()

    expect(isFreshInstall).toBe(false)
  })

  it("repairs an object that holds no config part by part, which is not a fresh install", async () => {
    getItemMock.mockResolvedValueOnce({ not: "a config" })
    getMetaMock.mockResolvedValueOnce({
      schemaVersion: CONFIG_SCHEMA_VERSION,
      lastModifiedAt: 123,
    })

    const { initializeConfig } = await import("../init")
    const { isFreshInstall } = await initializeConfig()

    expect(isFreshInstall).toBe(false)
    expect(setItemMock).toHaveBeenCalledWith(
      "local:config",
      expect.objectContaining({ language: DEFAULT_CONFIG.language }),
    )
  })

  it("replaces a stored value that is not an object with a fresh install", async () => {
    getItemMock.mockResolvedValueOnce("not a config")
    getMetaMock.mockResolvedValueOnce({
      schemaVersion: CONFIG_SCHEMA_VERSION,
      lastModifiedAt: 123,
    })

    const { initializeConfig } = await import("../init")
    const { isFreshInstall } = await initializeConfig()

    expect(isFreshInstall).toBe(true)
  })

  it("runs migration and persists migrated config once", async () => {
    const config = buildStableConfig()
    const migrated = {
      ...config,
      contextMenu: {
        ...config.contextMenu,
        enabled: false,
      },
    }
    getItemMock.mockResolvedValueOnce(config)
    getMetaMock.mockResolvedValueOnce({
      schemaVersion: CONFIG_SCHEMA_VERSION - 1,
      lastModifiedAt: 888,
    })
    runMigrationMock.mockResolvedValueOnce(migrated)

    const { initializeConfig } = await import("../init")
    await initializeConfig()

    expect(runMigrationMock).toHaveBeenCalledWith(CONFIG_SCHEMA_VERSION, config)
    expect(setItemMock).toHaveBeenCalledTimes(1)
    expect(setItemMock).toHaveBeenCalledWith("local:config", migrated)
    expect(setMetaMock).toHaveBeenCalledTimes(1)
    expect(setMetaMock).toHaveBeenCalledWith("local:config", {
      schemaVersion: CONFIG_SCHEMA_VERSION,
      lastModifiedAt: 888,
      syncedPartsModifiedAt: 888,
    })
  })

  it("writes only the meta when the migrations change nothing, and expects no write of the config", async () => {
    const config = buildStableConfig()
    getItemMock.mockResolvedValueOnce(config)
    getMetaMock.mockResolvedValueOnce({
      schemaVersion: CONFIG_SCHEMA_VERSION - 1,
      lastModifiedAt: 888,
    })

    const { initializeConfig } = await import("../init")
    const { takeExpectedConfigWrite } = await import("@/utils/config-sync/own-writes")
    await initializeConfig()

    expect(runMigrationMock).toHaveBeenCalledTimes(1)
    expect(setItemMock).not.toHaveBeenCalled()
    expect(setMetaMock).toHaveBeenCalledWith("local:config", {
      schemaVersion: CONFIG_SCHEMA_VERSION,
      lastModifiedAt: 888,
      syncedPartsModifiedAt: 888,
    })
    // Storage fires no change for a value written as it was: expected, it
    // would swallow the user's next write of that value.
    expect(takeExpectedConfigWrite(config)).toBeNull()
  })

  it("stores the migrated config as parsed, with the toolbar's order and pins in step", async () => {
    const config = buildStableConfig()
    const migrated = {
      ...config,
      selectionToolbar: {
        ...config.selectionToolbar,
        order: ["speak", "gone"],
        unpinned: ["gone", "speak"],
      },
    }
    getItemMock.mockResolvedValueOnce(config)
    getMetaMock.mockResolvedValueOnce({
      schemaVersion: CONFIG_SCHEMA_VERSION - 1,
      lastModifiedAt: 888,
    })
    runMigrationMock.mockResolvedValueOnce(migrated)

    const { initializeConfig } = await import("../init")
    await initializeConfig()

    const stored = setItemMock.mock.calls[0]?.[1] as Config
    expect(stored.selectionToolbar.order).toEqual([
      "speak",
      "translate",
      "default-dictionary",
      "default-sentence-analysis",
      "default-improve-writing",
    ])
    expect(stored.selectionToolbar.unpinned).toEqual(["speak"])
  })

  // Cloud sync dates a change it did not note to it: for a config from before
  // it, the last write is the latest the user can have made one.
  it("takes when the user last changed what cloud sync keeps from the last write, once", async () => {
    const config = buildStableConfig()
    getItemMock.mockResolvedValueOnce(config)
    getMetaMock.mockResolvedValueOnce({ schemaVersion: CONFIG_SCHEMA_VERSION, lastModifiedAt: 555 })

    const { initializeConfig } = await import("../init")
    await initializeConfig()

    expect(setItemMock).not.toHaveBeenCalled()
    expect(setMetaMock).toHaveBeenCalledWith("local:config", {
      schemaVersion: CONFIG_SCHEMA_VERSION,
      lastModifiedAt: 555,
      syncedPartsModifiedAt: 555,
    })
  })

  it("only updates meta when config is unchanged but lastModifiedAt is missing", async () => {
    const config = buildStableConfig()
    getItemMock.mockResolvedValueOnce(config)
    getMetaMock.mockResolvedValueOnce({
      schemaVersion: CONFIG_SCHEMA_VERSION,
    })

    const { initializeConfig } = await import("../init")
    await initializeConfig()

    expect(setItemMock).not.toHaveBeenCalled()
    expect(setMetaMock).toHaveBeenCalledTimes(1)
    expect(setMetaMock).toHaveBeenCalledWith(
      "local:config",
      expect.objectContaining({
        schemaVersion: CONFIG_SCHEMA_VERSION,
        lastModifiedAt: expect.any(Number),
      }),
    )
  })
})
