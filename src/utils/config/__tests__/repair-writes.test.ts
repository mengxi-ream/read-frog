import type { Config } from "@/types/config/config"
import { DEFAULT_PROVIDER_CONFIG, isAPIProviderConfig } from "@read-frog/providers"
import { createStore } from "jotai"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { fakeBrowser } from "wxt/testing/fake-browser"
import { storage } from "#imports"
import { configSchema } from "@/types/config/config"
import { writeConfigAtom } from "@/utils/atoms/config"
import { getAllBackupsWithMetadata } from "@/utils/backup/storage"
import { buildAllBetaFeaturesConfig } from "@/utils/beta-features"
import { createBrowserConfigSyncStorage } from "@/utils/config-sync/browser-storage"
import { CONFIG_SCHEMA_VERSION, DEFAULT_CONFIG } from "@/utils/constants/config"
import { getBuiltInDictionaryAction } from "@/utils/custom-actions"
import { initializeConfig } from "../init"
import {
  getLocalConfig,
  getLocalConfigAndMeta,
  setLocalConfig,
  setLocalConfigAndMeta,
} from "../storage"

// Lets one test make the backup fail; every other call goes to the real one.
const backupControl = vi.hoisted(() => ({ fail: false }))
vi.mock("@/utils/backup/storage", async (importOriginal) => {
  const original = await importOriginal<typeof import("@/utils/backup/storage")>()
  return {
    ...original,
    addBackup: vi.fn<typeof original.addBackup>(async (...args) => {
      if (backupControl.fail) throw new Error("storage full")
      return original.addBackup(...args)
    }),
  }
})

type RawConfig = Record<string, any>

const OPENAI_ID = "openai-default"
const GATEWAY_ID = "my-gateway"

/**
 * A valid config holding the user's own records. Already as initializeConfig
 * leaves it in a dev build (beta on, keys from the env), so a test sees only
 * the changes a repair makes.
 */
function userConfig(): RawConfig {
  const config: RawConfig = structuredClone(DEFAULT_CONFIG)
  config.betaExperience = buildAllBetaFeaturesConfig(true)
  // Stored as the version before too: v155 moves a v154 "panel" click to "translate".
  config.floatingButton.clickAction = "translate"
  config.providersConfig = config.providersConfig.map((provider: RawConfig) =>
    provider.id === OPENAI_ID ? { ...provider, apiKey: "sk-user-openai" } : provider,
  )
  config.providersConfig.push({
    ...DEFAULT_PROVIDER_CONFIG["openai-compatible"],
    id: GATEWAY_ID,
    name: "My gateway",
    apiKey: "sk-user-gateway",
    baseURL: "https://gateway.example/v1",
  })
  config.selectionToolbar.customActions = [
    { ...getBuiltInDictionaryAction(DEFAULT_CONFIG.selectionToolbar), id: "custom-a", name: "A" },
  ]
  config.providersConfig = config.providersConfig.map((provider: RawConfig) => {
    if (!isAPIProviderConfig(provider as Config["providersConfig"][number])) return provider
    const envApiKey = import.meta.env[`WXT_${provider.provider.toUpperCase()}_API_KEY`] as
      | string
      | undefined
    return envApiKey ? { ...provider, apiKey: envApiKey } : provider
  })
  return config
}

/** `userConfig` with one setting broken: the selection toolbar's opacity. */
function brokenUserConfig(): RawConfig {
  const config = userConfig()
  config.selectionToolbar.opacity = "high"
  return config
}

/** What `brokenUserConfig` is repaired to. */
function repairedUserConfig(): Config {
  return configSchema.parse(userConfig())
}

async function store(value: unknown, schemaVersion = CONFIG_SCHEMA_VERSION) {
  await storage.setItem("local:config", value)
  await storage.setMeta("local:config", { schemaVersion, lastModifiedAt: 1 })
}

async function stored() {
  return storage.getItem<Config>("local:config")
}

async function backups() {
  return getAllBackupsWithMetadata()
}

beforeEach(() => {
  fakeBrowser.reset()
  backupControl.fail = false
})

describe("reading a stored config that needs repairs", () => {
  it("repairs it in memory only: nothing is written and nothing backed up", async () => {
    const broken = brokenUserConfig()
    await store(broken)

    expect(await getLocalConfig()).toEqual(repairedUserConfig())
    expect((await getLocalConfigAndMeta()).value).toEqual(repairedUserConfig())
    expect(await stored()).toEqual(broken)
    expect(await backups()).toEqual([])
  })
})

describe("writing over a stored config that needs repairs keeps it in the backups first", () => {
  it("setLocalConfig", async () => {
    const broken = brokenUserConfig()
    await store(broken)
    const next = { ...repairedUserConfig(), uiLanguage: "ja" as const }

    await setLocalConfig(next)

    expect(await stored()).toEqual(next)
    const [backup, ...rest] = await backups()
    expect(rest).toEqual([])
    expect(backup).toMatchObject({ schemaVersion: CONFIG_SCHEMA_VERSION, config: broken })
  })

  it("setLocalConfigAndMeta", async () => {
    const broken = brokenUserConfig()
    await store(broken)

    await setLocalConfigAndMeta(repairedUserConfig(), { lastModifiedAt: 2 })

    expect(await stored()).toEqual(repairedUserConfig())
    expect(await backups()).toMatchObject([{ config: broken }])
  })

  it("writeConfigAtom, which applies the change to the repaired config and keeps everything else", async () => {
    const broken = brokenUserConfig()
    await store(broken)

    await createStore().set(writeConfigAtom, { uiLanguage: "ja" })

    expect(await stored()).toEqual({ ...repairedUserConfig(), uiLanguage: "ja" })
    expect(await backups()).toMatchObject([
      { schemaVersion: CONFIG_SCHEMA_VERSION, config: broken },
    ])
  })

  it("the sync's landing, before the check it makes right before writing", async () => {
    const broken = brokenUserConfig()
    await store(broken)
    const syncStorage = createBrowserConfigSyncStorage()

    await syncStorage.keepRepairedConfig()
    expect(await backups()).toMatchObject([{ config: broken }])

    // Nothing is read between the check and the write.
    const reads = vi.spyOn(fakeBrowser.storage.local, "get")
    const writes = vi.spyOn(fakeBrowser.storage.local, "set")
    const next = { ...repairedUserConfig(), uiLanguage: "ja" as const }
    await syncStorage.writeConfig(next)
    const firstWrite = Math.min(...writes.mock.invocationCallOrder)
    expect(reads.mock.invocationCallOrder.filter((order) => order < firstWrite)).toEqual([])
    expect(await stored()).toEqual(next)
    expect(await backups()).toHaveLength(1)
  })

  it("backs up nothing when the stored config is valid", async () => {
    await store(userConfig())

    await setLocalConfig(repairedUserConfig())
    await createStore().set(writeConfigAtom, { uiLanguage: "ja" })

    expect(await backups()).toEqual([])
  })

  it("does not write when the backup fails", async () => {
    const broken = brokenUserConfig()
    await store(broken)
    backupControl.fail = true

    await expect(setLocalConfig(repairedUserConfig())).rejects.toThrow("storage full")
    await expect(createStore().set(writeConfigAtom, { uiLanguage: "ja" })).rejects.toThrow(
      "storage full",
    )

    expect(await stored()).toEqual(broken)
  })
})

describe("initializeConfig with a stored config that needs repairs", () => {
  it("repairs only the part that fails, and keeps the original in the backups", async () => {
    const broken = brokenUserConfig()
    await store(broken)

    const { isFreshInstall } = await initializeConfig()

    expect(isFreshInstall).toBe(false)
    expect(await stored()).toEqual(repairedUserConfig())
    expect(await backups()).toMatchObject([
      { schemaVersion: CONFIG_SCHEMA_VERSION, config: broken },
    ])
  })

  it("keeps the original as it was found, at the version it was stored in", async () => {
    const broken = brokenUserConfig()
    await store(broken, CONFIG_SCHEMA_VERSION - 1)

    await initializeConfig()

    expect(await stored()).toEqual(repairedUserConfig())
    expect(await storage.getMeta("local:config")).toMatchObject({
      schemaVersion: CONFIG_SCHEMA_VERSION,
    })
    expect(await backups()).toMatchObject([
      { schemaVersion: CONFIG_SCHEMA_VERSION - 1, config: broken },
    ])
  })

  it("leaves a valid stored config alone and backs up nothing", async () => {
    await store(userConfig())

    await initializeConfig()

    expect(await stored()).toEqual(userConfig())
    expect(await backups()).toEqual([])
  })

  it("leaves the config as stored when the backup fails", async () => {
    const broken = brokenUserConfig()
    await store(broken)
    backupControl.fail = true

    await initializeConfig()

    expect(await stored()).toEqual(broken)
  })

  it("stores what the migrations changed, at this version and unrepaired, when the backup fails", async () => {
    // As stored before v140, which added what runs input translation.
    const broken = brokenUserConfig()
    delete broken.inputTranslation.hotkey
    delete broken.inputTranslation.shortcut
    await store(broken, 139)
    backupControl.fail = true

    await initializeConfig()

    const after = (await stored()) as RawConfig
    expect(after.inputTranslation).toMatchObject({ hotkey: "tripleSpace", shortcut: "Alt+Shift+I" })
    expect(after.selectionToolbar.opacity).toBe("high")
    expect(await storage.getMeta("local:config")).toMatchObject({
      schemaVersion: CONFIG_SCHEMA_VERSION,
    })
    expect(await backups()).toEqual([])
  })

  it("keeps a stored value that is not a config in the backups before starting fresh", async () => {
    await store("not a config")

    const { isFreshInstall } = await initializeConfig()

    expect(isFreshInstall).toBe(true)
    expect(configSchema.safeParse(await stored()).success).toBe(true)
    expect(await backups()).toMatchObject([{ config: "not a config" }])
  })
})
