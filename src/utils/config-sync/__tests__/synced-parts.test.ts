import type { Config } from "@/types/config/config"
import type { ConfigMeta } from "@/types/config/meta"
import { createStore } from "jotai"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { fakeBrowser } from "wxt/testing/fake-browser"
import { storage } from "#imports"
import { configSchema } from "@/types/config/config"
import { writeConfigAtom } from "@/utils/atoms/config"
import { readStoredConfig, setLocalConfig } from "@/utils/config/storage"
import { CONFIG_SCHEMA_VERSION, DEFAULT_CONFIG } from "@/utils/constants/config"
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
import { changesCloudSyncedParts, keepCloudSyncedParts, mergesWithDrive } from "../synced-parts"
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

  it("is a change of a setting, a custom prompt, a site rule or a Built-in AI model's settings", () => {
    for (const change of [
      (config: Config) => {
        config.tts.rate = 10
      },
      (config: Config) => {
        config.theme = "dark"
      },
      (config: Config) => {
        config.siteControl.blacklistPatterns = ["example.com"]
      },
      (config: Config) => {
        config.tts.languageVoices.ja = "ja-JP-NanamiNeural"
      },
      (config: Config) => {
        config.selectionToolbar.order = [...config.selectionToolbar.order].reverse()
      },
      (config: Config) => {
        config.pageTranslation.customPromptsConfig.patterns = [
          { id: "p1", name: "Mine", systemPrompt: "", prompt: "{{input}}" },
        ]
      },
      (config: Config) => {
        config.siteRules.userRules = [{ id: "r1", matches: "example.com" }]
      },
      (config: Config) => {
        config.builtInAi.models = { "some-model": { reasoning: { chat: "high" } } }
      },
    ]) {
      const after = structuredClone(before)
      change(after)
      expect(changesCloudSyncedParts(before, after)).toBe(true)
    }
  })

  it("is not one of what it leaves on the device", () => {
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
        config.betaExperience.cloudSync = !config.betaExperience.cloudSync
      },
      (config: Config) => {
        config.betaExperience.sidePanel = !config.betaExperience.sidePanel
      },
      (config: Config) => {
        config.floatingButton.position = 0.25
        config.floatingButton.side = "left"
      },
      (config: Config) => {
        config.sideContent.width = 640
      },
      (config: Config) => {
        config.videoSubtitles.position = { percent: 31, anchor: "top" }
      },
    ]) {
      const after = structuredClone(before)
      change(after)
      expect(changesCloudSyncedParts(before, after)).toBe(false)
    }
  })
})

describe("a Google Drive config with what cloud sync keeps from here", () => {
  // The actions come from here, and so does the toolbar's order, a setting
  // cloud sync keeps: it names this device's actions, as a parse would make
  // it, so that Drive sees no change in it.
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

  it("has this device's settings, prompts, site rules and model settings, and Drive's of what stays on a device", () => {
    const local = changed((config) => {
      config.tts.rate = 10
      config.theme = "dark"
      config.siteControl.blacklistPatterns = ["here.example"]
      config.pageTranslation.customPromptsConfig = {
        promptId: "here",
        patterns: [{ id: "here", name: "Here", systemPrompt: "", prompt: "{{input}}" }],
      }
      config.siteRules.userRules = [{ id: "r-here", matches: "here.example" }]
      config.builtInAi.models = { "model-here": { reasoning: { chat: "high" } } }
      config.sideContent.width = 400
      config.floatingButton.position = 0.25
    })
    const incoming = changed((config) => {
      config.tts.rate = -20
      config.siteControl.blacklistPatterns = ["drive.example"]
      config.pageTranslation.customPromptsConfig = {
        promptId: "drive",
        patterns: [{ id: "drive", name: "Drive's", systemPrompt: "", prompt: "{{input}}" }],
      }
      config.siteRules.userRules = [{ id: "r-drive", matches: "drive.example" }]
      config.builtInAi.models = { "model-drive": { reasoning: { chat: "low" } } }
      config.sideContent.width = 700
      config.floatingButton.position = 0.75
      config.videoSubtitles.position = { percent: 31, anchor: "top" }
    })

    const merged = keepCloudSyncedParts(incoming, local)

    expect(merged.tts.rate).toBe(10)
    expect(merged.theme).toBe("dark")
    expect(merged.siteControl.blacklistPatterns).toEqual(["here.example"])
    expect(merged.pageTranslation.customPromptsConfig).toEqual(
      local.pageTranslation.customPromptsConfig,
    )
    expect(merged.siteRules.userRules).toEqual(local.siteRules.userRules)
    expect(merged.builtInAi.models).toEqual(local.builtInAi.models)
    expect(merged.sideContent.width).toBe(700)
    expect(merged.floatingButton.position).toBe(0.75)
    expect(merged.videoSubtitles.position).toEqual({ percent: 31, anchor: "top" })
    expect(merged).toEqual(configSchema.parse(structuredClone(merged)))
    // To cloud sync, it is the config this device had.
    expect(changesCloudSyncedParts(local, merged)).toBe(false)
  })

  it("merges with Drive's copy with no question while only what cloud sync keeps changed here", () => {
    const synced = defaultConfig()
    const incoming = changed((config) => {
      config.sideContent.width = 700
    })
    const settingChanged = changed((config) => {
      config.tts.rate = 10
      config.siteRules.userRules = [{ id: "r1", matches: "example.com" }]
    })
    const widthChangedToo = changed((config) => {
      config.tts.rate = 10
      config.sideContent.width = 400
    })

    expect(mergesWithDrive(settingChanged, incoming, synced)).toBe(true)
    expect(mergesWithDrive(widthChangedToo, incoming, synced)).toBe(false)
  })
})

describe("the stored config", () => {
  beforeEach(async () => {
    fakeBrowser.reset()
    await storage.setItem("local:config", defaultConfig())
    await storage.setMeta("local:config", {
      schemaVersion: CONFIG_SCHEMA_VERSION,
      lastModifiedAt: 1,
      syncedPartsModifiedAt: 1,
    })
  })

  // Cloud sync dates a change it did not note by the meta: read apart, a
  // write could land between the two reads.
  it("is read with the meta that dates it, in one storage read", async () => {
    const reads = vi.spyOn(fakeBrowser.storage.local, "get")

    expect(await readStoredConfig()).not.toBeNull()

    expect(reads).toHaveBeenCalledTimes(1)
    expect(reads).toHaveBeenCalledWith(["config", "config$"])
    reads.mockRestore()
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
    await createStore().set(writeConfigAtom, {
      betaExperience: { ...DEFAULT_CONFIG.betaExperience, cloudSync: true },
    })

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
    config.betaExperience.cloudSync = true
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
    let cloud: FakeCloud
    let pro: Device
    let engine: ConfigSyncEngine

    beforeEach(async () => {
      clock = new FakeClock()
      cloud = new FakeCloud(clock)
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

    async function driveBrings(
      change: (config: Config) => void,
      meta: Partial<ConfigMeta>,
      by = engine,
    ) {
      const config = (await readStoredConfig())!.config
      change(config)
      // A copy's meta, as Google Drive storage reads it.
      await writeConfigFromDrive(config, { ...meta, syncedPartsFromDrive: true })
      // As the service does with what Drive brought, Beta on.
      await by.reconcile()
    }

    function rename(name: string) {
      return (config: Config) => {
        findAction(config, "x")!.name = name
      }
    }

    it("keeps a later change another browser made, which goes up once sync runs again", async () => {
      clock.advance(DAY)
      await driveBrings(rename("Renamed in another browser"), { lastModifiedAt: clock.now() })
      expect(await storedName()).toBe("Renamed in another browser")

      await engine.sync(accountOf("alice"))
      await pro.sync()
      expect(findAction(pro.config, "x")!.name).toBe("Renamed in another browser")
    })

    describe("from before a later change from the cloud", () => {
      let before: number

      beforeEach(async () => {
        clock.advance(DAY)
        before = clock.now()
        clock.advance(DAY)
        await pro.edit(rename("Renamed on the Pro browser"))
        await pro.sync()
        await engine.sync(accountOf("alice"))
        clock.advance(DAY)
      })

      const itsName = "Renamed on the Pro browser"

      /** The name here, then here and on the Pro browser once sync runs again. */
      async function namesBeforeAndAfterSync() {
        const here = await storedName()
        await engine.sync(accountOf("alice"))
        await pro.sync()
        return [here, await storedName(), findAction(pro.config, "x")!.name]
      }

      it("gives way to it", async () => {
        await driveBrings(rename("Explain"), { lastModifiedAt: before })

        expect(await namesBeforeAndAfterSync()).toEqual([itsName, itsName, itsName])
      })

      // Saved later by a browser that changed only its other settings since.
      it("gives way to it from a copy saved later, dated to its own last change of these parts", async () => {
        await driveBrings(rename("Explain"), {
          lastModifiedAt: clock.now(),
          syncedPartsModifiedAt: before,
        })

        expect(await namesBeforeAndAfterSync()).toEqual([itsName, itsName, itsName])
      })
    })

    // Were the config and its meta two storage writes, a sync reading between
    // them would date the change to before it was made, take it for an older
    // value, and land the cloud's over it.
    it("keeps a page's change a sync reads as it is written, and sends it up", async () => {
      clock.advance(DAY)
      const local = fakeBrowser.storage.local
      const write = local.set.bind(local)
      let readBetween = false
      const writes = vi.spyOn(local, "set").mockImplementation(async (items) => {
        await write(items)
        if (!readBetween && "config" in items && !("config$" in items)) {
          readBetween = true
          await engine.reconcile()
        }
      })
      try {
        await createStore().set(writeConfigAtom, (config: Config) => ({
          selectionToolbar: {
            ...config.selectionToolbar,
            customActions: config.selectionToolbar.customActions.map((action) =>
              action.id === "x" ? { ...action, name: "Renamed here" } : action,
            ),
          },
        }))
      } finally {
        writes.mockRestore()
      }

      expect(await storedName()).toBe("Renamed here")
      await engine.sync(accountOf("alice"))
      await pro.sync()
      expect(findAction(pro.config, "x")!.name).toBe("Renamed here")
    })

    // The copy is dated on its browser's clock: how far this one is behind
    // the cloud's says nothing of it.
    it("gives way to a later change from the cloud on a clock behind the cloud's", async () => {
      const behind = new ConfigSyncEngine({
        storage: createBrowserConfigSyncStorage(),
        transport: cloud.server("alice").transport(),
        now: () => clock.now() - 3 * 60 * 1000,
        clientVersion: "1.70.0",
      })
      clock.advance(DAY)
      const renamedInDrive = clock.now()
      clock.advance(60 * 1000)
      await pro.edit(rename("Renamed on the Pro browser"))
      await pro.sync()
      clock.advance(30 * 1000)
      await behind.sync(accountOf("alice"))

      await driveBrings(
        rename("Renamed in another browser"),
        { lastModifiedAt: renamedInDrive },
        behind,
      )
      expect(await storedName()).toBe("Renamed on the Pro browser")
      await behind.sync(accountOf("alice"))
      await pro.sync()
      expect([await storedName(), findAction(pro.config, "x")!.name]).toEqual([
        "Renamed on the Pro browser",
        "Renamed on the Pro browser",
      ])
    })

    it("takes out a record until sync runs again, which brings it back", async () => {
      clock.advance(DAY)
      await driveBrings(
        (config) => {
          config.selectionToolbar.customActions = []
        },
        { lastModifiedAt: clock.now() },
      )
      expect(findAction((await readStoredConfig())!.config, "x")).toBeUndefined()

      await engine.sync(accountOf("alice"))
      expect(await storedName()).toBe("Explain")
    })

    it("keeps a record it took out through a sync the cloud refuses, until one goes through", async () => {
      clock.advance(DAY)
      await driveBrings(
        (config) => {
          config.selectionToolbar.customActions = []
        },
        { lastModifiedAt: clock.now() },
      )

      cloud.server("alice").failures.push("subscription")
      expect((await engine.sync(accountOf("alice"))).status).toBe("failed")
      expect(findAction((await readStoredConfig())!.config, "x")).toBeUndefined()

      await engine.sync(accountOf("alice"))
      expect(await storedName()).toBe("Explain")
    })
  })

  it("keeps the time of the user's last change of those parts when it brings other settings only", async () => {
    await writeConfigFromDrive(
      changed((config) => {
        config.sideContent.width = 640
      }),
      { lastModifiedAt: 5, syncedPartsModifiedAt: 3 },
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
