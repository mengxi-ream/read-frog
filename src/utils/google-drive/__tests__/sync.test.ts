import type { Config } from "@/types/config/config"
import type {
  ConfigMeta,
  ConfigValueAndMeta,
  LastSyncedConfigMeta,
  LastSyncedConfigValueAndMeta,
} from "@/types/config/meta"
import { DEFAULT_PROVIDER_CONFIG } from "@read-frog/providers"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { fakeBrowser } from "wxt/testing/fake-browser"
import { storage } from "#imports"
import { CONFIG_SYNC_STATE_ITEM } from "@/utils/config-sync/browser-storage"
import { isConfigSyncActive } from "@/utils/config-sync/drive"
import { createConfigSyncState } from "@/utils/config-sync/state"
import { ConfigVersionTooNewError } from "@/utils/config/errors"
import {
  getLocalConfigAndMeta,
  readStoredConfig,
  setLocalConfigAndMeta,
} from "@/utils/config/storage"
import { getLastSyncedConfigAndMeta, setLastSyncConfigAndMeta } from "@/utils/config/sync"
import { buildFreshDefaultConfig } from "@/utils/constants/config"
import { sendMessage } from "@/utils/message"
import { getGoogleUserInfo, GoogleAccountChangedError, getValidAccessToken } from "../auth"
import { getRemoteConfigAndMetaWithUserEmail, setRemoteConfigAndMeta } from "../storage"
import { syncConfig, syncMergedConfig } from "../sync"

// Mock the storage modules. With no stored config to compare with, the
// fallback write dates nothing, unless a test gives one.
vi.mock("@/utils/config/storage", () => ({
  getLocalConfigAndMeta: vi.fn<(...args: any[]) => any>(),
  setLocalConfigAndMeta: vi.fn<(...args: any[]) => any>(),
  readStoredConfig: vi.fn<(...args: any[]) => any>(async () => null),
}))

vi.mock("@/utils/config/sync", () => ({
  getLastSyncedConfigAndMeta: vi.fn<(...args: any[]) => any>(),
  setLastSyncConfigAndMeta: vi.fn<(...args: any[]) => any>(),
}))

// No background to write what Drive brought: written here, as when it cannot
// be reached, unless a test says otherwise.
vi.mock("@/utils/message", () => ({
  sendMessage: vi.fn<(...args: any[]) => any>(async () => {
    throw new Error("Could not establish connection")
  }),
}))

vi.mock("../storage", () => ({
  getRemoteConfigAndMetaWithUserEmail: vi.fn<(...args: any[]) => any>(),
  setRemoteConfigAndMeta: vi.fn<(...args: any[]) => any>(),
}))

// Cloud sync is off unless a test turns it on; the rest of the module stays real.
vi.mock("@/utils/config-sync/drive", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/utils/config-sync/drive")>()),
  isConfigSyncActive: vi.fn<(...args: any[]) => Promise<boolean>>(async () => false),
}))

// `GoogleAccountChangedError` stays real — the tests assert on the class.
vi.mock("../auth", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../auth")>()),
  getValidAccessToken: vi.fn<(...args: any[]) => any>(),
  getGoogleUserInfo: vi.fn<(...args: any[]) => any>(),
}))

// A config told apart by two settings of its own. A real one under them: a
// sync looks at the providers' API keys and headers.
interface TestConfig {
  setting1: string
  setting2: number
}

function createTestConfig(overrides: Partial<TestConfig> = {}): TestConfig {
  return {
    ...(buildFreshDefaultConfig() as unknown as TestConfig),
    setting1: "default",
    setting2: 100,
    ...overrides,
  }
}

function createConfigValueAndMeta(
  config: TestConfig,
  meta: Partial<ConfigMeta> = {},
): ConfigValueAndMeta {
  return {
    value: config as any,
    meta: {
      schemaVersion: 1,
      lastModifiedAt: 1000,
      ...meta,
    },
  }
}

function createLastSyncedConfigValueAndMeta(
  config: TestConfig,
  meta: Partial<LastSyncedConfigMeta> = {},
): LastSyncedConfigValueAndMeta {
  return {
    value: config as any,
    meta: {
      schemaVersion: 1,
      lastModifiedAt: 1000,
      lastSyncedAt: 1000,
      email: "a@test.com",
      ...meta,
    },
  }
}

describe("syncConfig", () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  describe("1. First Login (No Previous Sync)", () => {
    it("1.1 should download when remote exists", async () => {
      const localConfig = createTestConfig({ setting1: "local" })
      const remoteConfig = createTestConfig({ setting1: "remote" })

      vi.mocked(getLocalConfigAndMeta).mockResolvedValue(
        createConfigValueAndMeta(localConfig, { lastModifiedAt: 1000 }),
      )
      vi.mocked(getLastSyncedConfigAndMeta).mockResolvedValue(null)
      vi.mocked(getRemoteConfigAndMetaWithUserEmail).mockResolvedValue({
        configValueAndMeta: createConfigValueAndMeta(remoteConfig, { lastModifiedAt: 2000 }),
        email: "a@test.com",
      })

      const result = await syncConfig()

      expect(result).toEqual({ status: "success", action: "downloaded" })
      expect(setLocalConfigAndMeta).toHaveBeenCalledWith(remoteConfig, expect.any(Object))
      expect(setLastSyncConfigAndMeta).toHaveBeenCalledWith(
        remoteConfig,
        expect.objectContaining({ email: "a@test.com" }),
      )
      expect(setRemoteConfigAndMeta).not.toHaveBeenCalled()
    })

    it("1.2 should upload when no remote exists", async () => {
      const localConfig = createTestConfig({ setting1: "local" })

      vi.mocked(getLocalConfigAndMeta).mockResolvedValue(
        createConfigValueAndMeta(localConfig, { lastModifiedAt: 1000 }),
      )
      vi.mocked(getLastSyncedConfigAndMeta).mockResolvedValue(null)
      vi.mocked(getRemoteConfigAndMetaWithUserEmail).mockResolvedValue({
        configValueAndMeta: null,
        email: "a@test.com",
      })

      const result = await syncConfig()

      expect(result).toEqual({ status: "success", action: "uploaded" })
      // The second argument is the caller's access token, so both halves of one
      // Sync click reach the same account; undefined here because this test
      // calls `syncConfig()` with none.
      expect(setRemoteConfigAndMeta).toHaveBeenCalledWith(
        createConfigValueAndMeta(localConfig, { lastModifiedAt: 1000 }),
        undefined,
      )
      expect(setLastSyncConfigAndMeta).toHaveBeenCalledWith(
        localConfig,
        expect.objectContaining({ email: "a@test.com" }),
      )
      expect(setLocalConfigAndMeta).not.toHaveBeenCalled()
    })

    /**
     * One Sync click takes one token and both halves must use it. Each helper
     * resolving its own is how a single click could write the config to the
     * account the user started on and the glossary to one another tab switched
     * to.
     */
    it("1.3 passes the caller's token down to every Drive call", async () => {
      const localConfig = createTestConfig({ setting1: "local" })
      vi.mocked(getLocalConfigAndMeta).mockResolvedValue(
        createConfigValueAndMeta(localConfig, { lastModifiedAt: 1000 }),
      )
      vi.mocked(getLastSyncedConfigAndMeta).mockResolvedValue(null)
      vi.mocked(getRemoteConfigAndMetaWithUserEmail).mockResolvedValue({
        configValueAndMeta: null,
        email: "a@test.com",
      })

      await syncConfig("token-from-the-click")

      expect(getRemoteConfigAndMetaWithUserEmail).toHaveBeenCalledWith("token-from-the-click")
      expect(setRemoteConfigAndMeta).toHaveBeenCalledWith(expect.anything(), "token-from-the-click")
    })
  })

  describe("2. Account Switch (User A � User B)", () => {
    it("2.1 should download when remote B exists", async () => {
      const localConfig = createTestConfig({ setting1: "local-A" })
      const remoteBConfig = createTestConfig({ setting1: "remote-B" })

      vi.mocked(getLocalConfigAndMeta).mockResolvedValue(
        createConfigValueAndMeta(localConfig, { lastModifiedAt: 2000 }),
      )
      vi.mocked(getLastSyncedConfigAndMeta).mockResolvedValue(
        createLastSyncedConfigValueAndMeta(localConfig, {
          email: "a@test.com",
          lastModifiedAt: 1000,
        }),
      )
      vi.mocked(getRemoteConfigAndMetaWithUserEmail).mockResolvedValue({
        configValueAndMeta: createConfigValueAndMeta(remoteBConfig, { lastModifiedAt: 3000 }),
        email: "b@test.com",
      })

      const result = await syncConfig()

      expect(result).toEqual({ status: "success", action: "downloaded" })
      expect(setLocalConfigAndMeta).toHaveBeenCalledWith(remoteBConfig, expect.any(Object))
      expect(setLastSyncConfigAndMeta).toHaveBeenCalledWith(
        remoteBConfig,
        expect.objectContaining({ email: "b@test.com" }),
      )
      expect(setRemoteConfigAndMeta).not.toHaveBeenCalled()
    })

    it("2.2 should upload when no remote B exists", async () => {
      const localConfig = createTestConfig({ setting1: "local-A" })

      vi.mocked(getLocalConfigAndMeta).mockResolvedValue(
        createConfigValueAndMeta(localConfig, { lastModifiedAt: 2000 }),
      )
      vi.mocked(getLastSyncedConfigAndMeta).mockResolvedValue(
        createLastSyncedConfigValueAndMeta(localConfig, {
          email: "a@test.com",
          lastModifiedAt: 1000,
        }),
      )
      vi.mocked(getRemoteConfigAndMetaWithUserEmail).mockResolvedValue({
        configValueAndMeta: null,
        email: "b@test.com",
      })

      const result = await syncConfig()

      expect(result).toEqual({ status: "success", action: "uploaded" })
      expect(setRemoteConfigAndMeta).toHaveBeenCalled()
      expect(setLastSyncConfigAndMeta).toHaveBeenCalledWith(
        localConfig,
        expect.objectContaining({ email: "b@test.com" }),
      )
      expect(setLocalConfigAndMeta).not.toHaveBeenCalled()
    })
  })

  describe("3. Same Account Sync (User A continues)", () => {
    describe("3.1 Both Changed", () => {
      it("3.1.1 should return same-changes when content is identical", async () => {
        const baseConfig = createTestConfig({ setting1: "base" })
        const changedConfig = createTestConfig({ setting1: "changed" })

        vi.mocked(getLocalConfigAndMeta).mockResolvedValue(
          createConfigValueAndMeta(changedConfig, { lastModifiedAt: 2000 }),
        )
        vi.mocked(getLastSyncedConfigAndMeta).mockResolvedValue(
          createLastSyncedConfigValueAndMeta(baseConfig, {
            email: "a@test.com",
            lastModifiedAt: 1000,
          }),
        )
        vi.mocked(getRemoteConfigAndMetaWithUserEmail).mockResolvedValue({
          configValueAndMeta: createConfigValueAndMeta(changedConfig, { lastModifiedAt: 2500 }),
          email: "a@test.com",
        })

        const result = await syncConfig()

        expect(result).toEqual({ status: "success", action: "same-changes" })
        expect(setLocalConfigAndMeta).toHaveBeenCalled()
        expect(setRemoteConfigAndMeta).toHaveBeenCalled()
        expect(setLastSyncConfigAndMeta).toHaveBeenCalledWith(
          changedConfig,
          expect.objectContaining({ email: "a@test.com" }),
        )
      })

      it("3.1.2 should return unresolved when content differs", async () => {
        const baseConfig = createTestConfig({ setting1: "base" })
        const localConfig = createTestConfig({ setting1: "local-changed" })
        const remoteConfig = createTestConfig({ setting1: "remote-changed" })

        vi.mocked(getLocalConfigAndMeta).mockResolvedValue(
          createConfigValueAndMeta(localConfig, { lastModifiedAt: 2000 }),
        )
        vi.mocked(getLastSyncedConfigAndMeta).mockResolvedValue(
          createLastSyncedConfigValueAndMeta(baseConfig, {
            email: "a@test.com",
            lastModifiedAt: 1000,
          }),
        )
        vi.mocked(getRemoteConfigAndMetaWithUserEmail).mockResolvedValue({
          configValueAndMeta: createConfigValueAndMeta(remoteConfig, { lastModifiedAt: 2500 }),
          email: "a@test.com",
        })

        const result = await syncConfig()

        expect(result).toEqual({
          status: "unresolved",
          data: {
            base: baseConfig,
            local: localConfig,
            remote: remoteConfig,
          },
        })
        // No storage modifications on conflict
        expect(setLocalConfigAndMeta).not.toHaveBeenCalled()
        expect(setRemoteConfigAndMeta).not.toHaveBeenCalled()
        expect(setLastSyncConfigAndMeta).not.toHaveBeenCalled()
      })
    })

    it("3.2 should download when only remote changed", async () => {
      const baseConfig = createTestConfig({ setting1: "base" })
      const remoteConfig = createTestConfig({ setting1: "remote-changed" })

      vi.mocked(getLocalConfigAndMeta).mockResolvedValue(
        createConfigValueAndMeta(baseConfig, { lastModifiedAt: 1000 }),
      )
      vi.mocked(getLastSyncedConfigAndMeta).mockResolvedValue(
        createLastSyncedConfigValueAndMeta(baseConfig, {
          email: "a@test.com",
          lastModifiedAt: 1000,
        }),
      )
      vi.mocked(getRemoteConfigAndMetaWithUserEmail).mockResolvedValue({
        configValueAndMeta: createConfigValueAndMeta(remoteConfig, { lastModifiedAt: 2000 }),
        email: "a@test.com",
      })

      const result = await syncConfig()

      expect(result).toEqual({ status: "success", action: "downloaded" })
      expect(setLocalConfigAndMeta).toHaveBeenCalledWith(remoteConfig, expect.any(Object))
      expect(setLastSyncConfigAndMeta).toHaveBeenCalled()
      expect(setRemoteConfigAndMeta).not.toHaveBeenCalled()
    })

    it("3.3 should upload when only local changed", async () => {
      const baseConfig = createTestConfig({ setting1: "base" })
      const localConfig = createTestConfig({ setting1: "local-changed" })

      vi.mocked(getLocalConfigAndMeta).mockResolvedValue(
        createConfigValueAndMeta(localConfig, { lastModifiedAt: 2000 }),
      )
      vi.mocked(getLastSyncedConfigAndMeta).mockResolvedValue(
        createLastSyncedConfigValueAndMeta(baseConfig, {
          email: "a@test.com",
          lastModifiedAt: 1000,
        }),
      )
      vi.mocked(getRemoteConfigAndMetaWithUserEmail).mockResolvedValue({
        configValueAndMeta: createConfigValueAndMeta(baseConfig, { lastModifiedAt: 1000 }),
        email: "a@test.com",
      })

      const result = await syncConfig()

      expect(result).toEqual({ status: "success", action: "uploaded" })
      expect(setRemoteConfigAndMeta).toHaveBeenCalled()
      expect(setLastSyncConfigAndMeta).toHaveBeenCalled()
      expect(setLocalConfigAndMeta).not.toHaveBeenCalled()
    })

    it("3.4 should return no-change when nothing changed", async () => {
      const config = createTestConfig({ setting1: "unchanged" })

      vi.mocked(getLocalConfigAndMeta).mockResolvedValue(
        createConfigValueAndMeta(config, { lastModifiedAt: 1000 }),
      )
      vi.mocked(getLastSyncedConfigAndMeta).mockResolvedValue(
        createLastSyncedConfigValueAndMeta(config, { email: "a@test.com", lastModifiedAt: 1000 }),
      )
      vi.mocked(getRemoteConfigAndMetaWithUserEmail).mockResolvedValue({
        configValueAndMeta: createConfigValueAndMeta(config, { lastModifiedAt: 1000 }),
        email: "a@test.com",
      })

      const result = await syncConfig()

      expect(result).toEqual({ status: "success", action: "no-change" })
      // Only lastSyncedAt updated
      expect(setLastSyncConfigAndMeta).toHaveBeenCalled()
      expect(setLocalConfigAndMeta).not.toHaveBeenCalled()
      expect(setRemoteConfigAndMeta).not.toHaveBeenCalled()
    })

    describe("3.5 Remote Inaccessible (null remote)", () => {
      it("3.5.1 should upload when local changed", async () => {
        const baseConfig = createTestConfig({ setting1: "base" })
        const localConfig = createTestConfig({ setting1: "local-changed" })

        vi.mocked(getLocalConfigAndMeta).mockResolvedValue(
          createConfigValueAndMeta(localConfig, { lastModifiedAt: 2000 }),
        )
        vi.mocked(getLastSyncedConfigAndMeta).mockResolvedValue(
          createLastSyncedConfigValueAndMeta(baseConfig, {
            email: "a@test.com",
            lastModifiedAt: 1000,
          }),
        )
        vi.mocked(getRemoteConfigAndMetaWithUserEmail).mockResolvedValue({
          configValueAndMeta: null,
          email: "a@test.com",
        })

        const result = await syncConfig()

        expect(result).toEqual({ status: "success", action: "uploaded" })
        expect(setRemoteConfigAndMeta).toHaveBeenCalled()
        expect(setLastSyncConfigAndMeta).toHaveBeenCalled()
      })

      it("3.5.2 should return no-change when local unchanged", async () => {
        const config = createTestConfig({ setting1: "unchanged" })

        vi.mocked(getLocalConfigAndMeta).mockResolvedValue(
          createConfigValueAndMeta(config, { lastModifiedAt: 1000 }),
        )
        vi.mocked(getLastSyncedConfigAndMeta).mockResolvedValue(
          createLastSyncedConfigValueAndMeta(config, { email: "a@test.com", lastModifiedAt: 1000 }),
        )
        vi.mocked(getRemoteConfigAndMetaWithUserEmail).mockResolvedValue({
          configValueAndMeta: null,
          email: "a@test.com",
        })

        const result = await syncConfig()

        expect(result).toEqual({ status: "success", action: "no-change" })
        expect(setLastSyncConfigAndMeta).toHaveBeenCalled()
        expect(setLocalConfigAndMeta).not.toHaveBeenCalled()
        expect(setRemoteConfigAndMeta).not.toHaveBeenCalled()
      })
    })
  })

  describe("4. Error Handling", () => {
    // The local config is read once Drive's copy is here.
    function downloadNothing() {
      vi.mocked(getLastSyncedConfigAndMeta).mockResolvedValue(null)
      vi.mocked(getRemoteConfigAndMetaWithUserEmail).mockResolvedValue({
        configValueAndMeta: null,
        email: "a@test.com",
      })
    }

    it("should return error status when getLocalConfigAndMeta throws", async () => {
      const testError = new Error("Local storage error")
      downloadNothing()
      vi.mocked(getLocalConfigAndMeta).mockRejectedValue(testError)

      const result = await syncConfig()

      expect(result).toEqual({ status: "error", error: testError })
    })

    it("should return error status when getRemoteConfigAndMetaWithUserEmail throws", async () => {
      const testError = new Error("Network error")
      vi.mocked(getLocalConfigAndMeta).mockResolvedValue(
        createConfigValueAndMeta(createTestConfig()),
      )
      vi.mocked(getLastSyncedConfigAndMeta).mockResolvedValue(null)
      vi.mocked(getRemoteConfigAndMetaWithUserEmail).mockRejectedValue(testError)

      const result = await syncConfig()

      expect(result).toEqual({ status: "error", error: testError })
    })

    it("should wrap non-Error objects in Error", async () => {
      downloadNothing()
      vi.mocked(getLocalConfigAndMeta).mockRejectedValue("string error")

      const result = await syncConfig()

      expect(result.status).toBe("error")
      expect((result as any).error).toBeInstanceOf(Error)
      expect((result as any).error.message).toBe("string error")
    })

    it("should propagate ConfigVersionTooNewError from remote config", async () => {
      const versionError = new ConfigVersionTooNewError("Please upgrade")

      vi.mocked(getLocalConfigAndMeta).mockResolvedValue(
        createConfigValueAndMeta(createTestConfig()),
      )
      vi.mocked(getLastSyncedConfigAndMeta).mockResolvedValue(null)
      vi.mocked(getRemoteConfigAndMetaWithUserEmail).mockRejectedValue(versionError)

      const result = await syncConfig()

      expect(result.status).toBe("error")
      expect((result as any).error).toBeInstanceOf(ConfigVersionTooNewError)
      expect((result as any).error.message).toBe("Please upgrade")
    })
  })
})

describe("syncMergedConfig — bound to the account the sync was started for", () => {
  /**
   * The conflict dialog can stay open indefinitely, so the token is resolved
   * again when the user confirms. The ACCOUNT must still be the one the sync
   * began under: uploading to whoever is current puts the merged config in
   * their Drive while `setLastSyncConfigAndMeta` records the original address
   * as having agreed to it.
   */
  it("refuses, before writing anything, when the account has changed", async () => {
    vi.mocked(getGoogleUserInfo).mockResolvedValue({
      id: "1",
      email: "b@test.com",
      verified_email: true,
    })

    await expect(syncMergedConfig(buildFreshDefaultConfig(), "a@test.com")).rejects.toBeInstanceOf(
      GoogleAccountChangedError,
    )

    expect(setLocalConfigAndMeta).not.toHaveBeenCalled()
    expect(setRemoteConfigAndMeta).not.toHaveBeenCalled()
    expect(setLastSyncConfigAndMeta).not.toHaveBeenCalled()
  })

  it("uploads with the verified token when it is still the same account", async () => {
    vi.mocked(getValidAccessToken).mockResolvedValue("verified-token")
    vi.mocked(getGoogleUserInfo).mockResolvedValue({
      id: "1",
      email: "a@test.com",
      verified_email: true,
    })

    // A real config: unlike the guard above, this path reaches `configSchema`,
    // and the stub shape the other tests use does not satisfy it.
    await syncMergedConfig(buildFreshDefaultConfig(), "a@test.com")

    expect(setRemoteConfigAndMeta).toHaveBeenCalledWith(expect.anything(), "verified-token")
    expect(setLastSyncConfigAndMeta).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ email: "a@test.com" }),
    )
  })

  it("uploads with when the parts cloud sync keeps in step last changed here, after its write", async () => {
    vi.mocked(getValidAccessToken).mockResolvedValue("verified-token")
    vi.mocked(getGoogleUserInfo).mockResolvedValue({
      id: "1",
      email: "a@test.com",
      verified_email: true,
    })
    vi.mocked(getLocalConfigAndMeta).mockResolvedValue({
      value: buildFreshDefaultConfig(),
      meta: { schemaVersion: 1, lastModifiedAt: 2000, syncedPartsModifiedAt: 1500 },
    })

    await syncMergedConfig(buildFreshDefaultConfig(), "a@test.com")

    expect(setRemoteConfigAndMeta).toHaveBeenCalledWith(
      expect.objectContaining({ meta: expect.objectContaining({ syncedPartsModifiedAt: 1500 }) }),
      "verified-token",
    )
  })
})

describe("syncConfig — where cloud sync is on in this browser", () => {
  // Cloud sync keeps what it syncs in step by itself: the settings, the AI
  // actions, the providers. A Drive file, often older, must not put its
  // versions of them back here, where they would look like changes the user
  // just made and go up to the cloud. Drive still brings what cloud sync
  // leaves on each device, and the API keys.
  beforeEach(() => {
    vi.clearAllMocks()
    vi.mocked(isConfigSyncActive).mockResolvedValue(true)
  })

  afterEach(() => {
    vi.mocked(isConfigSyncActive).mockResolvedValue(false)
  })

  const IFAPI_ID = DEFAULT_PROVIDER_CONFIG.ifapi.id

  // The fresh defaults with IF API, a default provider older installs started
  // with. A deep copy: the fresh defaults share their nested objects.
  function defaults(): Config {
    const config = structuredClone(buildFreshDefaultConfig())
    config.providersConfig.push(structuredClone(DEFAULT_PROVIDER_CONFIG.ifapi))
    return config
  }

  function configWith(edit: (config: Config) => void): Config {
    const config = defaults()
    edit(config)
    return config
  }

  function ifapi(config: Config) {
    return config.providersConfig.find((provider) => provider.id === IFAPI_ID) as Record<
      string,
      unknown
    >
  }

  function setIfapi(config: Config, fields: Record<string, unknown>) {
    Object.assign(ifapi(config), fields)
  }

  // A provider the user added, which cloud sync brings to each browser
  // without its API key and headers.
  function gateway(fields: Record<string, unknown> = {}) {
    return {
      ...DEFAULT_PROVIDER_CONFIG["openai-compatible"],
      id: "gateway",
      name: "Gateway",
      baseURL: "https://gateway.example/v1",
      ...fields,
    } as Config["providersConfig"][number]
  }

  function gatewayIn(config: Config) {
    return config.providersConfig.find((provider) => provider.id === "gateway") as
      | Record<string, unknown>
      | undefined
  }

  function sameAccount(lastModifiedAt: number, value = defaults()) {
    return {
      value,
      meta: { schemaVersion: 1, lastModifiedAt, lastSyncedAt: lastModifiedAt, email: "a@test.com" },
    }
  }

  // Here: the user's own action and provider name, which cloud sync brought.
  const local = configWith((config) => {
    config.sideContent.width = 400
    config.selectionToolbar.builtInActions.dictionary.enabled = false
    setIfapi(config, { name: "My IF API", apiKey: "local-key" })
  })
  // In Drive: an older copy of them, another width, and a new key.
  const remote = configWith((config) => {
    config.sideContent.width = 600
    setIfapi(config, { name: "IF API", apiKey: "drive-key", headers: { "X-Org": "drive" } })
  })

  it("a download keeps what cloud sync keeps in step, and takes the rest and the keys", async () => {
    vi.mocked(getLocalConfigAndMeta).mockResolvedValue({
      value: local,
      meta: { schemaVersion: 1, lastModifiedAt: 1000 },
    })
    vi.mocked(getLastSyncedConfigAndMeta).mockResolvedValue(sameAccount(1000))
    vi.mocked(getRemoteConfigAndMetaWithUserEmail).mockResolvedValue({
      configValueAndMeta: { value: remote, meta: { schemaVersion: 1, lastModifiedAt: 2000 } },
      email: "a@test.com",
    })

    const result = await syncConfig()

    expect(result).toEqual({ status: "success", action: "downloaded" })
    const written = vi.mocked(setLocalConfigAndMeta).mock.calls[0]![0]
    expect(written.sideContent.width).toBe(600)
    expect(written.selectionToolbar.builtInActions.dictionary.enabled).toBe(false)
    expect(ifapi(written)).toMatchObject({
      name: "My IF API",
      apiKey: "drive-key",
      headers: { "X-Org": "drive" },
    })
  })

  it("a first download into this browser keeps them too", async () => {
    vi.mocked(getLocalConfigAndMeta).mockResolvedValue({
      value: local,
      meta: { schemaVersion: 1, lastModifiedAt: 1000 },
    })
    vi.mocked(getLastSyncedConfigAndMeta).mockResolvedValue(null)
    vi.mocked(getRemoteConfigAndMetaWithUserEmail).mockResolvedValue({
      configValueAndMeta: { value: remote, meta: { schemaVersion: 1, lastModifiedAt: 2000 } },
      email: "a@test.com",
    })

    await syncConfig()

    const written = vi.mocked(setLocalConfigAndMeta).mock.calls[0]![0]
    expect(ifapi(written)).toMatchObject({ name: "My IF API", apiKey: "drive-key" })
    expect(written.selectionToolbar.builtInActions.dictionary.enabled).toBe(false)
  })

  it("changes on both sides that differ only in those parts are no conflict", async () => {
    const remoteSameElsewhere = configWith((config) => {
      config.sideContent.width = 400
      setIfapi(config, { name: "IF API", apiKey: "local-key" })
    })
    vi.mocked(getLocalConfigAndMeta).mockResolvedValue({
      value: local,
      meta: { schemaVersion: 1, lastModifiedAt: 2000 },
    })
    vi.mocked(getLastSyncedConfigAndMeta).mockResolvedValue(sameAccount(1000))
    vi.mocked(getRemoteConfigAndMetaWithUserEmail).mockResolvedValue({
      configValueAndMeta: {
        value: remoteSameElsewhere,
        meta: { schemaVersion: 1, lastModifiedAt: 2500 },
      },
      email: "a@test.com",
    })

    const result = await syncConfig()

    expect(result).toEqual({ status: "success", action: "same-changes" })
  })

  it("the conflict dialog does not list them", async () => {
    vi.mocked(getLocalConfigAndMeta).mockResolvedValue({
      value: local,
      meta: { schemaVersion: 1, lastModifiedAt: 2000 },
    })
    vi.mocked(getLastSyncedConfigAndMeta).mockResolvedValue({
      value: defaults(),
      meta: { schemaVersion: 1, lastModifiedAt: 1000, lastSyncedAt: 1000, email: "a@test.com" },
    })
    vi.mocked(getRemoteConfigAndMetaWithUserEmail).mockResolvedValue({
      configValueAndMeta: { value: remote, meta: { schemaVersion: 1, lastModifiedAt: 2500 } },
      email: "a@test.com",
    })

    const result = await syncConfig()

    expect(result.status).toBe("unresolved")
    const { base, remote: shown } = (result as Extract<typeof result, { status: "unresolved" }>)
      .data
    for (const config of [base, shown]) {
      expect(config.selectionToolbar.builtInActions).toEqual(local.selectionToolbar.builtInActions)
      expect(ifapi(config).name).toBe("My IF API")
    }
    expect(shown.sideContent.width).toBe(600)
    expect(ifapi(shown).apiKey).toBe("drive-key")
  })

  describe("after a change here only to an action or a provider, landed or the user's", () => {
    // Drive's copy as this browser last synced it, and the config since cloud
    // sync landed (or the user made) a change to an action and a provider.
    const synced = configWith((config) => {
      config.sideContent.width = 400
    })
    const landed = configWith((config) => {
      config.sideContent.width = 400
      config.selectionToolbar.builtInActions.dictionary.enabled = false
      setIfapi(config, { name: "Renamed elsewhere" })
    })

    it("takes a setting another browser changed in Drive with no conflict, and sends the change up", async () => {
      vi.mocked(getLocalConfigAndMeta).mockResolvedValue({
        value: landed,
        meta: { schemaVersion: 1, lastModifiedAt: 2000 },
      })
      vi.mocked(getLastSyncedConfigAndMeta).mockResolvedValue(sameAccount(1000, synced))
      const changedElsewhere = configWith((config) => {
        config.sideContent.width = 600
      })
      vi.mocked(getRemoteConfigAndMetaWithUserEmail).mockResolvedValue({
        configValueAndMeta: {
          value: changedElsewhere,
          meta: { schemaVersion: 1, lastModifiedAt: 2500 },
        },
        email: "a@test.com",
      })

      expect(await syncConfig()).toEqual({ status: "success", action: "downloaded" })

      const written = vi.mocked(setLocalConfigAndMeta).mock.calls[0]![0]
      expect(written.sideContent.width).toBe(600)
      expect(written.selectionToolbar.builtInActions.dictionary.enabled).toBe(false)
      expect(ifapi(written).name).toBe("Renamed elsewhere")
      // A browser that reads Drive's copy of them gets the change too.
      const [uploaded] = vi.mocked(setRemoteConfigAndMeta).mock.calls[0]!
      expect(uploaded.value).toEqual(written)
      expect(vi.mocked(setLastSyncConfigAndMeta).mock.calls.at(-1)![0]).toEqual(written)
    })

    it("keeps an API key given here to a provider Drive's copy has with none, and sends it up", async () => {
      // The provider came with cloud sync, and the user gave it a key here;
      // Drive's copy has it with none, from a browser that synced it before.
      const keyed = configWith((config) => {
        config.sideContent.width = 400
        config.providersConfig.push(gateway({ apiKey: "sk-entered-here" }))
      })
      vi.mocked(getLocalConfigAndMeta).mockResolvedValue({
        value: keyed,
        meta: { schemaVersion: 1, lastModifiedAt: 2000 },
      })
      vi.mocked(getLastSyncedConfigAndMeta).mockResolvedValue(sameAccount(1000, synced))
      const keyless = configWith((config) => {
        config.sideContent.width = 600
        config.providersConfig.push(gateway())
      })
      vi.mocked(getRemoteConfigAndMetaWithUserEmail).mockResolvedValue({
        configValueAndMeta: { value: keyless, meta: { schemaVersion: 1, lastModifiedAt: 2500 } },
        email: "a@test.com",
      })

      expect(await syncConfig()).toEqual({ status: "success", action: "downloaded" })

      const written = vi.mocked(setLocalConfigAndMeta).mock.calls[0]![0]
      expect(written.sideContent.width).toBe(600)
      expect(gatewayIn(written)).toMatchObject({ apiKey: "sk-entered-here" })
      expect(vi.mocked(setRemoteConfigAndMeta).mock.calls[0]![0].value).toEqual(written)
    })

    it("asks when the key given here and the one in Drive's copy differ", async () => {
      const keyedHere = configWith((config) => {
        config.sideContent.width = 400
        config.providersConfig.push(gateway({ apiKey: "sk-entered-here" }))
      })
      vi.mocked(getLocalConfigAndMeta).mockResolvedValue({
        value: keyedHere,
        meta: { schemaVersion: 1, lastModifiedAt: 2000 },
      })
      vi.mocked(getLastSyncedConfigAndMeta).mockResolvedValue(sameAccount(1000, synced))
      const keyedThere = configWith((config) => {
        config.sideContent.width = 600
        config.providersConfig.push(gateway({ apiKey: "sk-entered-there" }))
      })
      vi.mocked(getRemoteConfigAndMetaWithUserEmail).mockResolvedValue({
        configValueAndMeta: { value: keyedThere, meta: { schemaVersion: 1, lastModifiedAt: 2500 } },
        email: "a@test.com",
      })

      const result = await syncConfig()

      expect(result.status).toBe("unresolved")
      const { local: shownLocal, remote: shownRemote } = (
        result as Extract<typeof result, { status: "unresolved" }>
      ).data
      expect(gatewayIn(shownLocal)).toMatchObject({ apiKey: "sk-entered-here" })
      expect(gatewayIn(shownRemote)).toMatchObject({ apiKey: "sk-entered-there" })
      expect(setLocalConfigAndMeta).not.toHaveBeenCalled()
      expect(setRemoteConfigAndMeta).not.toHaveBeenCalled()
    })

    it("still sends it up when Drive has no change", async () => {
      vi.mocked(getLocalConfigAndMeta).mockResolvedValue({
        value: landed,
        meta: { schemaVersion: 1, lastModifiedAt: 2000 },
      })
      vi.mocked(getLastSyncedConfigAndMeta).mockResolvedValue(sameAccount(1000, synced))
      vi.mocked(getRemoteConfigAndMetaWithUserEmail).mockResolvedValue({
        configValueAndMeta: { value: synced, meta: { schemaVersion: 1, lastModifiedAt: 1000 } },
        email: "a@test.com",
      })

      expect(await syncConfig()).toEqual({ status: "success", action: "uploaded" })
      expect(vi.mocked(setRemoteConfigAndMeta).mock.calls[0]![0].value).toEqual(landed)
    })
  })

  describe("the API key and headers of a provider cloud sync brings without them", () => {
    const base = configWith((config) => {
      config.sideContent.width = 400
    })
    const withGateway = (fields: Record<string, unknown> = {}) =>
      configWith((config) => {
        config.sideContent.width = 400
        config.providersConfig.push(gateway(fields))
      })
    const keys = { apiKey: "sk-from-a", headers: { "X-Team": "a" } }

    function setUp(
      here: Config,
      hereModifiedAt: number,
      synced: Config,
      inDrive: Config,
      driveModifiedAt: number,
    ) {
      vi.mocked(getLocalConfigAndMeta).mockResolvedValue({
        value: here,
        meta: { schemaVersion: 1, lastModifiedAt: hereModifiedAt },
      })
      vi.mocked(getLastSyncedConfigAndMeta).mockResolvedValue(sameAccount(1000, synced))
      vi.mocked(getRemoteConfigAndMetaWithUserEmail).mockResolvedValue({
        configValueAndMeta: {
          value: inDrive,
          meta: { schemaVersion: 1, lastModifiedAt: driveModifiedAt },
        },
        email: "a@test.com",
      })
    }

    it("are Drive's, here and in Drive, when it came here since the last sync", async () => {
      // Drive's copy had the provider then, with them, and this browser did not.
      setUp(withGateway(), 2000, base, withGateway(keys), 1000)

      expect(await syncConfig()).toEqual({ status: "success", action: "uploaded" })

      expect(gatewayIn(vi.mocked(setLocalConfigAndMeta).mock.calls[0]![0])).toMatchObject(keys)
      expect(gatewayIn(vi.mocked(setRemoteConfigAndMeta).mock.calls[0]![0].value)).toMatchObject(
        keys,
      )
      expect(gatewayIn(vi.mocked(setLastSyncConfigAndMeta).mock.calls[0]![0])).toMatchObject(keys)
    })

    it("stay here when Drive's copy brings the provider with none", async () => {
      // This browser had the provider at the last sync, and Drive's copy did
      // not: another browser it came to without them put it there since.
      setUp(withGateway(keys), 1000, base, withGateway(), 2000)

      expect(await syncConfig()).toEqual({ status: "success", action: "downloaded" })

      expect(gatewayIn(vi.mocked(setLocalConfigAndMeta).mock.calls[0]![0])).toMatchObject(keys)
    })

    it("stay here when Drive's copy lost them on the way, from a browser that never had them", async () => {
      // This browser put them in Drive's copy, which went up again since from
      // a browser cloud sync brought the provider to without them.
      setUp(withGateway(keys), 1000, withGateway(keys), withGateway(), 2000)

      expect(await syncConfig()).toEqual({ status: "success", action: "downloaded" })

      expect(gatewayIn(vi.mocked(setLocalConfigAndMeta).mock.calls[0]![0])).toMatchObject(keys)
    })

    // The user removes them by clearing them: a key as "", headers as {}.
    const removed = { apiKey: "", headers: {} }

    it("go away here once another browser removed them", async () => {
      setUp(withGateway(keys), 1000, withGateway(keys), withGateway(removed), 2000)

      expect(await syncConfig()).toEqual({ status: "success", action: "downloaded" })

      expect(gatewayIn(vi.mocked(setLocalConfigAndMeta).mock.calls[0]![0])).toMatchObject(removed)
    })

    it("go away in Drive once removed here", async () => {
      setUp(withGateway(removed), 2000, withGateway(keys), withGateway(keys), 1000)

      expect(await syncConfig()).toEqual({ status: "success", action: "uploaded" })

      expect(gatewayIn(vi.mocked(setRemoteConfigAndMeta).mock.calls[0]![0].value)).toMatchObject(
        removed,
      )
      expect(setLocalConfigAndMeta).not.toHaveBeenCalled()
    })

    describe("given in one browser, synced with Drive before cloud sync brought the provider to the other", () => {
      // Each browser's config and record of its last sync, and Drive's copy,
      // as the code under test writes them.
      interface Browser {
        local: ConfigValueAndMeta
        lastSynced: LastSyncedConfigValueAndMeta | null
      }
      let drive: ConfigValueAndMeta

      function makeBrowser(lastSynced: boolean): Browser {
        return {
          local: { value: structuredClone(base), meta: { schemaVersion: 1, lastModifiedAt: 1000 } },
          lastSynced: lastSynced ? structuredClone(sameAccount(1000, base)) : null,
        }
      }

      function edit(browser: Browser, at: number, change: (config: Config) => void) {
        const value = structuredClone(browser.local.value)
        change(value)
        browser.local = { value, meta: { ...browser.local.meta, lastModifiedAt: at } }
      }

      function syncOn(browser: Browser) {
        vi.mocked(getLocalConfigAndMeta).mockImplementation(async () =>
          structuredClone(browser.local),
        )
        vi.mocked(setLocalConfigAndMeta).mockImplementation(async (value, meta) => {
          browser.local = {
            value: structuredClone(value),
            meta: { ...browser.local.meta, ...meta },
          }
        })
        vi.mocked(getLastSyncedConfigAndMeta).mockImplementation(async () =>
          structuredClone(browser.lastSynced),
        )
        vi.mocked(setLastSyncConfigAndMeta).mockImplementation(async (value, meta) => {
          browser.lastSynced = { value: structuredClone(value), meta: meta as LastSyncedConfigMeta }
        })
        vi.mocked(getRemoteConfigAndMetaWithUserEmail).mockImplementation(async () => ({
          configValueAndMeta: structuredClone(drive),
          email: "a@test.com",
        }))
        vi.mocked(setRemoteConfigAndMeta).mockImplementation(async (valueAndMeta) => {
          drive = structuredClone(valueAndMeta)
        })
        return syncConfig()
      }

      for (const firstSync of [false, true]) {
        it(`stays in both and in Drive${firstSync ? ", the other's first sync" : ""}`, async () => {
          drive = { value: structuredClone(base), meta: { schemaVersion: 1, lastModifiedAt: 1000 } }
          const a = makeBrowser(true)
          const b = makeBrowser(!firstSync)

          // On A, the user adds the provider with its key, and syncs with Drive.
          edit(a, 2000, (config) => config.providersConfig.push(gateway(keys)))
          expect(await syncOn(a)).toEqual({ status: "success", action: "uploaded" })
          // B syncs with Drive before cloud sync brings the provider there.
          expect(await syncOn(b)).toEqual({ status: "success", action: "downloaded" })
          expect(gatewayIn(b.local.value)).toBeUndefined()
          // Cloud sync brings it to B, without them, and B syncs with Drive
          // to get them; then A syncs again.
          edit(b, 3000, (config) => config.providersConfig.push(gateway()))
          expect(await syncOn(b)).toEqual({ status: "success", action: "uploaded" })
          expect(await syncOn(a)).toEqual({ status: "success", action: "downloaded" })

          for (const config of [a.local.value, b.local.value, drive.value]) {
            expect(gatewayIn(config)).toMatchObject(keys)
          }
        })
      }

      it("stays, and comes to the other, when the other's Drive sync dropped the provider", async () => {
        // A sync with changes on both sides dates the config to when it ran.
        const t = Date.now()
        drive = { value: structuredClone(base), meta: { schemaVersion: 1, lastModifiedAt: 1000 } }
        const a = makeBrowser(true)
        const b = makeBrowser(true)

        edit(a, t + 1000, (config) => config.providersConfig.push(gateway(keys)))
        expect(await syncOn(a)).toEqual({ status: "success", action: "uploaded" })
        // B has landed a change from elsewhere: its Drive sync sends its own
        // providers up, and Drive's copy loses the new one.
        edit(b, t + 2000, (config) => setIfapi(config, { name: "Renamed elsewhere" }))
        expect(await syncOn(b)).toEqual({ status: "success", action: "same-changes" })
        expect(gatewayIn(drive.value)).toBeUndefined()
        // Cloud sync brings the provider to B without them, and it goes up so.
        edit(b, t + 3000, (config) => config.providersConfig.push(gateway()))
        expect(await syncOn(b)).toEqual({ status: "success", action: "uploaded" })
        expect(await syncOn(a)).toEqual({ status: "success", action: "downloaded" })
        expect(gatewayIn(a.local.value)).toMatchObject(keys)

        // A's next change takes them to Drive's copy, and from there to B.
        edit(a, t + 4000, (config) => {
          config.sideContent.width = 500
        })
        expect(await syncOn(a)).toEqual({ status: "success", action: "uploaded" })
        expect(await syncOn(b)).toEqual({ status: "success", action: "downloaded" })
        for (const config of [a.local.value, b.local.value, drive.value]) {
          expect(gatewayIn(config)).toMatchObject(keys)
        }
      })

      it("stays in both and in Drive when the other syncs Drive with cloud sync off", async () => {
        drive = { value: structuredClone(base), meta: { schemaVersion: 1, lastModifiedAt: 1000 } }
        const a = makeBrowser(true)
        const b = makeBrowser(true)

        edit(a, 2000, (config) => config.providersConfig.push(gateway(keys)))
        expect(await syncOn(a)).toEqual({ status: "success", action: "uploaded" })
        expect(await syncOn(b)).toEqual({ status: "success", action: "downloaded" })
        // Cloud sync brought the provider to B without them before it went
        // off there (signed out, say).
        edit(b, 3000, (config) => config.providersConfig.push(gateway()))
        vi.mocked(isConfigSyncActive).mockResolvedValueOnce(false)
        expect(await syncOn(b)).toEqual({ status: "success", action: "uploaded" })
        expect(await syncOn(a)).toEqual({ status: "success", action: "downloaded" })

        for (const config of [a.local.value, b.local.value, drive.value]) {
          expect(gatewayIn(config)).toMatchObject(keys)
        }
      })
    })
  })

  it("a conflict resolved later keeps what cloud sync brought in meanwhile", async () => {
    vi.mocked(getValidAccessToken).mockResolvedValue("token")
    vi.mocked(getGoogleUserInfo).mockResolvedValue({
      id: "1",
      email: "a@test.com",
      verified_email: true,
    })
    // Cloud sync changed the provider while the dialog was open.
    const now = configWith((config) => setIfapi(config, { name: "Renamed elsewhere" }))
    vi.mocked(getLocalConfigAndMeta).mockResolvedValue({
      value: now,
      meta: { schemaVersion: 1, lastModifiedAt: 3000 },
    })
    const merged = configWith((config) => {
      config.sideContent.width = 600
      setIfapi(config, { name: "My IF API", apiKey: "chosen-key" })
    })

    await syncMergedConfig(merged, "a@test.com")

    const written = vi.mocked(setLocalConfigAndMeta).mock.calls[0]![0]
    expect(written.sideContent.width).toBe(600)
    expect(ifapi(written)).toMatchObject({ name: "Renamed elsewhere", apiKey: "chosen-key" })
  })

  describe("with a change cloud sync landed while Drive's copy was on its way", () => {
    // Cloud sync renames the provider, here, as the download runs.
    const landed = configWith((config) => {
      config.sideContent.width = 400
      config.selectionToolbar.builtInActions.dictionary.enabled = false
      setIfapi(config, { name: "Renamed elsewhere", apiKey: "local-key" })
    })

    function landDuringDownload(remoteValue: Config, landedAt: number) {
      vi.mocked(getLocalConfigAndMeta).mockResolvedValue({
        value: local,
        meta: { schemaVersion: 1, lastModifiedAt: 1000 },
      })
      vi.mocked(getRemoteConfigAndMetaWithUserEmail).mockImplementation(async () => {
        vi.mocked(getLocalConfigAndMeta).mockResolvedValue({
          value: landed,
          meta: { schemaVersion: 1, lastModifiedAt: landedAt },
        })
        return {
          configValueAndMeta: {
            value: remoteValue,
            meta: { schemaVersion: 1, lastModifiedAt: 2000 },
          },
          email: "a@test.com",
        }
      })
    }

    it("a first download keeps it", async () => {
      vi.mocked(getLastSyncedConfigAndMeta).mockResolvedValue(null)
      landDuringDownload(remote, 1500)

      expect(await syncConfig()).toEqual({ status: "success", action: "downloaded" })

      const written = vi.mocked(setLocalConfigAndMeta).mock.calls[0]![0]
      expect(written.sideContent.width).toBe(600)
      expect(ifapi(written)).toMatchObject({ name: "Renamed elsewhere", apiKey: "drive-key" })
    })

    it("the same changes on both sides keep it", async () => {
      vi.mocked(getLastSyncedConfigAndMeta).mockResolvedValue(sameAccount(1000))
      landDuringDownload(
        configWith((config) => {
          config.sideContent.width = 400
          setIfapi(config, { name: "IF API", apiKey: "local-key" })
        }),
        2500,
      )

      expect(await syncConfig()).toEqual({ status: "success", action: "same-changes" })

      const written = vi.mocked(setLocalConfigAndMeta).mock.calls[0]![0]
      expect(ifapi(written).name).toBe("Renamed elsewhere")
      expect(vi.mocked(setRemoteConfigAndMeta).mock.calls[0]![0].value).toEqual(written)
    })
  })

  it("is off, and Drive brings everything, while cloud sync is not on", async () => {
    vi.mocked(isConfigSyncActive).mockResolvedValue(false)
    vi.mocked(getLocalConfigAndMeta).mockResolvedValue({
      value: local,
      meta: { schemaVersion: 1, lastModifiedAt: 1000 },
    })
    vi.mocked(getLastSyncedConfigAndMeta).mockResolvedValue(sameAccount(1000))
    vi.mocked(getRemoteConfigAndMetaWithUserEmail).mockResolvedValue({
      configValueAndMeta: { value: remote, meta: { schemaVersion: 1, lastModifiedAt: 2000 } },
      email: "a@test.com",
    })

    await syncConfig()

    expect(setLocalConfigAndMeta).toHaveBeenCalledWith(remote, expect.any(Object))
  })
})

describe("syncConfig — writing what Drive brought", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    fakeBrowser.reset()
  })

  // The background writes it, so that cloud sync's change tracker does not
  // take an older copy in Drive for a change the user just made.
  it("has the background write it, as no change the user made", async () => {
    vi.mocked(sendMessage).mockResolvedValueOnce(undefined)
    const remote = buildFreshDefaultConfig()
    remote.sideContent.width = 640
    vi.mocked(getLocalConfigAndMeta).mockResolvedValue({
      value: buildFreshDefaultConfig(),
      meta: { schemaVersion: 1, lastModifiedAt: 1000 },
    })
    vi.mocked(getLastSyncedConfigAndMeta).mockResolvedValue(null)
    vi.mocked(getRemoteConfigAndMetaWithUserEmail).mockResolvedValue({
      configValueAndMeta: { value: remote, meta: { schemaVersion: 1, lastModifiedAt: 2000 } },
      email: "a@test.com",
    })

    expect(await syncConfig()).toEqual({ status: "success", action: "downloaded" })

    expect(sendMessage).toHaveBeenCalledWith("writeConfigFromGoogleDrive", {
      config: remote,
      meta: { schemaVersion: 1, lastModifiedAt: 2000 },
    })
    expect(setLocalConfigAndMeta).not.toHaveBeenCalled()
  })

  // With the background down, nothing announces it: cloud sync counts it when
  // it next runs, by the copy's date as the background would have dated it.
  it("writes it here, dated as the background would, when the background does not answer", async () => {
    const here = buildFreshDefaultConfig()
    const remote = buildFreshDefaultConfig()
    remote.providersConfig.find((provider) => provider.id === "google-translate-default")!.name =
      "Work"
    vi.mocked(readStoredConfig).mockResolvedValueOnce({
      config: here,
      repairs: [],
      raw: here,
      schemaVersion: 1,
      lastModifiedAt: 1000,
      syncedPartsModifiedAt: 1000,
      syncedPartsFromDrive: false,
    })
    vi.mocked(getLocalConfigAndMeta).mockResolvedValue({
      value: here,
      meta: { schemaVersion: 1, lastModifiedAt: 1000, syncedPartsModifiedAt: 1000 },
    })
    vi.mocked(getLastSyncedConfigAndMeta).mockResolvedValue(null)
    const meta = {
      schemaVersion: 1,
      lastModifiedAt: 2000,
      syncedPartsModifiedAt: 1500,
      syncedPartsFromDrive: true,
    }
    vi.mocked(getRemoteConfigAndMetaWithUserEmail).mockResolvedValue({
      configValueAndMeta: { value: remote, meta },
      email: "a@test.com",
    })

    expect(await syncConfig()).toEqual({ status: "success", action: "downloaded" })

    expect(setLocalConfigAndMeta).toHaveBeenCalledWith(remote, meta)
  })

  // Where the copy is downloaded, they are dated to it, not to when the copy
  // was saved: saved later for another setting, older values stay older.
  it("uploads with when the parts cloud sync keeps in step last changed here", async () => {
    const config = buildFreshDefaultConfig()
    vi.mocked(getLocalConfigAndMeta).mockResolvedValue({
      value: config,
      meta: { schemaVersion: 1, lastModifiedAt: 2000, syncedPartsModifiedAt: 1500 },
    })
    vi.mocked(getLastSyncedConfigAndMeta).mockResolvedValue(
      createLastSyncedConfigValueAndMeta(createTestConfig()),
    )
    vi.mocked(getRemoteConfigAndMetaWithUserEmail).mockResolvedValue({
      configValueAndMeta: { value: config, meta: { schemaVersion: 1, lastModifiedAt: 3000 } },
      email: "a@test.com",
    })

    expect(await syncConfig()).toEqual({ status: "success", action: "same-changes" })

    expect(setRemoteConfigAndMeta).toHaveBeenCalledWith(
      { value: config, meta: expect.objectContaining({ syncedPartsModifiedAt: 1500 }) },
      undefined,
    )
  })

  // What cloud sync landed here is no later than the cloud's answer that
  // brought it, and may be later than the user's last change.
  it("uploads them dated to when cloud sync last held all the cloud had, when later", async () => {
    await storage.setItem(CONFIG_SYNC_STATE_ITEM, { ...createConfigSyncState(), baseTakenAt: 2500 })
    const config = buildFreshDefaultConfig()
    vi.mocked(getLocalConfigAndMeta).mockResolvedValue({
      value: config,
      meta: { schemaVersion: 1, lastModifiedAt: 2000, syncedPartsModifiedAt: 1500 },
    })
    vi.mocked(getLastSyncedConfigAndMeta).mockResolvedValue(
      createLastSyncedConfigValueAndMeta(createTestConfig()),
    )
    vi.mocked(getRemoteConfigAndMetaWithUserEmail).mockResolvedValue({
      configValueAndMeta: null,
      email: "a@test.com",
    })

    expect(await syncConfig()).toEqual({ status: "success", action: "uploaded" })

    expect(setRemoteConfigAndMeta).toHaveBeenCalledWith(
      { value: config, meta: expect.objectContaining({ syncedPartsModifiedAt: 2500 }) },
      undefined,
    )
  })
})
