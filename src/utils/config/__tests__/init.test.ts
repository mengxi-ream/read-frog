import type { Config } from "@/types/config/config"
import { DEFAULT_BUILT_IN_AI_PROVIDER_ID, isAPIProviderConfig } from "@read-frog/providers"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { buildAllBetaFeaturesConfig } from "@/utils/beta-features"
import { CONFIG_SCHEMA_VERSION, DEFAULT_CONFIG } from "@/utils/constants/config"

const getItemMock = vi.fn<(...args: any[]) => any>()
const getMetaMock = vi.fn<(...args: any[]) => any>()
const setItemMock = vi.fn<(...args: any[]) => any>()
const setMetaMock = vi.fn<(...args: any[]) => any>()
/** The storage items from before v144 that still hold a setting (`moved-settings.ts`), by key. */
const legacyItems = new Map<string, unknown>()
const getItemsMock = vi.fn<(keys: string[]) => Promise<{ key: string; value: unknown }[]>>(
  async (keys) => keys.map((key) => ({ key, value: legacyItems.get(key) ?? null })),
)
const removeItemsMock = vi.fn<(keys: string[]) => Promise<void>>(async (keys) => {
  for (const key of keys) legacyItems.delete(key)
})
const runMigrationMock = vi.fn<(...args: any[]) => any>()

vi.mock("#imports", () => ({
  storage: {
    getItem: getItemMock,
    getMeta: getMetaMock,
    setItem: setItemMock,
    setMeta: setMetaMock,
    getItems: getItemsMock,
    removeItems: removeItemsMock,
  },
}))

vi.mock("wxt/utils/storage", () => ({
  storage: {
    getItem: getItemMock,
    getMeta: getMetaMock,
    setItem: setItemMock,
    setMeta: setMetaMock,
    getItems: getItemsMock,
    removeItems: removeItemsMock,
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
    legacyItems.clear()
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
    // IF API is the only API provider a fresh install starts with; the other default providers
    // stay with the installs that have them.
    expect(freshConfig.providersConfig.map((provider) => provider.id)).toEqual([
      "google-translate-default",
      "microsoft-translate-default",
      "ifapi-default",
    ])
    expect(freshConfig.providersConfig.find((provider) => provider.id === "ifapi-default")).toEqual(
      expect.objectContaining({ description: expect.any(String) }),
    )
    expect(freshConfig.selectionToolbar.noteSuggestion.providerId).toBe("ifapi-default")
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

  describe("the theme and the side panel's follow switch, storage items of their own before v144", () => {
    const META = {
      schemaVersion: CONFIG_SCHEMA_VERSION,
      lastModifiedAt: 888,
      syncedPartsModifiedAt: 500,
    }

    it("come into the config with the migrated config, as no change the user made", async () => {
      const { theme: _theme, sidePanel: _sidePanel, ...before144 } = buildStableConfig()
      legacyItems.set("local:theme", "dark")
      legacyItems.set("local:sidePanelFollowSelection", true)
      getItemMock.mockResolvedValueOnce(before144)
      getMetaMock.mockResolvedValueOnce({ ...META, schemaVersion: CONFIG_SCHEMA_VERSION - 1 })

      const { initializeConfig } = await import("../init")
      const { takeExpectedConfigWrite } = await import("@/utils/config-sync/own-writes")
      await initializeConfig()

      expect(setItemMock).toHaveBeenCalledTimes(1)
      const stored = setItemMock.mock.calls[0]?.[1] as Config
      expect(stored.theme).toBe("dark")
      expect(stored.sidePanel).toEqual({ enabled: true, followSelection: true })
      // Neither date moves: cloud sync dates what nothing noted by them.
      expect(setMetaMock).toHaveBeenCalledWith("local:config", META)
      // The old items go, once the config that holds them is stored.
      expect(legacyItems.size).toBe(0)
      expect(setItemMock.mock.invocationCallOrder[0]).toBeLessThan(
        removeItemsMock.mock.invocationCallOrder[0]!,
      )
      // Cloud sync is told the write is not the user's.
      expect(takeExpectedConfigWrite(stored)).not.toBeNull()
    })

    it("come in at a later start too, when the one before was cut short before the old items went", async () => {
      legacyItems.set("local:theme", "light")
      getItemMock.mockResolvedValueOnce(buildStableConfig())
      getMetaMock.mockResolvedValueOnce(META)

      const { initializeConfig } = await import("../init")
      await initializeConfig()

      const stored = setItemMock.mock.calls[0]?.[1] as Config
      expect(stored.theme).toBe("light")
      expect(setMetaMock).toHaveBeenCalledWith("local:config", META)
      expect(legacyItems.size).toBe(0)
    })

    it("leave what a page already wrote to the config, which took its old item away", async () => {
      const config = { ...buildStableConfig(), theme: "dark" as const }
      getItemMock.mockResolvedValueOnce(config)
      getMetaMock.mockResolvedValueOnce(META)

      const { initializeConfig } = await import("../init")
      await initializeConfig()

      expect(setItemMock).not.toHaveBeenCalled()
      expect(removeItemsMock).not.toHaveBeenCalled()
    })

    it("start as the defaults where the browser never had the old items", async () => {
      const { theme: _theme, sidePanel: _sidePanel, ...before144 } = buildStableConfig()
      getItemMock.mockResolvedValueOnce(before144)
      getMetaMock.mockResolvedValueOnce({ ...META, schemaVersion: CONFIG_SCHEMA_VERSION - 1 })

      const { initializeConfig } = await import("../init")
      await initializeConfig()

      const stored = setItemMock.mock.calls[0]?.[1] as Config
      expect(stored.theme).toBe("system")
      expect(stored.sidePanel).toEqual({ enabled: true, followSelection: false })
    })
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
