import { beforeEach, describe, expect, it, vi } from "vitest"
import { storage } from "#imports"
import { readStoredConfig } from "@/utils/config/storage"
import { buildFreshDefaultConfig, CONFIG_STORAGE_KEY } from "@/utils/constants/config"
import { sendMessage } from "@/utils/message"
import { backUpConfig, CONFIG_SYNC_STATE_ITEM, readStoredConfigSyncState } from "../browser-storage"
import { resetConfigForReinstall } from "../reinstall-reset"
import { createConfigSyncState } from "../state"
import { customAction } from "./harness"

// The recovery page's reset, done as a reinstall (4.6): this browser only,
// with a backup first, and a sync state that forgets the cloud and the
// account but keeps the switch.

vi.mock("@/utils/message", () => ({
  sendMessage: vi.fn<(...args: unknown[]) => Promise<unknown>>(),
}))

vi.mock("../browser-storage", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../browser-storage")>()),
  backUpConfig: vi.fn<(...args: unknown[]) => Promise<void>>(async () => {}),
}))

function userConfig() {
  const config = structuredClone(buildFreshDefaultConfig())
  config.selectionToolbar.customActions.push(customAction("mine", "Mine"))
  return config
}

beforeEach(async () => {
  vi.clearAllMocks()
  await storage.clear("local")
})

describe("the recovery reset", () => {
  it("has the background do it, between two syncs", async () => {
    vi.mocked(sendMessage).mockResolvedValue(undefined)
    await storage.setItem(`local:${CONFIG_STORAGE_KEY}`, userConfig())
    const defaults = buildFreshDefaultConfig()

    await resetConfigForReinstall(defaults)

    expect(sendMessage).toHaveBeenCalledWith("resetConfigForReinstall", { config: defaults })
    // Nothing written here.
    expect((await readStoredConfig())!.config.selectionToolbar.customActions).toHaveLength(1)
  })

  it("does it here when the background can't be reached: backup, sync state, then config", async () => {
    vi.mocked(sendMessage).mockRejectedValue(new Error("Could not establish connection"))
    await storage.setItem(`local:${CONFIG_STORAGE_KEY}`, userConfig())
    const synced = createConfigSyncState()
    synced.enabled = false
    synced.accountId = "alice"
    synced.datasetId = "dataset-1"
    synced.knownRev = 7
    synced.base["ai_action/mine"] = { data: {}, fieldTimes: {}, minFormat: 1, rev: 3 }
    synced.pending["ai_action/mine"] = { fields: { name: 1 } }
    await storage.setItem(CONFIG_SYNC_STATE_ITEM, synced)

    await resetConfigForReinstall(buildFreshDefaultConfig())

    expect(backUpConfig).toHaveBeenCalledOnce()
    expect(vi.mocked(backUpConfig).mock.calls[0]![0].selectionToolbar.customActions).toHaveLength(1)
    const state = await readStoredConfigSyncState()
    expect(state).toMatchObject({
      enabled: false,
      accountId: null,
      datasetId: null,
      knownRev: null,
      base: {},
      pending: {},
    })
    expect((await readStoredConfig())!.config.selectionToolbar.customActions).toEqual([])
  })

  it("leaves no sync state behind in a browser that never had one", async () => {
    vi.mocked(sendMessage).mockRejectedValue(new Error("Could not establish connection"))
    await storage.setItem(`local:${CONFIG_STORAGE_KEY}`, userConfig())

    await resetConfigForReinstall(buildFreshDefaultConfig())

    expect(await storage.getItem(CONFIG_SYNC_STATE_ITEM)).toBeNull()
    expect((await readStoredConfig())!.config.selectionToolbar.customActions).toEqual([])
  })
})
