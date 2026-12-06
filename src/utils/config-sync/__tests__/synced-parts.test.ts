import type { Config } from "@/types/config/config"
import type { ConfigMeta } from "@/types/config/meta"
import { createStore } from "jotai"
import { beforeEach, describe, expect, it } from "vitest"
import { fakeBrowser } from "wxt/testing/fake-browser"
import { storage } from "#imports"
import { writeConfigAtom } from "@/utils/atoms/config"
import { CONFIG_SCHEMA_VERSION } from "@/utils/constants/config"
import { ownsSyncedPartsIn } from "../drive"
import { createConfigSyncState } from "../state"
import { changesCloudSyncedParts } from "../synced-parts"
import { compatibleProvider, customAction, defaultConfig, findProvider } from "./harness"

// What cloud sync keeps in step, as the rest of the extension sees it: which
// writes change it, and when Google Drive sync must leave it alone.

function changed(change: (config: Config) => void): Config {
  const config = defaultConfig()
  change(config)
  return config
}

describe("a change of what cloud sync keeps in step", () => {
  const before = changed((config) => {
    config.selectionToolbar.customActions.push(customAction("x"))
    config.providersConfig.push(compatibleProvider("gateway", "Gateway", "sk-gateway"))
  })

  it("is a change of an action, a built-in action or a provider", () => {
    for (const change of [
      (config: Config) => {
        config.selectionToolbar.customActions[0]!.name = "Renamed"
      },
      (config: Config) => {
        config.selectionToolbar.builtInActions.dictionary.enabled = false
      },
      (config: Config) => {
        findProvider(config, "gateway")!.name = "Renamed"
      },
    ]) {
      const after = structuredClone(before)
      change(after)
      expect(changesCloudSyncedParts(before, after)).toBe(true)
    }
  })

  it("is not one of what it leaves on the device, or of any other setting", () => {
    for (const change of [
      (config: Config) => {
        findProvider(config, "gateway")!.apiKey = "sk-another"
      },
      (config: Config) => {
        findProvider(config, "gateway")!.headers = { "X-Org": "me" }
      },
      (config: Config) => {
        config.selectionToolbar.customActions[0]!.sampleData = undefined
      },
      (config: Config) => {
        config.betaExperience.enabled = !config.betaExperience.enabled
      },
    ]) {
      const after = structuredClone(before)
      change(after)
      expect(changesCloudSyncedParts(before, after)).toBe(false)
    }
  })
})

describe("a page's write of the config", () => {
  beforeEach(async () => {
    fakeBrowser.reset()
    await storage.setItem("local:config", defaultConfig())
    await storage.setMeta("local:config", {
      schemaVersion: CONFIG_SCHEMA_VERSION,
      lastModifiedAt: 1,
      syncedPartsModifiedAt: 1,
    })
  })

  async function meta() {
    return await storage.getMeta<ConfigMeta>("local:config")
  }

  // Cloud sync dates a change it did not note to it: turning Beta on must not
  // make an old change pass for a new one.
  it("keeps when what cloud sync keeps last changed, through a change of another setting", async () => {
    await createStore().set(writeConfigAtom, { betaExperience: { enabled: true } })

    expect((await meta()).lastModifiedAt).toBeGreaterThan(1)
    expect((await meta()).syncedPartsModifiedAt).toBe(1)
  })

  it("moves it with a change of what cloud sync keeps", async () => {
    await createStore().set(writeConfigAtom, (config: Config) => ({
      selectionToolbar: {
        ...config.selectionToolbar,
        customActions: [...config.selectionToolbar.customActions, customAction("x")],
      },
    }))

    const after = await meta()
    expect(after.syncedPartsModifiedAt).toBe(after.lastModifiedAt)
    expect(after.syncedPartsModifiedAt).toBeGreaterThan(1)
  })
})

describe("whether Google Drive sync leaves those parts alone", () => {
  const bound = { ...createConfigSyncState(), accountId: "alice" }

  // The change tracker notes every change while Beta is on: a Drive copy
  // written while sync waits would go up as the user's once it syncs again.
  it("does while Beta is on and the browser is bound to an account, syncing or not", () => {
    expect(ownsSyncedPartsIn(bound, true)).toBe(true)
    expect(ownsSyncedPartsIn({ ...bound, session: null }, true)).toBe(true)
    expect(ownsSyncedPartsIn({ ...bound, enabled: false }, true)).toBe(true)
    expect(ownsSyncedPartsIn({ ...bound, stop: { reason: "subscription", at: 1 } }, true)).toBe(
      true,
    )
  })

  it("does not with Beta off, or before the browser first synced", () => {
    expect(ownsSyncedPartsIn(bound, false)).toBe(false)
    expect(ownsSyncedPartsIn(createConfigSyncState(), true)).toBe(false)
  })
})
