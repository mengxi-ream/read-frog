import type { Config } from "@/types/config/config"
import type { ConfigMeta } from "@/types/config/meta"
import { createStore } from "jotai"
import { beforeEach, describe, expect, it } from "vitest"
import { fakeBrowser } from "wxt/testing/fake-browser"
import { storage } from "#imports"
import { configSchema } from "@/types/config/config"
import { writeConfigAtom } from "@/utils/atoms/config"
import { readStoredConfig, setLocalConfig } from "@/utils/config/storage"
import { CONFIG_SCHEMA_VERSION } from "@/utils/constants/config"
import {
  CONFIG_SYNC_STATE_ITEM,
  createBrowserConfigSyncStorage,
  writeConfigFromDrive,
} from "../browser-storage"
import { sameRecords } from "../changes"
import { isConfigSyncActive, isConfigSyncActiveIn } from "../drive"
import { ConfigSyncEngine } from "../engine"
import { clearExpectedConfigWrites, takeExpectedConfigWrite } from "../own-writes"
import { createConfigSyncState } from "../state"
import { changesCloudSyncedParts, keepCloudSyncedParts } from "../synced-parts"
import {
  accountOf,
  compatibleProvider,
  customAction,
  defaultConfig,
  Device,
  FakeClock,
  FakeCloud,
  findAction,
  findProvider,
} from "./harness"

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

  it("is not a new order of the actions or the providers", () => {
    const reordered = structuredClone(before)
    reordered.providersConfig.reverse()
    reordered.selectionToolbar.customActions.push(customAction("y"))
    const withY = structuredClone(reordered)
    reordered.selectionToolbar.customActions.reverse()

    expect(changesCloudSyncedParts(before, reordered)).toBe(true)
    expect(changesCloudSyncedParts(withY, reordered)).toBe(false)
    const providersOnly = structuredClone(before)
    providersOnly.providersConfig.reverse()
    expect(changesCloudSyncedParts(before, providersOnly)).toBe(false)
  })

  // Sync's own reading of the records decides it: the two must agree.
  it("is what sync reads as a change of its records", () => {
    const connected = changed((config) => {
      config.selectionToolbar.customActions.push(
        customAction("saver", "Save", {
          notebaseConnection: {
            notebaseId: "n1",
            notebaseNameSnapshot: "Words",
            connectedAccount: { id: "a", name: "A", email: "a@example.com", image: null },
            mappings: [],
          },
        }),
      )
    })
    const otherAccount = structuredClone(connected)
    otherAccount.selectionToolbar.customActions[0]!.notebaseConnection!.connectedAccount = {
      id: "b",
      name: "B",
      email: "b@example.com",
      image: null,
    }
    const renamed = structuredClone(connected)
    renamed.selectionToolbar.customActions[0]!.name = "Renamed"
    const reordered = structuredClone(connected)
    reordered.providersConfig.reverse()

    for (const after of [otherAccount, renamed, reordered]) {
      expect(changesCloudSyncedParts(connected, after)).toBe(!sameRecords(connected, after))
    }
    expect(changesCloudSyncedParts(connected, otherAccount)).toBe(false)
  })

  // Sync sends it only once it sees the user make it (`notedOnly`): a change
  // nothing noted is never dated for it. A provider the user added is theirs.
  it("is not one of a default provider's description, which sync sends only once seen made", () => {
    const describedDefault = structuredClone(before)
    findProvider(describedDefault, "openai-default")!.description = "Mine"
    const describedOwn = structuredClone(before)
    findProvider(describedOwn, "gateway")!.description = "Mine"

    expect(changesCloudSyncedParts(before, describedDefault)).toBe(false)
    expect(changesCloudSyncedParts(before, describedOwn)).toBe(true)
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

describe("a Google Drive config with what cloud sync keeps from here", () => {
  // Only the actions come from here: the toolbar's order goes with them, as a
  // parse would make it, so that Drive sees no change in it.
  it("has the toolbar's order in step with the actions it holds", () => {
    const local = changed((config) => {
      config.selectionToolbar.customActions.push(customAction("added-here"))
    })
    const incoming = changed((config) => {
      config.selectionToolbar.customActions.push(customAction("deleted-here"))
    })

    const merged = keepCloudSyncedParts(incoming, local)

    expect(merged.selectionToolbar.order).toContain("added-here")
    expect(merged.selectionToolbar.order).not.toContain("deleted-here")
    expect(merged).toEqual(configSchema.parse(structuredClone(merged)))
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

describe("a write the background makes for the user", () => {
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

  function withAction(config: Config) {
    config.selectionToolbar.customActions.push(customAction("x"))
  }

  // A Notebase connection made for a note's save, say, while Beta is off:
  // counted once Beta is on, it must not pass for an older change.
  it("moves when what cloud sync keeps last changed, with a change of it", async () => {
    await setLocalConfig(changed(withAction))

    const after = await meta()
    expect(after.syncedPartsModifiedAt).toBe(after.lastModifiedAt)
    expect(after.syncedPartsModifiedAt).toBeGreaterThan(1)
  })

  it("keeps it through a change of another setting, or a write that is no change of the user's", async () => {
    await setLocalConfig(
      changed((config) => {
        config.sideContent.width = 500
      }),
    )
    expect((await meta()).syncedPartsModifiedAt).toBe(1)

    await setLocalConfig(changed(withAction), { ownWrite: true })
    expect((await meta()).lastModifiedAt).toBeGreaterThan(1)
    expect((await meta()).syncedPartsModifiedAt).toBe(1)
  })
})

describe("whether Google Drive sync leaves those parts alone", () => {
  const active = {
    ...createConfigSyncState(),
    accountId: "alice",
    session: { digest: "d", userId: "alice", account: null },
  }

  it("does while cloud sync is on: Beta, the switch, signed in, not stopped, answered", () => {
    expect(isConfigSyncActiveIn(active, true)).toBe(true)
  })

  // There Drive brings everything as before: a free plan that turned Beta on
  // is stopped for good, and must not lose what Drive carries; nor must a
  // browser whose first sync got no answer, none of whose records the cloud
  // has yet.
  it("does not while it is off, stopped or signed out, with Beta off, or not answered yet", () => {
    expect(isConfigSyncActiveIn(active, false)).toBe(false)
    expect(isConfigSyncActiveIn({ ...active, enabled: false }, true)).toBe(false)
    expect(isConfigSyncActiveIn({ ...active, session: null }, true)).toBe(false)
    expect(isConfigSyncActiveIn({ ...active, accountId: null }, true)).toBe(false)
    expect(isConfigSyncActiveIn({ ...active, stop: { reason: "subscription", at: 1 } }, true)).toBe(
      false,
    )
    expect(isConfigSyncActiveIn(createConfigSyncState(), true)).toBe(false)
  })
})

describe("Google Drive sync on a browser whose plan does not sync", () => {
  beforeEach(() => {
    fakeBrowser.reset()
  })

  // Beta on and signed in, on a plan that does not sync: the server stopped
  // the browser's sync. Drive goes on carrying everything.
  it("carries the actions and providers as before", async () => {
    const config = defaultConfig()
    config.betaExperience.enabled = true
    await storage.setItem("local:config", config)
    await storage.setItem(CONFIG_SYNC_STATE_ITEM, {
      ...createConfigSyncState(),
      accountId: "alice",
      session: { digest: "d", userId: "alice", account: null },
      stop: { reason: "subscription", at: 1 },
    })

    expect(await isConfigSyncActive()).toBe(false)
  })
})

describe("what Google Drive sync brings", () => {
  beforeEach(async () => {
    fakeBrowser.reset()
    clearExpectedConfigWrites()
    await storage.setItem("local:config", defaultConfig())
    // As startup leaves it.
    await storage.setMeta("local:config", {
      schemaVersion: CONFIG_SCHEMA_VERSION,
      lastModifiedAt: 1,
      syncedPartsModifiedAt: 1,
    })
  })

  // Beta on, and this browser's cloud sync not running (its plan ended, say):
  // Drive brings the actions too, as other browsers changed them.
  describe("of the parts cloud sync keeps in step", () => {
    const DAY = 24 * 60 * 60 * 1000
    let clock: FakeClock
    let pro: Device
    let engine: ConfigSyncEngine

    beforeEach(async () => {
      clock = new FakeClock()
      const cloud = new FakeCloud(clock)
      pro = new Device("Pro", cloud)
      await pro.edit((config) => {
        config.selectionToolbar.customActions.push(customAction("x", "Explain"))
      })
      await pro.sync()
      engine = new ConfigSyncEngine({
        storage: createBrowserConfigSyncStorage(),
        transport: cloud.server("alice").transport(),
        now: clock.now,
        clientVersion: "1.70.0",
      })
      // This browser had it from the cloud before its sync stopped.
      await engine.sync(accountOf("alice"))
    })

    async function storedName() {
      return findAction((await readStoredConfig())!.config, "x")!.name
    }

    async function driveBrings(name: string, driveCopyChangedAt: number) {
      const config = (await readStoredConfig())!.config
      findAction(config, "x")!.name = name
      await writeConfigFromDrive(config, { lastModifiedAt: driveCopyChangedAt })
      // As the service does with what Drive brought, Beta on.
      await engine.reconcile()
    }

    it("keeps a later change another browser made, which goes up once sync runs again", async () => {
      clock.advance(DAY)
      await driveBrings("Renamed in another browser", clock.now())
      expect(await storedName()).toBe("Renamed in another browser")

      await engine.sync(accountOf("alice"))
      await pro.sync()
      expect(findAction(pro.config, "x")!.name).toBe("Renamed in another browser")
    })

    it("gives way to a later change from the cloud, in an older copy", async () => {
      clock.advance(DAY)
      const driveCopyChangedAt = clock.now()
      clock.advance(DAY)
      await pro.edit((config) => {
        findAction(config, "x")!.name = "Renamed on the Pro browser"
      })
      await pro.sync()
      await engine.sync(accountOf("alice"))

      await driveBrings("Explain", driveCopyChangedAt)

      expect(await storedName()).toBe("Renamed on the Pro browser")
    })
  })

  it("keeps the time of the user's last change of those parts when it brings other settings only", async () => {
    await writeConfigFromDrive(
      changed((config) => {
        config.uiLanguage = "ja"
      }),
      { lastModifiedAt: 5 },
    )

    const meta = await storage.getMeta<ConfigMeta>("local:config")
    expect(meta.lastModifiedAt).toBe(5)
    expect(meta.syncedPartsModifiedAt).toBe(1)
  })

  it("is written as no change the user made", async () => {
    const brought = changed((config) => {
      config.selectionToolbar.customActions.push(customAction("from-drive"))
    })

    await writeConfigFromDrive(brought, { lastModifiedAt: 5 })

    const stored = await storage.getItem<Config>("local:config")
    expect(stored!.selectionToolbar.customActions.map((action) => action.id)).toEqual([
      "from-drive",
    ])
    expect(takeExpectedConfigWrite(stored)).toBe("drive")
  })

  // Storage fires no change for it, so an announcement would stay, and skip
  // the user's next write of that value.
  it("announces no write that changes nothing", async () => {
    await writeConfigFromDrive(defaultConfig(), { lastModifiedAt: 5 })

    expect(takeExpectedConfigWrite(await storage.getItem<Config>("local:config"))).toBeNull()
  })
})
