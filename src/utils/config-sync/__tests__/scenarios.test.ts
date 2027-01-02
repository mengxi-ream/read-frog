import type { SyncFormatContext } from "../changes"
import type { RecordKind, SyncFields } from "../format"
import type { ReadConversion } from "../read-conversions"
import type { Config } from "@/types/config/config"
import { DEFAULT_BUILT_IN_AI_PROVIDER_ID, DEFAULT_PROVIDER_CONFIG } from "@read-frog/providers"
import { beforeEach, describe, expect, it } from "vitest"
import { configSchema } from "@/types/config/config"
import { migrate as migrateV147ToV148 } from "@/utils/config/migration-scripts/v147-to-v148"
import { migrate as migrateV148ToV149 } from "@/utils/config/migration-scripts/v148-to-v149"
import { migrate as migrateV152ToV153 } from "@/utils/config/migration-scripts/v152-to-v153"
import { migrate as migrateV157ToV158 } from "@/utils/config/migration-scripts/v157-to-v158"
import { migrate as migrateV159ToV160 } from "@/utils/config/migration-scripts/v159-to-v160"
import { migrate as migrateV164ToV165 } from "@/utils/config/migration-scripts/v164-to-v165"
import { migrate as migrateV165ToV166 } from "@/utils/config/migration-scripts/v165-to-v166"
import { buildFreshDefaultConfig } from "@/utils/constants/config"
import { BUILT_IN_DICTIONARY_ACTION_ID } from "@/utils/constants/custom-action"
import { DEFAULT_FORMAT_CONTEXT, isLockedRecord } from "../changes"
import { CONFIG_SYNC_FORMAT } from "../constants"
import { ConfigChangedDuringSyncError } from "../errors"
import { READ_CONVERSIONS } from "../read-conversions"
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
  Killed,
  settle,
  START,
  syncedView,
} from "./harness"

// Scenarios on devices that share one in-memory cloud. Every device runs the
// real engine on its own storage.

let clock: FakeClock
let cloud: FakeCloud

beforeEach(() => {
  clock = new FakeClock()
  cloud = new FakeCloud(clock)
})

function pushedKeys(device: Device, since = 0): string[] {
  return device
    .server()
    .requests.slice(since)
    .flatMap((request) =>
      request.op === "push"
        ? (request.input as { changes: Array<{ kind: string; id: string }> }).changes.map(
            (change) => `${change.kind}/${change.id}`,
          )
        : [],
    )
}

/** The model of the default OpenAI provider, to read or set. */
function openAiModel(config: Config): { model: string } {
  return (findProvider(config, "openai-default") as unknown as { model: { model: string } }).model
}

function actionIdsOf(device: Device): string[] {
  return device
    .actions()
    .map((action) => action.id)
    .sort()
}

async function withAction(device: Device, id: string, name = `Action ${id}`) {
  await device.edit((config) => {
    config.selectionToolbar.customActions.push(customAction(id, name))
  })
}

describe("two devices of one account", () => {
  it("keeps both changes when each changes another field of one record", async () => {
    const a = new Device("A", cloud)
    const b = new Device("B", cloud)
    await withAction(a, "x", "Explain")
    await settle(a, b)

    await a.edit((config) => {
      findAction(config, "x")!.name = "Explain more"
    })
    await b.edit((config) => {
      findAction(config, "x")!.prompt = "Prompt from B"
    })
    await settle(a, b)

    for (const device of [a, b]) {
      expect(findAction(device.config, "x")).toMatchObject({
        name: "Explain more",
        prompt: "Prompt from B",
      })
    }
    expect(syncedView(a.config)).toEqual(syncedView(b.config))
  })

  it("takes the later change when both change the same field", async () => {
    const a = new Device("A", cloud)
    const b = new Device("B", cloud)
    await withAction(a, "x", "Explain")
    await settle(a, b)

    await b.edit((config) => {
      findAction(config, "x")!.name = "Earlier, from B"
    })
    await a.edit((config) => {
      findAction(config, "x")!.name = "Later, from A"
    })
    // B pushes its older change last: the later one still wins.
    await a.sync()
    await b.sync()
    await settle(a, b)

    expect(findAction(a.config, "x")!.name).toBe("Later, from A")
    expect(findAction(b.config, "x")!.name).toBe("Later, from A")
  })

  it("keeps a record one device deleted and the other changed, when the delete goes first", async () => {
    const a = new Device("A", cloud)
    const b = new Device("B", cloud)
    await withAction(a, "x", "Explain")
    await settle(a, b)

    await a.edit((config) => {
      config.selectionToolbar.customActions = []
    })
    await b.edit((config) => {
      findAction(config, "x")!.name = "Changed on B"
    })
    await a.sync()
    await b.sync()
    await settle(a, b)

    expect(findAction(a.config, "x")!.name).toBe("Changed on B")
    expect(findAction(b.config, "x")!.name).toBe("Changed on B")
    expect(a.server().record("ai_action", "x")!.deletedAt).toBeUndefined()
  })

  it("keeps a record one device deleted and the other changed, when the change goes first", async () => {
    const a = new Device("A", cloud)
    const b = new Device("B", cloud)
    await withAction(a, "x", "Explain")
    await settle(a, b)

    await a.edit((config) => {
      config.selectionToolbar.customActions = []
    })
    await b.edit((config) => {
      findAction(config, "x")!.name = "Changed on B"
    })
    await b.sync()
    await a.sync()
    await settle(a, b)

    expect(findAction(a.config, "x")!.name).toBe("Changed on B")
    expect(findAction(b.config, "x")!.name).toBe("Changed on B")
  })

  async function changedOnB() {
    const a = new Device("A", cloud)
    const b = new Device("B", cloud)
    await withAction(a, "x", "Explain")
    await settle(a, b)
    await b.edit((config) => {
      findAction(config, "x")!.name = "Changed on B"
    })
    await b.sync()
    return { a, b }
  }

  function deleteX(config: Config) {
    config.selectionToolbar.customActions = config.selectionToolbar.customActions.filter(
      (action) => action.id !== "x",
    )
  }

  async function expectKeptEverywhere(a: Device, b: Device, since: number) {
    expect(pushedChanges(a, "ai_action", "x", since)).toEqual([])
    expect(findAction(a.config, "x")!.name).toBe("Changed on B")
    await settle(a, b)
    expect(a.server().record("ai_action", "x")!.deletedAt).toBeUndefined()
    expect(findAction(a.config, "x")!.name).toBe("Changed on B")
    expect(findAction(b.config, "x")!.name).toBe("Changed on B")
  }

  it("keeps a record changed elsewhere that the user deleted while the pull bringing the change was on its way", async () => {
    const { a, b } = await changedOnB()

    a.duringNextPull = () => a.edit(deleteX)
    const since = a.server().requests.length
    expect((await a.sync()).status).toBe("synced")
    await expectKeptEverywhere(a, b, since)
  })

  it("keeps a record changed elsewhere that the user deleted while its change was landing", async () => {
    const { a, b } = await changedOnB()

    let noted: Promise<void> | undefined
    a.duringNextLanding = () => {
      noted = a.edit(deleteX)
    }
    const since = a.server().requests.length
    expect((await a.sync()).status).toBe("synced")
    await noted
    expect(noted).toBeDefined()
    await expectKeptEverywhere(a, b, since)
  })

  it("keeps both actions when each device makes one with the same name", async () => {
    const a = new Device("A", cloud)
    const b = new Device("B", cloud)
    await withAction(a, "from-a", "Explain")
    await withAction(b, "from-b", "Explain")
    await settle(a, b)

    for (const device of [a, b]) {
      expect(
        device
          .actions()
          .map((action) => action.id)
          .sort(),
      ).toEqual(["from-a", "from-b"])
      expect(device.actionNames()).toEqual(["Explain", "Explain"])
    }
  })
})

describe("deletes", () => {
  it("carries a delete to every device", async () => {
    const a = new Device("A", cloud)
    const b = new Device("B", cloud)
    const c = new Device("C", cloud)
    await withAction(a, "x")
    await withAction(a, "y")
    await settle(a, b, c)
    expect(c.actions()).toHaveLength(2)

    await b.edit((config) => {
      config.selectionToolbar.customActions = config.selectionToolbar.customActions.filter(
        (action) => action.id !== "x",
      )
    })
    await settle(b, c, a)

    for (const device of [a, b, c]) {
      expect(device.actions().map((action) => action.id)).toEqual(["y"])
    }
    expect(a.server().record("ai_action", "x")!.deletedAt).toBeDefined()
  })

  it("deletes a default provider nobody changed everywhere, and a device that changed it brings it back", async () => {
    const a = new Device("A", cloud)
    const b = new Device("B", cloud)
    const c = new Device("C", cloud)
    await settle(a, b, c)
    // Nothing anyone changed: no default record went to the cloud.
    expect(a.server().records.size).toBe(0)

    await a.edit((config) => {
      config.providersConfig = config.providersConfig.filter((p) => p.id !== "deepseek-default")
    })
    await a.sync()
    await b.sync()
    expect(findProvider(b.config, "deepseek-default")).toBeUndefined()

    // C changed it before it heard of the delete.
    await c.edit((config) => {
      const deepseek = findProvider(config, "deepseek-default")!
      deepseek.name = "My DeepSeek"
      deepseek.temperature = 0.3
      deepseek.reasoning = "high"
    })
    await settle(c, a, b)

    for (const device of [a, b, c]) {
      expect(findProvider(device.config, "deepseek-default")).toMatchObject({
        name: "My DeepSeek",
        temperature: 0.3,
        reasoning: "high",
      })
    }
  })

  // An old install that never had it, or one the user took it out of before
  // signing in: the cloud keeps only what was changed from the defaults,
  // which leaves out the provider's type.
  it("lands a default provider a device lacks with every field changed elsewhere", async () => {
    const a = new Device("A", cloud)
    const b = new Device("B", cloud)
    b.writeUnnoted((config) => {
      config.providersConfig = config.providersConfig.filter((p) => p.id !== "deepseek-default")
    })
    await a.edit((config) => {
      const deepseek = findProvider(config, "deepseek-default")!
      deepseek.temperature = 0.3
      deepseek.reasoning = "high"
    })

    await settle(a, b)

    const record = a.server().record("provider", "deepseek-default")!
    expect(record.data).toMatchObject({ temperature: 0.3, reasoning: "high" })
    for (const device of [a, b]) {
      expect(findProvider(device.config, "deepseek-default")).toMatchObject({
        temperature: 0.3,
        reasoning: "high",
      })
    }
  })

  // A fresh install starts with no API provider: the default ones stay with
  // the installs that have them.
  it("leaves an older install's default providers alone when a fresh install joins the account", async () => {
    const a = new Device("A", cloud)
    await a.edit((config) => {
      findProvider(config, "deepseek-default")!.temperature = 0.3
    })
    const b = new Device("B", cloud, { config: buildFreshDefaultConfig() })

    await settle(a, b)

    const leftOut = ["openai-default", "jalapenocloud-default", "ifapi-default"]
    for (const id of [...leftOut, "deepseek-default"]) {
      expect(findProvider(a.config, id)).toBeDefined()
    }
    expect(a.server().record("provider", "openai-default")).toBeUndefined()
    expect(a.config.selectionToolbar.noteSuggestion.providerId).toBe("openai-default")
    // B takes the one the user changed, as any install that lacks it.
    expect(findProvider(b.config, "deepseek-default")).toMatchObject({ temperature: 0.3 })
    for (const id of leftOut) expect(findProvider(b.config, id)).toBeUndefined()
    expect(b.config.selectionToolbar.noteSuggestion.providerId).toBe(
      "read-frog-ai:claude-haiku-5-5",
    )
  })

  it("brings in a default provider a fresh install lacks when what it lands runs on it", async () => {
    const a = new Device("A", cloud)
    await a.edit((config) => {
      findProvider(config, "openai-default")!.apiKey = "sk-a"
      config.pageTranslation.providerId = "openai-default"
      config.selectionToolbar.builtInActions.dictionary.providerId = "deepseek-default"
    })
    const b = new Device("B", cloud, { config: buildFreshDefaultConfig() })

    await settle(a, b)

    expect(b.config.pageTranslation.providerId).toBe("openai-default")
    expect(b.config.selectionToolbar.builtInActions.dictionary.providerId).toBe("deepseek-default")
    expect(findProvider(b.config, "openai-default")).toMatchObject(DEFAULT_PROVIDER_CONFIG.openai)
    expect(findProvider(b.config, "openai-default")!.apiKey).toBeUndefined()
    expect(findProvider(b.config, "deepseek-default")).toMatchObject(
      DEFAULT_PROVIDER_CONFIG.deepseek,
    )
    expect(findProvider(b.config, "jalapenocloud-default")).toBeUndefined()
    // At its defaults, as on A: nothing of it goes up, and A keeps its key.
    expect(a.server().record("provider", "openai-default")).toBeUndefined()
    expect(findProvider(a.config, "openai-default")!.apiKey).toBe("sk-a")
  })

  it("brings in the default providers the Translation Hub's list names", async () => {
    const a = new Device("A", cloud)
    await a.edit((config) => {
      findProvider(config, "openai-default")!.apiKey = "sk-a"
      config.translationHub.selectedProviderIds = [
        "google-translate-default",
        "openai-default",
        "jalapenocloud-default",
      ]
    })
    const b = new Device("B", cloud, { config: buildFreshDefaultConfig() })

    await settle(a, b)

    for (const id of ["openai-default", "jalapenocloud-default"]) {
      expect(findProvider(b.config, id)).toBeDefined()
    }
    expect(findProvider(b.config, "deepseek-default")).toBeUndefined()
    expect(b.config.translationHub.selectedProviderIds).toEqual(
      a.config.translationHub.selectedProviderIds,
    )
  })

  it("leaves out a default provider the account deleted, though a setting still names it", async () => {
    const a = new Device("A", cloud)
    await a.edit((config) => {
      config.pageTranslation.providerId = "openai-default"
    })
    await a.sync()
    await a.edit((config) => {
      config.providersConfig = config.providersConfig.filter((p) => p.id !== "openai-default")
    })
    const b = new Device("B", cloud, { config: buildFreshDefaultConfig() })

    await settle(a, b)

    expect(a.server().record("provider", "openai-default")?.deletedAt).toBeDefined()
    expect(b.config.pageTranslation.providerId).toBe("openai-default")
    expect(findProvider(b.config, "openai-default")).toBeUndefined()
  })
})

describe("devices that never synced", () => {
  async function signInInOrder(order: "a-first" | "b-first") {
    const localCloud = new FakeCloud(new FakeClock())
    const a = new Device("A", localCloud, { userId: "alice" })
    const b = new Device("B", localCloud, { userId: "alice" })
    // Changes made before sync existed: nothing noted them.
    a.writeUnnoted(
      (config) => {
        config.selectionToolbar.customActions.push(customAction("from-a", "Explain"))
        findProvider(config, "openai-default")!.name = "OpenAI on A"
        findProvider(config, "openai-default")!.apiKey = "sk-a"
      },
      { touch: true },
    )
    b.writeUnnoted(
      (config) => {
        config.selectionToolbar.customActions.push(customAction("from-b", "Translate"))
        findProvider(config, "openai-default")!.name = "OpenAI on B"
        config.providersConfig.push(compatibleProvider("gateway-b", "Gateway", "sk-gateway"))
      },
      { touch: true },
    )
    const first = order === "a-first" ? a : b
    const second = order === "a-first" ? b : a
    await first.sync()
    await second.sync()
    await settle(a, b)
    return { a, b }
  }

  // Its first sync failed before the cloud answered: the server refused the
  // plan, or the network failed. What it has is on no cloud.
  for (const failure of ["subscription", "failed"] as const) {
    it(`merges what it has into the next account it syncs with (first sync ${failure})`, async () => {
      const device = new Device("D", cloud, { userId: "alice" })
      await device.edit((config) => {
        config.selectionToolbar.customActions.push(customAction("mine", "Mine"))
        config.providersConfig.push(compatibleProvider("my-gateway", "Gateway", "sk-mine"))
      })
      device.server().failures.push(failure)
      expect((await device.sync()).status).toBe("failed")
      expect(device.state.accountId).toBeNull()

      const bobsOther = new Device("Bob's laptop", cloud, { userId: "bob" })
      await withAction(bobsOther, "bob-action", "Bob's")
      await bobsOther.sync()
      device.account = accountOf("bob")
      await settle(device, bobsOther)

      for (const each of [device, bobsOther]) {
        expect(actionIdsOf(each)).toEqual(["bob-action", "mine"])
        expect(findProvider(each.config, "my-gateway")).toBeDefined()
      }
      expect(findProvider(device.config, "my-gateway")!.apiKey).toBe("sk-mine")
      expect(device.state).toMatchObject({ accountId: "bob", notices: { accountSwitchedAt: null } })
      expect(cloud.server("alice").record("ai_action", "mine")).toBeUndefined()
    })
  }

  it("merges two old devices the same whichever signs in first", async () => {
    const aFirst = await signInInOrder("a-first")
    const bFirst = await signInInOrder("b-first")

    expect(syncedView(aFirst.a.config)).toEqual(syncedView(aFirst.b.config))
    expect(syncedView(bFirst.a.config)).toEqual(syncedView(bFirst.b.config))
    expect(syncedView(aFirst.a.config)).toEqual(syncedView(bFirst.a.config))

    const { a, b } = aFirst
    expect(
      a
        .actions()
        .map((action) => action.id)
        .sort(),
    ).toEqual(["from-a", "from-b"])
    // B changed the name after A did.
    expect(findProvider(a.config, "openai-default")!.name).toBe("OpenAI on B")
    // Keys stay where they were.
    expect(findProvider(a.config, "openai-default")!.apiKey).toBe("sk-a")
    expect(findProvider(b.config, "openai-default")!.apiKey).toBeUndefined()
    expect(findProvider(b.config, "gateway-b")!.apiKey).toBe("sk-gateway")
    expect(findProvider(a.config, "gateway-b")!.apiKey).toBeUndefined()
  })

  it("keeps what it had in the backups before the first merge takes the cloud's later values", async () => {
    const a = new Device("A", cloud)
    const b = new Device("B", cloud)
    b.writeUnnoted(
      (config) => {
        findProvider(config, "openai-default")!.name = "OpenAI on B"
      },
      { touch: true },
    )
    const before = structuredClone(b.config)
    await a.edit((config) => {
      findProvider(config, "openai-default")!.name = "OpenAI on A"
    })
    await a.sync()

    await b.sync()
    expect(findProvider(b.config, "openai-default")!.name).toBe("OpenAI on A")
    expect(b.backups).toEqual([before])

    // Only the first connection keeps one.
    await b.edit((config) => {
      findProvider(config, "openai-default")!.name = "OpenAI, later on B"
    })
    await b.sync()
    expect(b.backups).toHaveLength(1)
  })
})

describe("changes made while their push is on its way", () => {
  // The push's answer is applied after the change: it must not undo it.
  async function twoDevices() {
    const a = new Device("A", cloud)
    const b = new Device("B", cloud)
    await withAction(a, "x", "Explain")
    await settle(a, b)
    return { a, b }
  }

  function deleteAction(id: string) {
    return (config: Config) => {
      config.selectionToolbar.customActions = config.selectionToolbar.customActions.filter(
        (action) => action.id !== id,
      )
    }
  }

  it("deletes a record made here whose first push is on its way", async () => {
    const { a, b } = await twoDevices()
    await withAction(a, "new", "New")

    a.duringNextPush = () => a.edit(deleteAction("new"))
    await a.sync()
    await settle(a, b)

    expect(actionIdsOf(a)).toEqual(["x"])
    expect(actionIdsOf(b)).toEqual(["x"])
    expect(a.server().record("ai_action", "new")?.deletedAt).toBeDefined()
  })

  it("keeps a value put back while the push that changed it is on its way", async () => {
    const { a, b } = await twoDevices()
    await a.edit((config) => {
      findAction(config, "x")!.name = "Changed"
    })

    a.duringNextPush = () =>
      a.edit((config) => {
        findAction(config, "x")!.name = "Explain"
      })
    await a.sync()
    await settle(a, b)

    for (const device of [a, b]) expect(findAction(device.config, "x")!.name).toBe("Explain")
  })

  it("keeps a record put back while its delete is on its way", async () => {
    const { a, b } = await twoDevices()
    const kept = structuredClone(findAction(a.config, "x")!)
    await a.edit(deleteAction("x"))

    a.duringNextPush = () =>
      a.edit((config) => {
        config.selectionToolbar.customActions.push(structuredClone(kept))
      })
    await a.sync()
    await settle(a, b)

    for (const device of [a, b]) expect(actionIdsOf(device)).toEqual(["x"])
  })

  // More changes than one push takes: the record changed last goes in a later
  // push, which is built before the first goes, and the change is made while
  // the first is on its way.
  describe("in a later push of the same sync", () => {
    const BULK = Array.from({ length: 204 }, (_, index) => `bulk-${String(index).padStart(3, "0")}`)

    function withBulk(config: Config) {
      for (const id of BULK) config.selectionToolbar.customActions.push(customAction(id))
    }

    /** The record keys of each push since `since`, in order. */
    function pushesSince(device: Device, since: number): string[][] {
      return device
        .server()
        .requests.slice(since)
        .flatMap((request) =>
          request.op === "push"
            ? [
                (request.input as { changes: Array<{ kind: string; id: string }> }).changes.map(
                  (change) => `${change.kind}/${change.id}`,
                ),
              ]
            : [],
        )
    }

    async function syncInPushes(a: Device, during: () => Promise<void>) {
      const since = a.server().requests.length
      a.duringNextPush = during
      await a.sync()
      const pushes = pushesSince(a, since)
      expect(pushes.length).toBeGreaterThan(1)
      expect(pushes[0]).not.toContain("ai_action/x")
      expect(pushes.slice(1).flat()).toContain("ai_action/x")
    }

    it("deletes a record made here whose first push is still to go", async () => {
      const a = new Device("A", cloud)
      const b = new Device("B", cloud)
      await a.edit((config) => {
        withBulk(config)
        config.selectionToolbar.customActions.push(customAction("x", "Explain"))
      })

      await syncInPushes(a, () => a.edit(deleteAction("x")))
      await settle(a, b)

      for (const device of [a, b]) expect(findAction(device.config, "x")).toBeUndefined()
      expect(a.server().record("ai_action", "x")?.deletedAt).toBeDefined()
    })

    it("keeps a value put back while the push that changed it is still to go", async () => {
      const { a, b } = await twoDevices()
      await a.edit((config) => {
        withBulk(config)
        findAction(config, "x")!.name = "Changed"
      })

      await syncInPushes(a, () =>
        a.edit((config) => {
          findAction(config, "x")!.name = "Explain"
        }),
      )
      await settle(a, b)

      for (const device of [a, b]) expect(findAction(device.config, "x")!.name).toBe("Explain")
    })

    it("keeps a record put back while its delete is still to go", async () => {
      const { a, b } = await twoDevices()
      const kept = structuredClone(findAction(a.config, "x")!)
      await a.edit((config) => {
        withBulk(config)
        deleteAction("x")(config)
      })

      await syncInPushes(a, () =>
        a.edit((config) => {
          config.selectionToolbar.customActions.push(structuredClone(kept))
        }),
      )
      await settle(a, b)

      for (const device of [a, b]) expect(findAction(device.config, "x")).toBeDefined()
    })
  })
})

describe("changes made while Beta was off", () => {
  const DAY = 24 * 60 * 60 * 1000

  function rename(name: string) {
    return (config: Config) => {
      findProvider(config, "openai-default")!.name = name
    }
  }

  function providerName(device: Device) {
    return findProvider(device.config, "openai-default")!.name
  }

  it("lets a later change from elsewhere win over one a device that never synced made long before", async () => {
    const a = new Device("A", cloud)
    const b = new Device("B", cloud)
    b.writeUnnoted(rename("Old"), { touch: true })
    clock.advance(358 * DAY)
    await a.edit(rename("Work"))
    await a.sync()
    clock.advance(7 * DAY)

    await b.turnBetaOn()
    await b.sync()
    await settle(a, b)

    expect(a.server().record("provider", "openai-default")!.data.name).toBe("Work")
    expect(providerName(a)).toBe("Work")
    expect(providerName(b)).toBe("Work")
    expect(findProvider(b.backups[0]!, "openai-default")!.name).toBe("Old")
  })

  it("lets a later change from elsewhere win over one made here while Beta was off", async () => {
    const a = new Device("A", cloud)
    const b = new Device("B", cloud)
    await settle(a, b)
    b.writeUnnoted(rename("Made with Beta off"), { touch: true })
    clock.advance(DAY)
    await a.edit(rename("Work"))
    await a.sync()
    clock.advance(DAY)

    await b.turnBetaOn()
    await settle(b, a)

    expect(providerName(a)).toBe("Work")
    expect(providerName(b)).toBe("Work")
  })

  it("lets a later change from elsewhere stand over an older value the device gets back", async () => {
    const a = new Device("A", cloud)
    const b = new Device("B", cloud)
    await a.edit(rename("Before"))
    await settle(a, b)
    clock.advance(DAY)
    await b.edit(rename("Work"))
    await b.sync()
    await a.sync()
    expect(providerName(a)).toBe("Work")

    // Later, an older copy (Google Drive's, say) puts back what A had, as no
    // change of the user's, dated to before B's.
    clock.advance(DAY)
    a.writeUnnoted(rename("Before"))
    await a.turnBetaOn()
    await settle(a, b)

    expect(providerName(a)).toBe("Work")
    expect(providerName(b)).toBe("Work")
  })

  // No answer comes from the cloud while Beta is off: what the user changes
  // then was made on what the cloud gave, whatever B's clock says.
  it("lets a change made with Beta off stand on a clock behind the cloud's", async () => {
    const a = new Device("A", cloud)
    const b = new Device("B", cloud, { clockOffset: -10 * 60 * 1000 })
    await settle(a, b)
    await a.edit(rename("Named on A"))
    await a.sync()
    await b.sync()
    expect(providerName(b)).toBe("Named on A")

    clock.advance(3 * 60 * 1000)
    b.writeUnnoted(rename("Named on B"), { touch: true })
    await b.turnBetaOn()
    await settle(b, a)

    expect(providerName(a)).toBe("Named on B")
    expect(providerName(b)).toBe("Named on B")
  })

  // A push's answer that shows another device changed something leaves the
  // base without that change until the pull: what the device holds is dated
  // no later than the last answer that left its base current.
  it("dates what it holds to the last answer that left its base current", async () => {
    const a = new Device("A", cloud)
    const b = new Device("B", cloud)
    await settle(a, b)
    const taken = b.state.baseTakenAt
    expect(taken).not.toBeNull()
    await a.edit(rename("Named on A"))
    await a.sync()

    await b.edit((config) => {
      findProvider(config, "deepseek-default")!.name = "Named on B"
    })
    b.duringNextPull = async () => {
      b.server().failures.push("failed")
    }
    expect((await b.sync()).status).toBe("failed")
    expect(b.state.baseTakenAt).toBe(taken)

    await b.sync()
    expect(b.state.baseTakenAt).toBeGreaterThan(taken!)
  })

  it("brings back a record taken out while nothing noted it, on every device", async () => {
    const a = new Device("A", cloud)
    const b = new Device("B", cloud)
    await withAction(a, "x", "Explain")
    await settle(a, b)

    a.writeUnnoted(
      (config) => {
        config.selectionToolbar.customActions = config.selectionToolbar.customActions.filter(
          (action) => action.id !== "x",
        )
      },
      { touch: true },
    )
    await a.turnBetaOn()
    // Back only once the cloud answers a sync: it may refuse it.
    expect(findAction(a.config, "x")).toBeUndefined()
    await a.sync()
    expect(findAction(a.config, "x")).toBeDefined()
    await settle(a, b)

    for (const device of [a, b]) expect(findAction(device.config, "x")!.name).toBe("Explain")
    expect(a.server().record("ai_action", "x")!.deletedAt).toBeUndefined()
  })

  it("takes one made after a landing the user's own write had already made", async () => {
    const a = new Device("A", cloud)
    const b = new Device("B", cloud)
    await settle(a, b)
    await a.edit(rename("Work"))
    await a.sync()

    // As B lands the new name, a page writes the same; the background is
    // stopped once that step is kept.
    b.duringNextLanding = () => {
      b.writeUnnoted(rename("Work"), { touch: true })
      b.killAtNextStateWrite = true
    }
    expect((await b.sync()).status).toBe("failed")
    expect(b.state.landing).toBe(false)

    b.restart()
    clock.advance(DAY)
    b.writeUnnoted(rename("Made with Beta off"), { touch: true })
    await b.turnBetaOn()
    await settle(b, a)

    expect(providerName(a)).toBe("Made with Beta off")
    expect(providerName(b)).toBe("Made with Beta off")
  })

  it("still takes the change made here while Beta was off when it is the later one", async () => {
    const a = new Device("A", cloud)
    const b = new Device("B", cloud)
    await settle(a, b)
    await a.edit(rename("Work"))
    await a.sync()
    clock.advance(DAY)
    b.writeUnnoted(rename("Made with Beta off"), { touch: true })
    clock.advance(DAY)

    await b.turnBetaOn()
    await settle(b, a)

    expect(providerName(a)).toBe("Made with Beta off")
    expect(providerName(b)).toBe("Made with Beta off")
  })
})

describe("a page's write over a landing", () => {
  // A page read the config before a landing, and writes its own change on
  // what it read just after: the landing's values from elsewhere go back.
  function onTheConfigBefore(before: Config, change: (config: Config) => void) {
    return () => {
      const written = structuredClone(before)
      change(written)
      return written
    }
  }

  function setPrompt(config: Config) {
    findAction(config, "x")!.prompt = "Prompt from the page"
  }

  async function twoDevices() {
    const a = new Device("A", cloud)
    const b = new Device("B", cloud)
    await withAction(a, "x", "Explain")
    await settle(a, b)
    return { a, b }
  }

  it("keeps a record made elsewhere that the landing brought, and the page's change", async () => {
    const { a, b } = await twoDevices()
    await withAction(a, "made-on-a", "From A")
    await a.sync()
    const before = structuredClone(b.config)
    await b.sync()
    expect(actionIdsOf(b)).toEqual(["made-on-a", "x"])

    await b.edit(onTheConfigBefore(before, setPrompt))
    await settle(b, a)

    for (const device of [a, b]) {
      expect(actionIdsOf(device)).toEqual(["made-on-a", "x"])
      expect(findAction(device.config, "x")!.prompt).toBe("Prompt from the page")
    }
    expect(a.server().record("ai_action", "made-on-a")!.deletedAt).toBeUndefined()
  })

  it("keeps a rename made elsewhere that the landing brought, and the page's change", async () => {
    const { a, b } = await twoDevices()
    await a.edit((config) => {
      findAction(config, "x")!.name = "Renamed on A"
    })
    await a.sync()
    const before = structuredClone(b.config)
    await b.sync()

    await b.edit(
      onTheConfigBefore(before, (config) => {
        config.providersConfig.push(compatibleProvider("gateway", "Gateway"))
      }),
    )
    await settle(b, a)

    for (const device of [a, b]) {
      expect(findAction(device.config, "x")!.name).toBe("Renamed on A")
      expect(findProvider(device.config, "gateway")).toBeDefined()
    }
  })

  it("keeps the page's own value of a field the landing changed, and the rest of the landing", async () => {
    const { a, b } = await twoDevices()
    await a.edit((config) => {
      findAction(config, "x")!.name = "Renamed on A"
    })
    await withAction(a, "made-on-a", "From A")
    await a.sync()
    const before = structuredClone(b.config)
    await b.sync()

    await b.edit(
      onTheConfigBefore(before, (config) => {
        findAction(config, "x")!.name = "Mine"
      }),
    )
    await settle(b, a)

    for (const device of [a, b]) {
      expect(actionIdsOf(device)).toEqual(["made-on-a", "x"])
      expect(findAction(device.config, "x")!.name).toBe("Mine")
    }
  })

  describe("just after a switch to another account", () => {
    async function switchedToBob() {
      const device = new Device("D", cloud, { userId: "alice" })
      await device.edit((config) => {
        config.selectionToolbar.customActions.push(customAction("alice-action", "Alice's"))
        config.providersConfig.push(compatibleProvider("alice-gateway", "Gateway", "sk-alice"))
      })
      await device.sync()
      const bobsOther = new Device("Bob's laptop", cloud, { userId: "bob" })
      await withAction(bobsOther, "bob-action", "Bob's")
      await bobsOther.sync()
      // What a page open meanwhile read: Alice's settings.
      const before = structuredClone(device.config)
      device.account = bobsOther.account
      await device.sync()
      expect(actionIdsOf(device)).toEqual(["bob-action"])
      return { device, bobsOther, before }
    }

    function expectNothingOfAlicesIn(...devices: Device[]) {
      const bob = cloud.server("bob")
      expect(bob.record("ai_action", "alice-action")).toBeUndefined()
      expect(bob.record("provider", "alice-gateway")).toBeUndefined()
      for (const device of devices) {
        expect(actionIdsOf(device)).toEqual(["bob-action"])
        expect(findProvider(device.config, "alice-gateway")).toBeUndefined()
      }
    }

    it("brings none of the other account's records back with a page's whole config", async () => {
      const { device, bobsOther, before } = await switchedToBob()

      await device.edit(
        onTheConfigBefore(before, (config) => {
          config.sideContent.width = 500
        }),
      )
      await settle(device, bobsOther)

      expectNothingOfAlicesIn(device, bobsOther)
      expect(device.config.sideContent.width).toBe(500)
    })

    it("brings none back with a page's list, and keeps what the user added to it", async () => {
      const { device, bobsOther, before } = await switchedToBob()

      await device.edit((config) => {
        config.providersConfig = [
          ...before.providersConfig,
          compatibleProvider("added-now", "Added now", "sk-new"),
        ]
      })
      await settle(device, bobsOther)

      expectNothingOfAlicesIn(device, bobsOther)
      expect(findProvider(bobsOther.config, "added-now")).toBeDefined()
    })

    // The options page showed the config as the switch left it, every default
    // provider back to its defaults, and writes its list back just after the
    // pull landed Bob's values.
    for (const alices of [0.4, 0.9]) {
      it(`keeps Bob's value of a default provider over the page's default (Alice's ${alices})`, async () => {
        const temperature = (config: Config) => findProvider(config, "openai-default")!.temperature
        const device = new Device("D", cloud, { userId: "alice" })
        await device.edit((config) => {
          findProvider(config, "openai-default")!.temperature = alices
        })
        await device.sync()
        const bobsOther = new Device("Bob's laptop", cloud, { userId: "bob" })
        await bobsOther.edit((config) => {
          findProvider(config, "openai-default")!.temperature = 0.9
        })
        await bobsOther.sync()
        let switched: Config | undefined
        device.afterNextLanding = () => {
          switched = structuredClone(device.config)
        }
        device.account = bobsOther.account
        await device.sync()
        expect(temperature(switched!)).toBeUndefined()
        expect(temperature(device.config)).toBe(0.9)

        await device.edit((config) => {
          config.providersConfig = [
            ...switched!.providersConfig,
            compatibleProvider("added-now", "Added now", "sk-new"),
          ]
        })
        await settle(device, bobsOther)

        expect(cloud.server("bob").record("provider", "openai-default")!.data.temperature).toBe(0.9)
        for (const each of [device, bobsOther]) {
          expect(temperature(each.config)).toBe(0.9)
          expect(findProvider(each.config, "added-now")).toBeDefined()
        }
      })
    }
  })

  it("keeps them when the write is read before the tracker hears of it", async () => {
    const { a, b } = await twoDevices()
    await a.edit((config) => {
      findAction(config, "x")!.name = "Renamed on A"
    })
    await a.sync()
    const before = structuredClone(b.config)
    let landed: Config | undefined
    let written: Config | undefined
    b.afterNextLanding = () => {
      landed = structuredClone(b.config)
      b.writeUnnoted(onTheConfigBefore(before, setPrompt), { touch: true })
      written = structuredClone(b.config)
    }
    await b.sync()
    // The tracker hears of the page's write only now.
    await b.engine.track(landed!, written!)
    await settle(b, a)

    for (const device of [a, b]) {
      expect(findAction(device.config, "x")!.name).toBe("Renamed on A")
      expect(findAction(device.config, "x")!.prompt).toBe("Prompt from the page")
    }
  })

  /** A setting saved during every attempt of the device's landings, until stopped: one gives up. */
  function saveDuringEveryLanding(device: Device) {
    const save = () => {
      device.writeUnnoted(
        (config) => {
          config.sideContent.width += 10
        },
        { touch: true },
      )
      device.duringNextLanding = save
    }
    device.duringNextLanding = save
  }

  // Writing back what the page's write undid fails: the page's own change is
  // noted all the same, and the landing done again keeps it.
  const undoFailures = [
    {
      name: "settings saved during each of its attempts",
      thrown: ConfigChangedDuringSyncError,
      arm: saveDuringEveryLanding,
      after(device: Device) {
        device.duringNextLanding = null
      },
    },
    {
      name: "the background stopped",
      thrown: Killed,
      arm(device: Device) {
        device.killAtNextLanding = true
      },
      after(device: Device) {
        device.restart()
      },
    },
  ]
  for (const failure of undoFailures) {
    it(`keeps the page's change when writing back what it undid fails (${failure.name})`, async () => {
      const { a, b } = await twoDevices()
      await a.edit((config) => {
        findAction(config, "x")!.name = "Renamed on A"
      })
      await a.sync()
      const before = structuredClone(b.config)
      await b.sync()

      failure.arm(b)
      await expect(b.edit(onTheConfigBefore(before, setPrompt))).rejects.toBeInstanceOf(
        failure.thrown,
      )
      failure.after(b)
      await settle(b, a)

      for (const device of [a, b]) {
        expect(findAction(device.config, "x")!.name).toBe("Renamed on A")
        expect(findAction(device.config, "x")!.prompt).toBe("Prompt from the page")
      }
    })
  }

  it("keeps the page's change when writing back what it undid fails, the write read before the tracker hears of it", async () => {
    const { a, b } = await twoDevices()
    await a.edit((config) => {
      findAction(config, "x")!.name = "Renamed on A"
    })
    await a.sync()
    const before = structuredClone(b.config)
    let landed: Config | undefined
    let written: Config | undefined
    b.afterNextLanding = () => {
      landed = structuredClone(b.config)
      b.writeUnnoted(onTheConfigBefore(before, setPrompt), { touch: true })
      written = structuredClone(b.config)
      saveDuringEveryLanding(b)
    }
    expect((await b.sync()).status).toBe("failed")
    b.duringNextLanding = null
    await b.engine.track(landed!, written!)
    await settle(b, a)

    for (const device of [a, b]) {
      expect(findAction(device.config, "x")!.name).toBe("Renamed on A")
      expect(findAction(device.config, "x")!.prompt).toBe("Prompt from the page")
    }
  })

  describe("that lacks a provider the landing brought back with this device's key", () => {
    function setWidth(config: Config) {
      config.sideContent.width = 500
    }

    async function restoredOnB() {
      const a = new Device("A", cloud)
      const b = new Device("B", cloud)
      await a.edit((config) => {
        config.providersConfig.push(compatibleProvider("gateway", "Gateway", "sk-on-a"))
      })
      await settle(a, b)
      b.writeUnnoted((config) => {
        findProvider(config, "gateway")!.apiKey = "sk-on-b"
      })
      const kept = structuredClone(a.config)
      clock.advance(60_000)
      await a.edit((config) => {
        config.providersConfig = config.providersConfig.filter((p) => p.id !== "gateway")
      })
      await settle(a, b)
      expect(b.state.keyStash.gateway?.apiKey).toBe("sk-on-b")
      // A puts back the config it had, as restoring a backup does.
      clock.advance(60_000)
      await a.edit(() => structuredClone(kept))
      await a.sync()
      // What a page open on B meanwhile read: no gateway.
      return { a, b, before: structuredClone(b.config) }
    }

    function expectKeysKept(a: Device, b: Device) {
      expect(findProvider(a.config, "gateway")?.apiKey).toBe("sk-on-a")
      expect(findProvider(b.config, "gateway")?.apiKey).toBe("sk-on-b")
      expect(b.config.sideContent.width).toBe(500)
      expect(b.state.keyStash).toEqual({})
    }

    it("puts it back with the key", async () => {
      const { a, b, before } = await restoredOnB()
      await b.sync()
      expect(findProvider(b.config, "gateway")?.apiKey).toBe("sk-on-b")

      await b.edit(onTheConfigBefore(before, setWidth))
      await settle(b, a)

      expectKeysKept(a, b)
    })

    it("puts it back with the key when the write is read before the tracker hears of it", async () => {
      const { a, b, before } = await restoredOnB()
      let landed: Config | undefined
      let written: Config | undefined
      b.afterNextLanding = () => {
        landed = structuredClone(b.config)
        b.writeUnnoted(onTheConfigBefore(before, setWidth), { touch: true })
        written = structuredClone(b.config)
      }
      await b.sync()
      expect(findProvider(b.config, "gateway")?.apiKey).toBe("sk-on-b")
      await b.engine.track(landed!, written!)
      await settle(b, a)

      expectKeysKept(a, b)
    })

    it("puts a default provider a switch brought back with the key", async () => {
      const device = new Device("D", cloud, { userId: "alice" })
      const alicesOther = new Device("Alice's laptop", cloud, { userId: "alice" })
      device.writeUnnoted((config) => {
        findProvider(config, "openai-default")!.apiKey = "sk-openai-d"
      })
      await settle(device, alicesOther)
      await alicesOther.edit((config) => {
        config.providersConfig = config.providersConfig.filter((p) => p.id !== "openai-default")
      })
      await settle(alicesOther, device)
      expect(device.state.keyStash["openai-default"]?.apiKey).toBe("sk-openai-d")
      const before = structuredClone(device.config)
      device.account = accountOf("bob")
      await device.sync()
      expect(findProvider(device.config, "openai-default")?.apiKey).toBe("sk-openai-d")

      await device.edit(onTheConfigBefore(before, setWidth))
      await settle(device)

      expect(findProvider(device.config, "openai-default")?.apiKey).toBe("sk-openai-d")
      expect(device.config.sideContent.width).toBe(500)
      expect(device.state.keyStash).toEqual({})
    })
  })
})

describe("accounts", () => {
  // Signing in as Bob on the website, with no sign-out first: the session
  // changes while a sync for Alice is on its way, and its requests from then
  // on go out as Bob.
  const signInsDuringSync = [
    {
      name: "its pull",
      async arm(device: Device) {
        device.duringNextPull = async () => {
          device.account = accountOf("bob")
        }
      },
    },
    {
      name: "a push",
      async arm(device: Device) {
        await device.edit((config) => {
          findAction(config, "alice-action")!.name = "Alice's, renamed"
        })
        device.duringNextPush = async () => {
          device.account = accountOf("bob")
        }
      },
    },
  ]
  for (const signIn of signInsDuringSync) {
    it(`sends none of an account's records to one signed in to during ${signIn.name}`, async () => {
      const device = new Device("D", cloud, { userId: "alice" })
      await device.edit((config) => {
        config.selectionToolbar.customActions.push(customAction("alice-action", "Alice's"))
        config.providersConfig.push(compatibleProvider("alice-gateway", "Gateway", "sk-alice"))
      })
      await device.sync()
      const bobsOther = new Device("Bob's laptop", cloud, { userId: "bob" })
      await withAction(bobsOther, "bob-action", "Bob's")
      await bobsOther.sync()

      await signIn.arm(device)
      expect((await device.sync()).status).toBe("failed")
      // The sync the sign-in asks for switches to Bob's settings.
      await settle(device, bobsOther)

      const bob = cloud.server("bob")
      expect(bob.record("ai_action", "alice-action")).toBeUndefined()
      expect(bob.record("provider", "alice-gateway")).toBeUndefined()
      for (const each of [device, bobsOther]) {
        expect(actionIdsOf(each)).toEqual(["bob-action"])
        expect(findProvider(each.config, "alice-gateway")).toBeUndefined()
      }
      expect(cloud.server("alice").record("ai_action", "alice-action")!.deletedAt).toBeUndefined()
    })
  }

  it("switches to another account and back without mixing them, keeping the keys", async () => {
    const device = new Device("D", cloud, { userId: "alice" })
    await device.edit((config) => {
      config.selectionToolbar.customActions.push(customAction("alice-action", "Alice's"))
      config.providersConfig.push(compatibleProvider("alice-gateway", "Gateway", "sk-alice"))
      findProvider(config, "openai-default")!.apiKey = "sk-openai"
      findProvider(config, "openai-default")!.temperature = 0.4
    })
    await device.sync()

    const bobsOther = new Device("Bob's laptop", cloud, { userId: "bob" })
    await withAction(bobsOther, "bob-action", "Bob's")
    await bobsOther.sync()

    device.account = bobsOther.account
    await device.sync()
    expect(device.actions().map((action) => action.id)).toEqual(["bob-action"])
    expect(findProvider(device.config, "alice-gateway")).toBeUndefined()
    expect(findProvider(device.config, "openai-default")!.temperature).toBeUndefined()
    expect(findProvider(device.config, "openai-default")!.apiKey).toBe("sk-openai")
    expect(device.backups.at(-1)!.selectionToolbar.customActions.map((a) => a.id)).toEqual([
      "alice-action",
    ])
    expect(device.state.notices.accountSwitchedAt).not.toBeNull()

    device.account = { ...bobsOther.account!, userId: "alice", account: null }
    await device.sync()
    expect(device.actions().map((action) => action.id)).toEqual(["alice-action"])
    expect(findProvider(device.config, "alice-gateway")!.apiKey).toBe("sk-alice")
    expect(findProvider(device.config, "openai-default")!.temperature).toBe(0.4)
    expect(findProvider(device.config, "openai-default")!.apiKey).toBe("sk-openai")

    const alice = cloud.server("alice")
    const bob = cloud.server("bob")
    expect(alice.record("ai_action", "bob-action")).toBeUndefined()
    expect(bob.record("ai_action", "alice-action")).toBeUndefined()
    expect(bob.record("provider", "alice-gateway")).toBeUndefined()
    expect(alice.record("ai_action", "alice-action")!.deletedAt).toBeUndefined()
  })

  it("does a switch cut short again, and sends none of the other account's records", async () => {
    const device = new Device("D", cloud, { userId: "alice" })
    await device.edit((config) => {
      config.selectionToolbar.customActions.push(customAction("alice-action", "Alice's"))
      config.providersConfig.push(compatibleProvider("alice-gateway", "Gateway", "sk-alice"))
    })
    await device.sync()
    const bobsOther = new Device("Bob's laptop", cloud, { userId: "bob" })
    await withAction(bobsOther, "bob-action", "Bob's")
    await bobsOther.sync()

    device.account = bobsOther.account
    device.killAtNextLanding = true
    await device.sync()
    expect(device.state.switching).toBe(true)
    expect(actionIdsOf(device)).toEqual(["alice-action"])

    // The background starts again, then syncs.
    device.restart()
    await device.engine.recover()
    expect(actionIdsOf(device)).toEqual([])
    expect(findProvider(device.config, "alice-gateway")).toBeUndefined()
    expect(device.state).toMatchObject({ landing: false, switching: false, accountId: "bob" })
    expect((await device.sync()).status).toBe("synced")
    await settle(device, bobsOther)

    expect(actionIdsOf(device)).toEqual(["bob-action"])
    expect(actionIdsOf(bobsOther)).toEqual(["bob-action"])
    const bob = cloud.server("bob")
    expect(bob.record("ai_action", "alice-action")).toBeUndefined()
    expect(bob.record("provider", "alice-gateway")).toBeUndefined()
  })
})

describe("resets", () => {
  it("reconnects after the recovery reset without deleting anything in the cloud", async () => {
    const device = new Device("D", cloud)
    const other = new Device("Other", cloud)
    await withAction(device, "x")
    await device.edit((config) => {
      config.providersConfig.push(compatibleProvider("gateway", "Gateway", "sk-gateway"))
    })
    await settle(device, other)

    await device.engine.resetForReinstall(defaultConfig())
    expect(device.actions()).toHaveLength(0)
    expect(device.backups).toHaveLength(1)
    expect(device.state.accountId).toBeNull()
    expect(device.state.enabled).toBe(true)

    const pushesBefore = device.server().pushCount
    await settle(device, other)

    expect(device.server().pushCount).toBe(pushesBefore)
    for (const record of device.server().records.values()) {
      expect(record.deletedAt).toBeUndefined()
    }
    expect(device.actions().map((action) => action.id)).toEqual(["x"])
    expect(findProvider(device.config, "gateway")).toBeDefined()
    expect(other.actions().map((action) => action.id)).toEqual(["x"])
  })

  it("lands nothing of a sync the recovery reset came in the middle of", async () => {
    const device = new Device("D", cloud)
    const other = new Device("Other", cloud)
    await withAction(other, "x")
    await settle(other, device)
    await other.edit((config) => {
      findAction(config, "x")!.name = "Renamed elsewhere"
    })
    await other.sync()

    // The user resets this browser while its pull is on its way.
    device.duringNextPull = () => device.engine.resetForReinstall(defaultConfig())
    expect((await device.sync()).status).toBe("failed")

    expect(device.actions()).toHaveLength(0)
    expect(device.state).toMatchObject({
      accountId: null,
      datasetId: null,
      knownRev: null,
      base: {},
      failures: 0,
      lastError: null,
    })
    // It then connects as on a fresh install, and gets everything back.
    await settle(device, other)
    expect(device.actions().map((action) => action.name)).toEqual(["Renamed elsewhere"])
  })
})

describe("format versions and unknown values", () => {
  const NEEDS_UPDATE = "Needs the update"
  // A build whose AI actions cannot hold that name.
  const write: RecordKind["write"] = (config, records, landingContext) => {
    const kind = DEFAULT_FORMAT_CONTEXT.kinds.find((each) => each.kind === "ai_action")!
    const refused = [...records]
      .filter(([, fields]) => fields?.name === NEEDS_UPDATE)
      .map(([id]) => id)
    const result = kind.write(
      config,
      new Map([...records].filter(([id]) => !refused.includes(id))),
      landingContext,
    )
    return { ...result, rejected: [...result.rejected, ...refused] }
  }
  const older: SyncFormatContext = {
    ...DEFAULT_FORMAT_CONTEXT,
    kinds: DEFAULT_FORMAT_CONTEXT.kinds.map((kind) =>
      kind.kind === "ai_action" ? { ...kind, write } : kind,
    ),
  }

  /** B, on the older build, holds back the action A renamed. */
  async function holdingBackTheAction() {
    const a = new Device("A", cloud)
    const b = new Device("B", cloud, { context: older })
    await withAction(a, "x", "Explain")
    await settle(a, b)
    await a.edit((config) => {
      findAction(config, "x")!.name = NEEDS_UPDATE
    })
    await a.sync()
    await b.sync()
    expect(isLockedRecord(b.state, "ai_action/x")).toBe(true)
    expect(findAction(b.config, "x")!.name).toBe("Explain")
    return { a, b }
  }

  it("lands a record the build could not store once it is updated, with nothing else changing", async () => {
    const { b } = await holdingBackTheAction()

    b.restart(DEFAULT_FORMAT_CONTEXT)
    const since = b.server().requests.length
    expect((await b.sync()).status).toBe("synced")

    expect(isLockedRecord(b.state, "ai_action/x")).toBe(false)
    expect(findAction(b.config, "x")!.name).toBe(NEEDS_UPDATE)
    expect(pushedKeys(b, since)).toEqual([])
  })

  it("takes a change the user makes to that record as soon as it has landed", async () => {
    const { a, b } = await holdingBackTheAction()

    b.restart(DEFAULT_FORMAT_CONTEXT)
    // The sync lands the record before it pulls: the edit comes before any other count.
    b.duringNextPull = () =>
      b.edit((config) => {
        findAction(config, "x")!.prompt = "Changed right after"
      })
    await settle(b, a)

    for (const device of [a, b]) {
      expect(findAction(device.config, "x")).toMatchObject({
        name: NEEDS_UPDATE,
        prompt: "Changed right after",
      })
    }
  })

  it("locks a record that needs a newer format: not run, not changed, not pushed", async () => {
    const device = new Device("D", cloud)
    await withAction(device, "future")
    await withAction(device, "today")
    await device.sync()

    // A newer build changes "future" in a way this one would misread.
    const server = device.server()
    const stored = server.record("ai_action", "future")!
    server.rev += 1
    Object.assign(stored, {
      minFormat: CONFIG_SYNC_FORMAT + 1,
      rev: server.rev,
      data: { ...stored.data, name: "Needs a newer build", layout2: { blocks: [] } },
    })
    server.seed({
      kind: "ai_action",
      id: "only-in-cloud",
      data: { name: "Not here yet" },
      fieldTimes: { name: new Date(START).toISOString() },
      minFormat: CONFIG_SYNC_FORMAT + 1,
    })

    await device.sync()
    expect(isLockedRecord(device.state, "ai_action/future")).toBe(true)
    expect(findAction(device.config, "future")!.name).toBe("Action future")
    expect(findAction(device.config, "only-in-cloud")).toBeUndefined()

    const since = server.requests.length
    await device.edit((config) => {
      findAction(config, "future")!.name = "Edited anyway"
      findAction(config, "today")!.name = "Today, renamed"
    })
    await device.sync()

    expect(pushedKeys(device, since)).toEqual(["ai_action/today"])
    expect(server.record("ai_action", "future")!.data.name).toBe("Needs a newer build")
    expect(server.record("ai_action", "today")!.data.name).toBe("Today, renamed")
  })

  it("keeps a field it does not know when an older device changes another one", async () => {
    const device = new Device("D", cloud)
    const server = device.server()
    const action = customAction("x", "From a newer build")
    const { id: _id, sampleData: _sampleData, ...fields } = action
    server.seed({
      kind: "ai_action",
      id: "x",
      data: { ...fields, voice: { speed: 1.2 } },
      fieldTimes: Object.fromEntries(
        [...Object.keys(fields), "voice"].map((field) => [field, new Date(START).toISOString()]),
      ),
      minFormat: 1,
    })
    await device.sync()
    expect(findAction(device.config, "x")).toBeDefined()
    expect((findAction(device.config, "x") as Record<string, unknown>).voice).toBeUndefined()

    const since = server.requests.length
    await device.edit((config) => {
      findAction(config, "x")!.name = "Renamed on an older device"
    })
    await device.sync()

    const record = server.record("ai_action", "x")!
    expect(record.data.voice).toEqual({ speed: 1.2 })
    expect(record.data.name).toBe("Renamed on an older device")
    const pushed = server.requests
      .slice(since)
      .filter((request) => request.op === "push")
      .map((request) => JSON.stringify(request.input))
    expect(pushed.join()).not.toContain("voice")
  })
})

describe("the cloud's refusals", () => {
  it("pushes a record whole again when its base is gone", async () => {
    const a = new Device("A", cloud)
    const b = new Device("B", cloud)
    await withAction(a, "x", "Explain")
    await settle(a, b)

    await b.edit((config) => {
      config.selectionToolbar.customActions = []
    })
    await b.sync()
    a.server().purge("ai_action", "x")
    await a.edit((config) => {
      findAction(config, "x")!.prompt = "Changed after the delete"
    })
    await a.sync()

    const record = a.server().record("ai_action", "x")!
    expect(record.deletedAt).toBeUndefined()
    expect(record.data).toMatchObject({ name: "Explain", prompt: "Changed after the delete" })
    await settle(a, b)
    expect(findAction(b.config, "x")!.prompt).toBe("Changed after the delete")
  })

  it("brings a record back when its delete lost to a later change", async () => {
    const a = new Device("A", cloud)
    const b = new Device("B", cloud)
    await withAction(a, "x", "Explain")
    await settle(a, b)

    await b.edit((config) => {
      findAction(config, "x")!.name = "Changed on B"
    })
    await b.sync()
    await a.edit((config) => {
      config.selectionToolbar.customActions = []
    })
    await a.sync()

    expect(findAction(a.config, "x")!.name).toBe("Changed on B")
    expect(a.server().record("ai_action", "x")!.deletedAt).toBeUndefined()
  })

  it("parks a record the cloud finds too large, and syncs the rest", async () => {
    const a = new Device("A", cloud)
    const b = new Device("B", cloud)
    await withAction(a, "x", "Explain")
    await settle(a, b)

    await b.edit((config) => {
      findAction(config, "x")!.systemPrompt = "s".repeat(150 * 1024)
    })
    await b.sync()
    await a.edit((config) => {
      findAction(config, "x")!.prompt = "p".repeat(150 * 1024)
      config.selectionToolbar.customActions.push(customAction("y", "Small"))
    })
    await a.sync()

    expect(a.state.parked["ai_action/x"]?.reason).toBe("too_large")
    expect(a.server().record("ai_action", "y")).toBeDefined()
    expect(a.server().record("ai_action", "x")!.data.prompt).not.toBe("p".repeat(150 * 1024))
    // Not tried again until it changes.
    const pushes = a.server().pushCount
    await a.sync()
    expect(a.server().pushCount).toBe(pushes)
  })
})

describe("the cloud's data", () => {
  it("pushes everything again when the cloud's data was reset, deleting nothing here", async () => {
    const a = new Device("A", cloud)
    await withAction(a, "x")
    await withAction(a, "y")
    await a.edit((config) => {
      findProvider(config, "openai-default")!.temperature = 0.3
    })
    await a.sync()

    a.server().resetDataset()
    await a.edit((config) => {
      findAction(config, "y")!.name = "Changed meanwhile"
    })
    await a.sync()

    expect(
      a
        .actions()
        .map((action) => action.id)
        .sort(),
    ).toEqual(["x", "y"])
    const server = a.server()
    expect(server.record("ai_action", "x")).toBeDefined()
    expect(server.record("ai_action", "y")!.data.name).toBe("Changed meanwhile")
    expect(server.record("provider", "openai-default")!.data.temperature).toBe(0.3)
  })

  it("notices a reset from a pull as well", async () => {
    const a = new Device("A", cloud)
    await withAction(a, "x")
    await a.sync()
    a.server().resetDataset()
    await a.sync()

    expect(a.actions().map((action) => action.id)).toEqual(["x"])
    expect(a.server().record("ai_action", "x")).toBeDefined()
  })

  it("takes a pull at a lower revision of the same dataset for a reset, deleting nothing here", async () => {
    const a = new Device("A", cloud)
    await withAction(a, "x")
    await a.sync()
    const server = a.server()
    const before = server.rev
    await withAction(a, "y")
    await a.sync()
    const backups = a.backups.length

    // The database is restored to before "y" was written.
    server.restoreTo(before)
    const since = server.requests.length
    expect((await a.sync()).status).toBe("synced")

    expect(actionIdsOf(a)).toEqual(["x", "y"])
    expect(server.record("ai_action", "y")).toBeDefined()
    expect(pushedChanges(a, "ai_action", "y", since).at(-1)!.baseRev).toBeUndefined()
    expect(a.backups).toHaveLength(backups)
  })

  it("ends where it would have when a push's answer is lost and the push goes again", async () => {
    const a = new Device("A", cloud)
    const b = new Device("B", cloud)
    await withAction(a, "x", "Explain")
    await settle(a, b)

    await a.edit((config) => {
      findAction(config, "x")!.name = "Renamed"
    })
    const server = a.server()
    server.loseNextPushResponse = true
    expect((await a.sync()).status).toBe("failed")
    const revAfterFirst = server.rev
    const recordAfterFirst = structuredClone(server.record("ai_action", "x"))

    await a.sync()
    expect(server.rev).toBe(revAfterFirst)
    expect(server.record("ai_action", "x")).toEqual(recordAfterFirst)
    await settle(a, b)
    expect(findAction(b.config, "x")!.name).toBe("Renamed")
    expect(a.state.pending).toEqual({})
  })
})

describe("crashes and migrations", () => {
  it("lands again after the background is stopped mid-landing, with no change made up", async () => {
    const a = new Device("A", cloud)
    const b = new Device("B", cloud)
    await withAction(a, "x", "Explain")
    await settle(a, b)

    await b.edit((config) => {
      findAction(config, "x")!.name = "Renamed on B"
    })
    await b.sync()

    a.killAtNextLanding = true
    await a.sync()
    expect(a.state.landing).toBe(true)
    expect(findAction(a.config, "x")!.name).toBe("Explain")

    a.restart()
    const since = a.server().requests.length
    expect((await a.sync()).status).toBe("synced")
    expect(findAction(a.config, "x")!.name).toBe("Renamed on B")
    expect(a.state.landing).toBe(false)
    expect(a.state.pending).toEqual({})
    expect(pushedKeys(a, since)).toEqual([])
  })

  it("waits for an account to land again a Notebase connection made elsewhere, keeping the user's change", async () => {
    const a = new Device("A", cloud)
    const b = new Device("B", cloud)
    await withAction(a, "x", "Explain")
    await settle(a, b)
    await a.edit((config) => {
      findAction(config, "x")!.notebaseConnection = {
        notebaseId: "notebase-1",
        notebaseNameSnapshot: "Words",
        connectedAccount: accountOf("alice").account!,
        mappings: [],
      }
    })
    await a.sync()

    b.killAtNextLanding = true
    await b.sync()
    expect(b.state.landing).toBe(true)
    await b.edit((config) => {
      findAction(config, "x")!.prompt = "Changed on B"
    })
    // Signed out, the background starts again: no account to make the connection with.
    const account = b.account
    b.account = null
    b.restart()
    await b.engine.recover()
    await b.engine.reconcile()
    expect(b.state.landing).toBe(true)
    expect(b.state.unlandable).toEqual({})
    expect(b.state.pending["ai_action/x"]?.fields.prompt).toBeDefined()

    b.account = account
    expect((await b.sync()).status).toBe("synced")
    await settle(b, a)
    expect(findAction(b.config, "x")!.notebaseConnection).toMatchObject({
      notebaseId: "notebase-1",
      connectedAccount: accountOf("alice").account,
    })
    for (const device of [a, b]) expect(findAction(device.config, "x")!.prompt).toBe("Changed on B")
  })

  it("does not push what a migration changed", async () => {
    const a = new Device("A", cloud)
    const b = new Device("B", cloud)
    await withAction(a, "x", "Explain")
    await a.edit((config) => {
      findAction(config, "x")!.icon = "old-icon"
    })
    await settle(a, b)

    // B updates to a build whose migration renamed the icon, and reads the
    // cloud's old one the same way.
    const upgraded: SyncFormatContext = {
      ...DEFAULT_FORMAT_CONTEXT,
      conversions: [
        { kind: "ai_action", field: "icon", convert: (v) => (v === "old-icon" ? "new-icon" : v) },
      ],
    }
    b.writeUnnoted((config) => {
      findAction(config, "x")!.icon = "new-icon"
    })
    b.restart(upgraded)
    const since = b.server().requests.length
    await b.sync()

    expect(pushedKeys(b, since)).toEqual([])
    expect(b.server().record("ai_action", "x")!.data.icon).toBe("old-icon")
    expect(findAction(b.config, "x")!.icon).toBe("new-icon")
  })

  it("takes back a value the user chose after a migration's release, rather than push the migrated one", async () => {
    const a = new Device("A", cloud)
    const b = new Device("B", cloud)
    await withAction(a, "x", "Explain")
    await settle(a, b)

    const releasedAt = clock.now()
    clock.advance(60_000)
    // On a device already updated, the user picks the old icon again.
    await a.edit((config) => {
      findAction(config, "x")!.icon = "old-icon"
    })
    await settle(a, b)

    const upgraded: SyncFormatContext = {
      ...DEFAULT_FORMAT_CONTEXT,
      conversions: [
        {
          kind: "ai_action",
          field: "icon",
          releasedAt,
          convert: (v) => (v === "old-icon" ? "new-icon" : v),
        },
      ],
    }
    b.writeUnnoted((config) => {
      findAction(config, "x")!.icon = "new-icon"
    })
    b.restart(upgraded)
    const since = b.server().requests.length
    await b.sync()

    expect(pushedKeys(b, since)).toEqual([])
    expect(findAction(b.config, "x")!.icon).toBe("old-icon")
  })

  it("moves a default provider off a model by a conversion that goes by the provider's type", async () => {
    const a = new Device("A", cloud)
    const b = new Device("B", cloud)
    await a.edit((config) => {
      openAiModel(config).model = "gpt-5.4-mini"
    })
    await settle(a, b)
    // The cloud keeps of a default provider only what differs from the
    // defaults: its model, and not its type.
    expect(Object.keys(a.server().record("provider", "openai-default")!.data)).toEqual(["model"])

    // Both update to a build whose migration moves OpenAI off the model.
    const upgraded: SyncFormatContext = {
      ...DEFAULT_FORMAT_CONTEXT,
      conversions: [
        {
          kind: "provider",
          field: "model",
          convert: (value, record) =>
            record.data.provider === "openai" &&
            (value as { model?: unknown } | null)?.model === "gpt-5.4-mini"
              ? { ...(value as object), model: "gpt-6-luna" }
              : value,
        },
      ],
    }
    for (const device of [a, b]) {
      device.writeUnnoted((config) => {
        if (openAiModel(config).model === "gpt-5.4-mini") openAiModel(config).model = "gpt-6-luna"
      })
      device.restart(upgraded)
    }
    const since = a.server().requests.length
    await settle(a, b)

    expect(pushedKeys(a, since)).toEqual([])
    for (const device of [a, b]) expect(openAiModel(device.config).model).toBe("gpt-6-luna")
    const c = new Device("C", cloud, { context: upgraded })
    await c.sync()
    expect(openAiModel(c.config).model).toBe("gpt-6-luna")
  })
})

describe("IF API no longer serving GPT-6 Luna (v147-to-v148)", () => {
  // The build before: nothing read a provider's model another way.
  const before: SyncFormatContext = {
    ...DEFAULT_FORMAT_CONTEXT,
    conversions: READ_CONVERSIONS.filter(
      (conversion) => !(conversion.kind === "provider" && conversion.field === "model"),
    ),
  }

  const IFAPI_IDS = ["ifapi-default", "ifapi-mine"]

  // This build's schema no longer takes GPT-6 Luna for IF API, so the build
  // before is played with a model both builds list, which stands for it. Once
  // the devices are in step, the stand-in becomes GPT-6 Luna wherever the
  // build before kept it: in the cloud's records, in each device's base and in
  // the config its update migrates.
  const STAND_IN = "glm-5.3-flash"

  function asWrittenBefore<T>(value: T): T {
    return JSON.parse(JSON.stringify(value).replaceAll(`"${STAND_IN}"`, '"gpt-6-luna"')) as T
  }

  function keptAsGpt6Luna(...devices: Device[]) {
    const server = devices[0]!.server()
    for (const id of IFAPI_IDS) {
      const record = server.record("provider", id)!
      record.data = asWrittenBefore(record.data)
    }
    for (const device of devices) device.storedState = asWrittenBefore(device.storedState)
  }

  /** The model of an IF API provider, to read or set. */
  function ifapiModel(config: Config, id: string): { model: string } {
    return (findProvider(config, id) as unknown as { model: { model: string } }).model
  }

  function update(device: Device) {
    device.writeUnnoted((config) => migrateV147ToV148(asWrittenBefore(config)))
    device.restart()
  }

  it("moves every device off it, on the default IF API provider and an added one, pushing nothing", async () => {
    const a = new Device("A", cloud, { context: before })
    const b = new Device("B", cloud, { context: before })
    await a.edit((config) => {
      ifapiModel(config, "ifapi-default").model = STAND_IN
      config.providersConfig.push({
        ...structuredClone(DEFAULT_PROVIDER_CONFIG.ifapi),
        id: "ifapi-mine",
        name: "My IF API",
        model: { model: STAND_IN, isCustomModel: false, customModel: null },
      })
    })
    await settle(a, b)
    keptAsGpt6Luna(a, b)
    for (const id of IFAPI_IDS) {
      expect(b.server().record("provider", id)!.data.model).toMatchObject({ model: "gpt-6-luna" })
    }

    update(b)
    const sinceB = b.server().requests.length
    await b.sync()

    expect(pushedKeys(b, sinceB)).toEqual([])
    // The cloud's GPT-6 Luna lands as Claude Haiku 5.5: as it is, this build's
    // schema would refuse it.
    expect(b.state.unlandable).toEqual({})
    for (const id of IFAPI_IDS) {
      expect(ifapiModel(b.config, id).model).toBe("claude-haiku-5-5")
      expect(b.server().record("provider", id)!.data.model).toMatchObject({ model: "gpt-6-luna" })
    }

    update(a)
    const sinceA = a.server().requests.length
    await settle(a, b)
    expect(pushedKeys(a, sinceA)).toEqual([])
    expect(a.state.unlandable).toEqual({})
    for (const id of IFAPI_IDS) {
      expect(ifapiModel(a.config, id).model).toBe("claude-haiku-5-5")
    }

    const c = new Device("C", cloud)
    await c.sync()
    expect(c.state.unlandable).toEqual({})
    for (const id of IFAPI_IDS) {
      expect(ifapiModel(c.config, id).model).toBe("claude-haiku-5-5")
    }
  })
})

describe("models dropped from the lists (v148-to-v149)", () => {
  // The build before: none of these models read another way. The filter also drops v148's
  // IF API conversion, which no record here reaches.
  const before: SyncFormatContext = {
    ...DEFAULT_FORMAT_CONTEXT,
    conversions: READ_CONVERSIONS.filter(
      (conversion) => !(conversion.kind === "provider" && conversion.field === "model"),
    ),
  }

  // This build's schema no longer takes the removed models, so the build before is played
  // with models both builds list, each standing for one. Once the devices are in step, each
  // stand-in becomes its removed model wherever the build before kept it: in the cloud's
  // records, in each device's base and in the config its update migrates.
  const MOVES = [
    { id: "openai-default", standIn: "gpt-5.4-nano", removed: "gpt-5-mini", now: "gpt-6.1-terra" },
    {
      id: "together-mine",
      standIn: "zai-org/GLM-5.2",
      removed: "moonshotai/Kimi-K2.6",
      now: "moonshotai/Kimi-K3",
    },
    {
      id: "gemini-mine",
      standIn: "gemini-3.1-flash-lite",
      removed: "gemini-2.5-flash-lite-preview-06-17",
      now: "gemini-3.5-flash-lite",
    },
  ]

  function asWrittenBefore<T>(value: T): T {
    let json = JSON.stringify(value)
    for (const { standIn, removed } of MOVES) {
      json = json.replaceAll(`"${standIn}"`, `"${removed}"`)
    }
    return JSON.parse(json) as T
  }

  function keptAsRemoved(...devices: Device[]) {
    const server = devices[0]!.server()
    for (const { id } of MOVES) {
      const record = server.record("provider", id)!
      record.data = asWrittenBefore(record.data)
    }
    for (const device of devices) device.storedState = asWrittenBefore(device.storedState)
  }

  function providerModel(config: Config, id: string): { model: string } {
    return (findProvider(config, id) as unknown as { model: { model: string } }).model
  }

  function update(device: Device) {
    device.writeUnnoted((config) => migrateV148ToV149(asWrittenBefore(config)))
    device.restart()
  }

  it("moves every device off them, on a default provider and added ones, pushing nothing", async () => {
    const a = new Device("A", cloud, { context: before })
    const b = new Device("B", cloud, { context: before })
    await a.edit((config) => {
      providerModel(config, "openai-default").model = "gpt-5.4-nano"
      config.providersConfig.push(
        {
          ...structuredClone(DEFAULT_PROVIDER_CONFIG.togetherai),
          id: "together-mine",
          name: "My Together AI",
          model: { model: "zai-org/GLM-5.2", isCustomModel: false, customModel: null },
        },
        {
          ...structuredClone(DEFAULT_PROVIDER_CONFIG.google),
          id: "gemini-mine",
          name: "My Gemini",
          model: { model: "gemini-3.1-flash-lite", isCustomModel: false, customModel: null },
        },
      )
    })
    await settle(a, b)
    keptAsRemoved(a, b)
    for (const { id, removed } of MOVES) {
      expect(b.server().record("provider", id)!.data.model).toMatchObject({ model: removed })
    }

    update(b)
    const sinceB = b.server().requests.length
    await b.sync()

    expect(pushedKeys(b, sinceB)).toEqual([])
    // The cloud's removed models land as their replacements: as they are, this build's
    // schema would refuse them.
    expect(b.state.unlandable).toEqual({})
    for (const { id, removed, now } of MOVES) {
      expect(providerModel(b.config, id).model).toBe(now)
      expect(b.server().record("provider", id)!.data.model).toMatchObject({ model: removed })
    }

    update(a)
    const sinceA = a.server().requests.length
    await settle(a, b)
    expect(pushedKeys(a, sinceA)).toEqual([])
    expect(a.state.unlandable).toEqual({})
    for (const { id, now } of MOVES) {
      expect(providerModel(a.config, id).model).toBe(now)
    }

    const c = new Device("C", cloud)
    await c.sync()
    expect(c.state.unlandable).toEqual({})
    for (const { id, now } of MOVES) {
      expect(providerModel(c.config, id).model).toBe(now)
    }
  })
})

describe("one reasoning level per use of a Built-in AI model (v152-to-v153)", () => {
  // The build before: a model's level read as it is.
  const before: SyncFormatContext = {
    ...DEFAULT_FORMAT_CONTEXT,
    conversions: READ_CONVERSIONS.filter(
      (conversion) => !(conversion.kind === "builtin_ai_model" && conversion.field === "reasoning"),
    ),
  }

  // This build's schema no longer takes one level for the whole model, so the build before
  // is played with a record of levels standing for it. Once the devices are in step, the
  // stand-in becomes the one level wherever the build before kept it: in the cloud's
  // records, in each device's base and in the config its update migrates.
  const standIn = (level: string) => ({ "old-form": level })

  function asWrittenBefore<T>(value: T): T {
    return JSON.parse(JSON.stringify(value).replaceAll(/\{"old-form":("[a-z]+")\}/g, "$1")) as T
  }

  function keptAsOld(...devices: Device[]) {
    const record = devices[0]!.server().record("builtin_ai_model", "gpt-6.2-sol")!
    record.data = asWrittenBefore(record.data)
    for (const device of devices) device.storedState = asWrittenBefore(device.storedState)
  }

  function update(device: Device) {
    device.writeUnnoted((config) => migrateV152ToV153(asWrittenBefore(config)))
    device.restart()
  }

  const spread = (level: string) => ({
    pageTranslation: level,
    videoSubtitles: level,
    selectionTranslation: level,
    inputTranslation: level,
    noteSuggestion: level,
    chat: level,
    "default-dictionary": level,
    "default-sentence-analysis": level,
    "default-improve-writing": level,
  })

  it("gives every use the level picked for the model, on every device, pushing nothing", async () => {
    const a = new Device("A", cloud, { context: before })
    const b = new Device("B", cloud, { context: before })
    await a.edit((config) => {
      config.builtInAi.models = {
        "gpt-6.2-sol": { reasoning: standIn("high") },
      }
    })
    await settle(a, b)
    keptAsOld(a, b)
    expect(b.server().record("builtin_ai_model", "gpt-6.2-sol")!.data.reasoning).toBe("high")

    update(b)
    const sinceB = b.server().requests.length
    await b.sync()

    expect(pushedKeys(b, sinceB)).toEqual([])
    expect(b.state.unlandable).toEqual({})
    expect(b.config.builtInAi.models["gpt-6.2-sol"]?.reasoning).toEqual(spread("high"))

    update(a)
    const sinceA = a.server().requests.length
    await settle(a, b)
    expect(pushedKeys(a, sinceA)).toEqual([])
    expect(a.config.builtInAi.models["gpt-6.2-sol"]?.reasoning).toEqual(spread("high"))

    // A new install reads the cloud's one level the same way.
    const c = new Device("C", cloud)
    await c.sync()
    expect(c.state.unlandable).toEqual({})
    expect(c.config.builtInAi.models["gpt-6.2-sol"]?.reasoning).toEqual(spread("high"))

    // A level then picked for one use goes up, and lands on the other devices as it is.
    await b.edit((config) => {
      config.builtInAi.models["gpt-6.2-sol"]!.reasoning!.chat = "medium"
    })
    await settle(a, b, c)
    for (const device of [a, b, c]) {
      expect(device.config.builtInAi.models["gpt-6.2-sol"]?.reasoning).toEqual({
        ...spread("high"),
        chat: "medium",
      })
    }
  })

  it("reads a level a device not yet updated picks later as one for every use", async () => {
    const old = new Device("Old", cloud, { context: before })
    const updated = new Device("Updated", cloud)
    await settle(old, updated)

    await old.edit((config) => {
      config.builtInAi.models = {
        "gpt-6.2-sol": { reasoning: standIn("medium") },
      }
    })
    await old.sync()
    keptAsOld(old, updated)
    await updated.sync()

    expect(updated.state.unlandable).toEqual({})
    expect(updated.config.builtInAi.models["gpt-6.2-sol"]?.reasoning).toEqual(spread("medium"))
  })
})

describe("models dropped from the lists (v157-to-v158)", () => {
  // The build before: none of these models read another way. The filter also drops the
  // conversions v148 and v149 register, which no record here reaches.
  const before: SyncFormatContext = {
    ...DEFAULT_FORMAT_CONTEXT,
    conversions: READ_CONVERSIONS.filter(
      (conversion) => !(conversion.kind === "provider" && conversion.field === "model"),
    ),
  }

  // Once @read-frog/providers drops the removed models, this build's schema no longer takes
  // them, so the build before is played with models both builds list, each standing for one.
  // Once the devices are in step, each stand-in becomes its removed model wherever the build
  // before kept it: in the cloud's records, in each device's base and in the config its update
  // migrates.
  const MOVES = [
    {
      id: "together-mine",
      standIn: "zai-org/GLM-5.2",
      removed: "Qwen/Qwen3.7-Max",
      now: "Qwen/Qwen3.5-9B",
    },
    {
      id: "openrouter-mine",
      standIn: "openai/gpt-5.6-luna",
      removed: "x-ai/grok-4-fast:free",
      now: "google/gemma-4-31b-it:free",
    },
  ]

  function asWrittenBefore<T>(value: T): T {
    let json = JSON.stringify(value)
    for (const { standIn, removed } of MOVES) {
      json = json.replaceAll(`"${standIn}"`, `"${removed}"`)
    }
    return JSON.parse(json) as T
  }

  function keptAsRemoved(...devices: Device[]) {
    const server = devices[0]!.server()
    for (const { id } of MOVES) {
      const record = server.record("provider", id)!
      record.data = asWrittenBefore(record.data)
    }
    for (const device of devices) device.storedState = asWrittenBefore(device.storedState)
  }

  function providerModel(config: Config, id: string): { model: string } {
    return (findProvider(config, id) as unknown as { model: { model: string } }).model
  }

  function update(device: Device) {
    device.writeUnnoted((config) => migrateV157ToV158(asWrittenBefore(config)))
    device.restart()
  }

  it("moves every device off them onto each provider's default, pushing nothing", async () => {
    const a = new Device("A", cloud, { context: before })
    const b = new Device("B", cloud, { context: before })
    await a.edit((config) => {
      config.providersConfig.push(
        {
          ...structuredClone(DEFAULT_PROVIDER_CONFIG.togetherai),
          id: "together-mine",
          name: "My Together AI",
          model: { model: "zai-org/GLM-5.2", isCustomModel: false, customModel: null },
        },
        {
          ...structuredClone(DEFAULT_PROVIDER_CONFIG.openrouter),
          id: "openrouter-mine",
          name: "My OpenRouter",
          model: { model: "openai/gpt-5.6-luna", isCustomModel: false, customModel: null },
        },
      )
    })
    await settle(a, b)
    keptAsRemoved(a, b)
    for (const { id, removed } of MOVES) {
      expect(b.server().record("provider", id)!.data.model).toMatchObject({ model: removed })
    }

    update(b)
    const sinceB = b.server().requests.length
    await b.sync()

    expect(pushedKeys(b, sinceB)).toEqual([])
    expect(b.state.unlandable).toEqual({})
    for (const { id, removed, now } of MOVES) {
      expect(providerModel(b.config, id).model).toBe(now)
      expect(b.server().record("provider", id)!.data.model).toMatchObject({ model: removed })
    }

    update(a)
    const sinceA = a.server().requests.length
    await settle(a, b)
    expect(pushedKeys(a, sinceA)).toEqual([])
    expect(a.state.unlandable).toEqual({})
    for (const { id, now } of MOVES) {
      expect(providerModel(a.config, id).model).toBe(now)
    }

    const c = new Device("C", cloud)
    await c.sync()
    expect(c.state.unlandable).toEqual({})
    for (const { id, now } of MOVES) {
      expect(providerModel(c.config, id).model).toBe(now)
    }
  })
})

describe("models dropped from the lists (v159-to-v160)", () => {
  // The build before: none of these models read another way. The filter also drops the
  // conversions v148, v149 and v158 register, which no record here reaches.
  const before: SyncFormatContext = {
    ...DEFAULT_FORMAT_CONTEXT,
    conversions: READ_CONVERSIONS.filter(
      (conversion) => !(conversion.kind === "provider" && conversion.field === "model"),
    ),
  }

  // Once @read-frog/providers drops the removed models, this build's schema no longer takes
  // them, so the build before is played with models both builds list, each standing for one.
  // Once the devices are in step, each stand-in becomes its removed model wherever the build
  // before kept it: in the cloud's records, in each device's base and in the config its update
  // migrates.
  const MOVES = [
    {
      type: "openai",
      id: "openai-mine",
      standIn: "gpt-5.4-mini",
      removed: "gpt-4o-mini",
      now: "gpt-6-luna",
    },
    {
      type: "bedrock",
      id: "bedrock-mine",
      standIn: "us.anthropic.claude-opus-4-7",
      removed: "us.anthropic.claude-opus-4-1-20250805-v1:0",
      now: "us.anthropic.claude-opus-4-8",
    },
    {
      type: "openrouter",
      id: "openrouter-mine",
      standIn: "deepseek/deepseek-v4-flash",
      removed: "openai/gpt-4.1-mini",
      now: "openai/gpt-5.6-luna",
    },
    {
      type: "huggingface",
      id: "huggingface-mine",
      standIn: "deepseek-ai/DeepSeek-V3.1",
      removed: "deepseek-ai/DeepSeek-R1",
      now: "Qwen/Qwen3.5-9B",
    },
  ] as const

  function asWrittenBefore<T>(value: T): T {
    let json = JSON.stringify(value)
    for (const { standIn, removed } of MOVES) {
      json = json.replaceAll(`"${standIn}"`, `"${removed}"`)
    }
    return JSON.parse(json) as T
  }

  function keptAsRemoved(...devices: Device[]) {
    const server = devices[0]!.server()
    for (const { id } of MOVES) {
      const record = server.record("provider", id)!
      record.data = asWrittenBefore(record.data)
    }
    for (const device of devices) device.storedState = asWrittenBefore(device.storedState)
  }

  function providerModel(config: Config, id: string): { model: string } {
    return (findProvider(config, id) as unknown as { model: { model: string } }).model
  }

  function update(device: Device) {
    device.writeUnnoted((config) => migrateV159ToV160(asWrittenBefore(config)))
    device.restart()
  }

  it("moves every device off them onto their replacements, pushing nothing", async () => {
    const a = new Device("A", cloud, { context: before })
    const b = new Device("B", cloud, { context: before })
    await a.edit((config) => {
      config.providersConfig.push(
        ...MOVES.map(
          ({ type, id, standIn }) =>
            ({
              ...structuredClone(DEFAULT_PROVIDER_CONFIG[type]),
              id,
              name: `My ${type}`,
              model: { model: standIn, isCustomModel: false, customModel: null },
            }) as Config["providersConfig"][number],
        ),
      )
    })
    await settle(a, b)
    keptAsRemoved(a, b)
    for (const { id, removed } of MOVES) {
      expect(b.server().record("provider", id)!.data.model).toMatchObject({ model: removed })
    }

    update(b)
    const sinceB = b.server().requests.length
    await b.sync()

    expect(pushedKeys(b, sinceB)).toEqual([])
    expect(b.state.unlandable).toEqual({})
    for (const { id, removed, now } of MOVES) {
      expect(providerModel(b.config, id).model).toBe(now)
      expect(b.server().record("provider", id)!.data.model).toMatchObject({ model: removed })
    }

    update(a)
    const sinceA = a.server().requests.length
    await settle(a, b)
    expect(pushedKeys(a, sinceA)).toEqual([])
    expect(a.state.unlandable).toEqual({})
    for (const { id, now } of MOVES) {
      expect(providerModel(a.config, id).model).toBe(now)
    }

    const c = new Device("C", cloud)
    await c.sync()
    expect(c.state.unlandable).toEqual({})
    for (const { id, now } of MOVES) {
      expect(providerModel(c.config, id).model).toBe(now)
    }
  })
})

describe("models dropped from the lists (v164-to-v165)", () => {
  // The build before: none of these models read another way. The filter also drops the
  // conversions the earlier migrations register, which no record here reaches.
  const before: SyncFormatContext = {
    ...DEFAULT_FORMAT_CONTEXT,
    conversions: READ_CONVERSIONS.filter(
      (conversion) => !(conversion.kind === "provider" && conversion.field === "model"),
    ),
  }

  // This build's schema no longer takes the removed models, so the build before is played with
  // models both builds list, as for v160.
  const MOVES = [
    {
      type: "anthropic",
      id: "anthropic-mine",
      standIn: "claude-opus-5",
      removed: "claude-opus-4-5",
      now: "claude-opus-5-5",
    },
    {
      type: "alibaba",
      id: "alibaba-mine",
      standIn: "qwen3.7-max",
      removed: "qwen3.5-plus",
      now: "qwen3.7-plus",
    },
  ] as const

  function asWrittenBefore<T>(value: T): T {
    let json = JSON.stringify(value)
    for (const { standIn, removed } of MOVES) {
      json = json.replaceAll(`"${standIn}"`, `"${removed}"`)
    }
    return JSON.parse(json) as T
  }

  function providerModel(config: Config, id: string): { model: string } {
    return (findProvider(config, id) as unknown as { model: { model: string } }).model
  }

  function update(device: Device) {
    device.writeUnnoted((config) => {
      const stored = asWrittenBefore(config)
      expect(configSchema.safeParse(stored).success).toBe(false)
      const migrated = migrateV164ToV165(stored)
      expect(configSchema.safeParse(migrated).success).toBe(true)
      return migrated
    })
    device.restart()
  }

  it("moves every device off them onto their replacements, pushing nothing", async () => {
    const a = new Device("A", cloud, { context: before })
    const b = new Device("B", cloud, { context: before })
    await a.edit((config) => {
      config.providersConfig.push(
        ...MOVES.map(
          ({ type, id, standIn }) =>
            ({
              ...structuredClone(DEFAULT_PROVIDER_CONFIG[type]),
              id,
              name: `My ${type}`,
              model: { model: standIn, isCustomModel: false, customModel: null },
            }) as Config["providersConfig"][number],
        ),
      )
    })
    await settle(a, b)
    for (const { id } of MOVES) {
      const record = a.server().record("provider", id)!
      record.data = asWrittenBefore(record.data)
    }
    for (const device of [a, b]) device.storedState = asWrittenBefore(device.storedState)

    for (const device of [b, a]) {
      update(device)
      const since = device.server().requests.length
      await device.sync()
      expect(pushedKeys(device, since)).toEqual([])
      expect(device.state.unlandable).toEqual({})
    }
    const c = new Device("C", cloud)
    await c.sync()
    expect(c.state.unlandable).toEqual({})

    for (const { id, removed, now } of MOVES) {
      expect(a.server().record("provider", id)!.data.model).toMatchObject({ model: removed })
      for (const device of [a, b, c]) expect(providerModel(device.config, id).model).toBe(now)
    }
  })
})

describe("Tensdaq providers becoming Custom Chat Complete ones (v165-to-v166)", () => {
  // @read-frog/providers has no Tensdaq type any more, so no config here can hold one. The build
  // before is played with SiliconFlow in its config, which has the same fields and, as Tensdaq
  // did, takes only the models on its list. Its provider kind reads and writes each one as a
  // Tensdaq provider, so the cloud, the base and the pushes hold what that build made of it.
  const LISTED = "Qwen/Qwen3-Next-80B-A3B-Instruct"
  const STAND_INS = [
    { standIn: "siliconflow", real: "tensdaq" },
    { standIn: LISTED, real: "deepseek-v3.1" },
  ]

  function asTensdaq<T>(value: T): T {
    let json = JSON.stringify(value)
    for (const { standIn, real } of STAND_INS) {
      json = json.replaceAll(`"${standIn}"`, `"${real}"`)
    }
    return JSON.parse(json) as T
  }

  function asStandIn<T>(value: T): T {
    let json = JSON.stringify(value)
    for (const { standIn, real } of STAND_INS) {
      json = json.replaceAll(`"${real}"`, `"${standIn}"`)
    }
    return JSON.parse(json) as T
  }

  const providerKind = DEFAULT_FORMAT_CONTEXT.kinds.find((kind) => kind.kind === "provider")!
  const tensdaqKind: RecordKind = {
    ...providerKind,
    read: (config) =>
      new Map([...providerKind.read(config)].map(([id, fields]) => [id, asTensdaq(fields)])),
    knownFields: (fields) => providerKind.knownFields(asStandIn(fields)),
    fieldSets: () => {
      const sets = providerKind.fieldSets!()
      return { ...sets, tensdaq: sets.siliconflow! }
    },
    fieldSetOf: (fields) =>
      fields.provider === "tensdaq" ? "tensdaq" : providerKind.fieldSetOf!(fields),
    missingValue: (id, field, fields) => providerKind.missingValue!(id, field, asStandIn(fields)),
    write: (config, records, landingContext) =>
      providerKind.write(
        config,
        new Map([...records].map(([id, fields]) => [id, asStandIn(fields)])),
        landingContext,
      ),
  }
  const before: SyncFormatContext = {
    ...DEFAULT_FORMAT_CONTEXT,
    conversions: READ_CONVERSIONS.filter((conversion) => conversion.kind !== "provider"),
    kinds: DEFAULT_FORMAT_CONTEXT.kinds.map((kind) => (kind === providerKind ? tensdaqKind : kind)),
  }

  type StoredProvider = Config["providersConfig"][number]
  interface StoredModel {
    model: string
    isCustomModel: boolean
    customModel: string | null
  }

  function tensdaq(id: string, overrides: { model?: StoredModel; baseURL?: string } = {}) {
    return {
      ...structuredClone(DEFAULT_PROVIDER_CONFIG.siliconflow),
      id,
      name: `My ${id}`,
      baseURL: "https://tensdaq-api.x-aio.com/v1",
      model: { model: LISTED, isCustomModel: false, customModel: null },
      ...overrides,
    } as StoredProvider
  }

  function custom(customModel: string): StoredModel {
    return { model: "use-custom-model", isCustomModel: true, customModel }
  }

  async function setKey(device: Device, id: string, apiKey: string) {
    await device.edit((config) => {
      ;(findProvider(config, id) as { apiKey?: string }).apiKey = apiKey
    })
  }

  async function setModel(device: Device, id: string, model: StoredModel) {
    await device.edit((config) => {
      ;(findProvider(config, id) as unknown as { model: StoredModel }).model = model
    })
  }

  function update(device: Device) {
    device.writeUnnoted((config) => migrateV165ToV166(asTensdaq(config)))
    device.restart()
  }

  /** Two devices on the build before with these Tensdaq providers, each with a key of its own. */
  async function onTheBuildBefore(...providers: StoredProvider[]) {
    const a = new Device("A", cloud, { context: before })
    const b = new Device("B", cloud, { context: before })
    await a.edit((config) => {
      config.providersConfig.push(...providers)
    })
    await settle(a, b)
    for (const { id } of providers) {
      await setKey(a, id, `key of A for ${id}`)
      await setKey(b, id, `key of B for ${id}`)
      expect(a.server().record("provider", id)!.data.provider).toBe("tensdaq")
    }
    await settle(a, b)
    return { a, b }
  }

  it("moves every device over, pushing nothing and keeping each device's key", async () => {
    const MOVES = [
      {
        // Requests go by `isCustomModel`. The options page clears the typed model when it turns
        // that off, but the schema takes both.
        provider: tensdaq("listed", {
          model: { model: LISTED, isCustomModel: false, customModel: "typed-before" },
        }),
        now: { model: custom("deepseek-v3.1") },
      },
      {
        provider: tensdaq("typed", {
          model: { model: LISTED, isCustomModel: true, customModel: "typed" },
        }),
        now: { model: custom("typed") },
      },
      {
        provider: tensdaq("no-url", { baseURL: "" }),
        now: { model: custom("deepseek-v3.1") },
      },
    ]
    const { a, b } = await onTheBuildBefore(...MOVES.map(({ provider }) => provider))
    const inCloud = MOVES.map(({ provider }) =>
      structuredClone(a.server().record("provider", provider.id)),
    )

    update(b)
    const since = b.server().requests.length
    await b.sync()
    update(a)
    await settle(a, b)
    const c = new Device("C", cloud)
    await c.sync()

    expect(pushedKeys(a, since)).toEqual([])
    expect(MOVES.map(({ provider }) => a.server().record("provider", provider.id))).toEqual(inCloud)
    for (const device of [a, b, c]) {
      expect(device.state.unlandable).toEqual({})
      for (const { provider, now } of MOVES) {
        const moved = findProvider(device.config, provider.id)!
        expect(moved).toMatchObject({
          provider: "openai-compatible",
          name: provider.name,
          baseURL: "https://tensdaq-api.x-aio.com/v1",
          ...now,
        })
        expect(moved.apiKey).toBe(
          device === c ? undefined : `key of ${device.name} for ${provider.id}`,
        )
      }
    }
  })

  it("reads what a device not updated writes later", async () => {
    const { a, b } = await onTheBuildBefore(tensdaq("old"))
    update(b)
    await b.sync()

    await a.edit((config) => {
      config.providersConfig.push(tensdaq("new"))
    })
    await setModel(a, "old", { model: LISTED, isCustomModel: true, customModel: "typed-on-a" })
    await a.sync()
    const since = b.server().requests.length
    await b.sync()

    expect(pushedKeys(b, since)).toEqual([])
    expect(b.state.unlandable).toEqual({})
    expect(findProvider(b.config, "new")).toMatchObject({
      provider: "openai-compatible",
      model: custom("deepseek-v3.1"),
    })
    expect(findProvider(b.config, "old")).toMatchObject({
      provider: "openai-compatible",
      model: custom("typed-on-a"),
      apiKey: "key of B for old",
    })
  })

  it("leaves a device not updated its provider when an updated one changes the model", async () => {
    const { a, b } = await onTheBuildBefore(tensdaq("mine"))
    update(a)
    await setModel(a, "mine", custom("picked-on-a"))
    await settle(a, b)

    // The build before takes no model that is not on the list, so it holds the record back.
    expect(isLockedRecord(b.state, "provider/mine", before)).toBe(true)
    expect(findProvider(b.config, "mine")).toMatchObject({
      provider: "siliconflow",
      model: { model: LISTED, isCustomModel: false },
      apiKey: "key of B for mine",
    })

    update(b)
    const since = b.server().requests.length
    await b.sync()

    expect(pushedKeys(b, since)).toEqual([])
    expect(isLockedRecord(b.state, "provider/mine")).toBe(false)
    expect(findProvider(b.config, "mine")).toMatchObject({
      provider: "openai-compatible",
      model: custom("picked-on-a"),
      apiKey: "key of B for mine",
    })
  })

  it("reads a model a device not updated picked for a provider sent whole since", async () => {
    const { a, b } = await onTheBuildBefore(tensdaq("mine"))
    update(a)
    const removed = structuredClone(findProvider(a.config, "mine")!)
    await a.edit((config) => {
      config.providersConfig = config.providersConfig.filter(({ id }) => id !== "mine")
    })
    await a.sync()
    await a.edit((config) => {
      config.providersConfig.push(removed)
    })
    await a.sync()

    // B has not heard of either when its user changes the model.
    await setModel(b, "mine", { model: LISTED, isCustomModel: true, customModel: "typed-on-b" })
    await b.sync()
    expect(a.server().record("provider", "mine")!.data).toMatchObject({
      provider: "openai-compatible",
      model: { model: "deepseek-v3.1", isCustomModel: true, customModel: "typed-on-b" },
    })
    update(b)
    await settle(a, b)

    for (const device of [a, b]) {
      expect(device.state.unlandable).toEqual({})
      expect(findProvider(device.config, "mine")).toMatchObject({
        provider: "openai-compatible",
        model: custom("typed-on-b"),
        apiKey: `key of ${device.name} for mine`,
      })
    }
  })
})

describe("a built-in action's default model changing", () => {
  // SYNC.md, "Changing the default of a synced field": a new default with no
  // migration leaves the account where it is; a migration with its read
  // conversion moves every device of it.
  const OLD = DEFAULT_BUILT_IN_AI_PROVIDER_ID
  const NEW = "read-frog-ai:next-default-model"

  /** A build whose built-in actions start on `NEW`. */
  function newDefaultBuild(conversions: ReadConversion[] = []): SyncFormatContext {
    return {
      ...DEFAULT_FORMAT_CONTEXT,
      conversions: [...DEFAULT_FORMAT_CONTEXT.conversions, ...conversions],
      kinds: DEFAULT_FORMAT_CONTEXT.kinds.map((kind) =>
        kind.kind === "builtin_action"
          ? {
              ...kind,
              isDefault: (id, field, value) =>
                field === "providerId" ? value === NEW : kind.isDefault(id, field, value),
              defaultValue: (id, field) =>
                field === "providerId" ? NEW : kind.defaultValue(id, field),
              defaultFields: (id) => ({ ...kind.defaultFields(id), providerId: NEW }),
            }
          : kind,
      ),
    }
  }

  function freshInstall(): Config {
    const config = defaultConfig()
    for (const action of Object.values(config.selectionToolbar.builtInActions)) {
      action.providerId = NEW
    }
    return config
  }

  function moveOffOld(config: Config) {
    for (const action of Object.values(config.selectionToolbar.builtInActions)) {
      if (action.providerId === OLD) action.providerId = NEW
    }
  }

  const dictionaryModel = (device: Device) =>
    device.config.selectionToolbar.builtInActions.dictionary.providerId

  /**
   * A device installed before the change and a new install, both on the build
   * that changed the default with no migration.
   */
  async function changedWithoutMigration() {
    const a = new Device("A", cloud)
    await a.sync()
    const c = new Device("C", cloud, { config: freshInstall(), context: newDefaultBuild() })
    await c.sync()
    expect(dictionaryModel(c)).toBe(NEW)
    a.restart(newDefaultBuild())
    await settle(a, c)
    return { a, c }
  }

  it("keeps the account on the old model when the default changes with no migration", async () => {
    const { a, c } = await changedWithoutMigration()

    expect(
      a.server().record("builtin_action", BUILT_IN_DICTIONARY_ACTION_ID)!.data.providerId,
    ).toBe(OLD)
    for (const device of [a, c]) expect(dictionaryModel(device)).toBe(OLD)
    const later = new Device("D", cloud, { config: freshInstall(), context: newDefaultBuild() })
    await later.sync()
    expect(dictionaryModel(later)).toBe(OLD)
  })

  for (const withReleasedAt of [false, true]) {
    it(`moves every device with a migration and a read conversion ${withReleasedAt ? "with" : "without"} releasedAt, though the cloud holds the old model`, async () => {
      const { a, c } = await changedWithoutMigration()
      const releasedAt = clock.now()
      clock.advance(60_000)
      const migrated = newDefaultBuild([
        {
          kind: "builtin_action",
          field: "providerId",
          ...(withReleasedAt ? { releasedAt } : {}),
          convert: (value) => (value === OLD ? NEW : value),
        },
      ])

      a.writeUnnoted(moveOffOld)
      a.restart(migrated)
      const since = a.server().requests.length
      await settle(a, c)
      expect(pushedKeys(a, since)).toEqual([])
      expect(dictionaryModel(a)).toBe(NEW)
      // Not updated yet: keeps the old model until it is.
      expect(dictionaryModel(c)).toBe(OLD)

      c.writeUnnoted(moveOffOld)
      c.restart(migrated)
      await settle(a, c)
      const later = new Device("D", cloud, { config: freshInstall(), context: migrated })
      await later.sync()

      expect(pushedKeys(a, since)).toEqual([])
      for (const device of [a, c, later]) expect(dictionaryModel(device)).toBe(NEW)
    })
  }
})

describe("deletes from elsewhere", () => {
  const DAY = 24 * 60 * 60 * 1000

  function actionIds(config: Device["config"]) {
    return config.selectionToolbar.customActions.map((action) => action.id).sort()
  }

  function deleteActions(device: Device, ids: string[]) {
    return device.edit((config) => {
      config.selectionToolbar.customActions = config.selectionToolbar.customActions.filter(
        (action) => !ids.includes(action.id),
      )
    })
  }

  // An older copy (Google Drive's, say) puts it back as no change of the
  // user's, dated to before the delete.
  it("deletes again a record an older copy put back", async () => {
    const a = new Device("A", cloud)
    const b = new Device("B", cloud)
    await withAction(a, "x", "Explain")
    await settle(a, b)
    clock.advance(DAY)
    await deleteActions(a, ["x"])
    await settle(a, b)
    expect(actionIds(b.config)).toEqual([])

    clock.advance(DAY)
    b.writeUnnoted((config) => {
      config.selectionToolbar.customActions.push(customAction("x", "Explain"))
    })
    await b.turnBetaOn()
    expect(actionIds(b.config)).toEqual([])
    await settle(b, a)

    for (const device of [a, b]) expect(actionIds(device.config)).toEqual([])
    expect(a.server().record("ai_action", "x")!.deletedAt).toBeDefined()
  })

  // Reset to the defaults with Beta off (or an import, a backup put back):
  // the provider is back as it was installed, which nothing noted.
  it("brings back everywhere a default provider back at its defaults over its delete", async () => {
    const a = new Device("A", cloud)
    const b = new Device("B", cloud)
    await settle(a, b)
    const withoutDeepseek = (config: Device["config"]) => {
      config.providersConfig = config.providersConfig.filter((p) => p.id !== "deepseek-default")
    }
    await b.edit(withoutDeepseek)
    await settle(b, a)
    expect(findProvider(a.config, "deepseek-default")).toBeUndefined()

    clock.advance(DAY)
    a.writeUnnoted(() => defaultConfig(), { touch: true })
    await a.turnBetaOn()
    await settle(a, b)
    // A change from elsewhere comes with a pull that lands every record.
    await b.edit((config) => {
      findProvider(config, "openai-default")!.name = "Work"
    })
    await settle(b, a)

    for (const device of [a, b])
      expect(findProvider(device.config, "deepseek-default")).toBeDefined()
    expect(a.server().record("provider", "deepseek-default")!.deletedAt).toBeUndefined()
  })

  it("deletes again a default provider an older copy put back at its defaults", async () => {
    const a = new Device("A", cloud)
    const b = new Device("B", cloud)
    await settle(a, b)
    clock.advance(DAY)
    await b.edit((config) => {
      config.providersConfig = config.providersConfig.filter((p) => p.id !== "deepseek-default")
    })
    await settle(b, a)

    a.writeUnnoted(() => defaultConfig())
    await a.turnBetaOn()
    expect(findProvider(a.config, "deepseek-default")).toBeUndefined()
    await settle(a, b)

    for (const device of [a, b])
      expect(findProvider(device.config, "deepseek-default")).toBeUndefined()
  })

  // A newer build adds a default provider, which a device on it deletes
  // before A updates. A's update puts it in at its defaults (a migration,
  // which nothing notes), after the user changed something else there.
  it("keeps another device's delete of a default provider an update adds", async () => {
    const isNew = (id: string) => id === "deepseek-default"
    const beforeIt: SyncFormatContext = {
      ...DEFAULT_FORMAT_CONTEXT,
      kinds: DEFAULT_FORMAT_CONTEXT.kinds.map((kind) =>
        kind.kind === "provider"
          ? {
              ...kind,
              isFixed: (id: string) => !isNew(id) && kind.isFixed(id),
              fixedIds: () => kind.fixedIds().filter((id) => !isNew(id)),
            }
          : kind,
      ),
    }
    const lacking = defaultConfig()
    lacking.providersConfig = lacking.providersConfig.filter((p) => !isNew(p.id))
    const a = new Device("A", cloud, { config: lacking, context: beforeIt })
    const b = new Device("B", cloud)
    await settle(a, b)
    await b.edit((config) => {
      config.providersConfig = config.providersConfig.filter((p) => !isNew(p.id))
    })
    await settle(b, a)
    clock.advance(DAY)
    await a.edit((config) => {
      findProvider(config, "openai-default")!.name = "Work"
    })
    await settle(a, b)

    a.restart(DEFAULT_FORMAT_CONTEXT)
    a.writeUnnoted((config) => {
      config.providersConfig.push(findProvider(defaultConfig(), "deepseek-default")!)
    })
    await settle(a, b)

    for (const device of [a, b])
      expect(findProvider(device.config, "deepseek-default")).toBeUndefined()
    expect(a.server().record("provider", "deepseek-default")!.deletedAt).toBeDefined()
  })

  it("lands a pulled delete at once, keeping what the device had in the backups first", async () => {
    const a = new Device("A", cloud)
    const b = new Device("B", cloud)
    const made = ["x0", "x1", "x2", "x3", "x4", "x5"]
    for (const id of made) await withAction(a, id)
    await withAction(a, "kept")
    await settle(a, b)
    // One from before B first connected.
    const backupsBefore = b.backups.length

    await a.edit((config) => {
      config.selectionToolbar.customActions = config.selectionToolbar.customActions.filter(
        (action) => action.id === "kept",
      )
      findAction(config, "kept")!.name = "Kept, renamed"
    })
    await a.sync()
    await b.sync()

    expect(actionIds(b.config)).toEqual(["kept"])
    expect(findAction(b.config, "kept")!.name).toBe("Kept, renamed")
    expect(b.backups).toHaveLength(backupsBefore + 1)
    expect(actionIds(b.backups.at(-1)!)).toEqual(["kept", ...made])
  })

  it("follows deletes made one at a time while it was off", async () => {
    const a = new Device("A", cloud)
    const b = new Device("B", cloud)
    for (const id of ["x0", "x1", "x2", "x3", "x4", "x5"]) await withAction(a, id)
    await settle(a, b)

    // B is off; on A, one action goes each day, synced each time.
    for (const id of ["x0", "x1", "x2", "x3", "x4"]) {
      clock.advance(DAY)
      await deleteActions(a, [id])
      await a.sync()
    }
    clock.advance(DAY)
    await b.sync()

    expect(actionIds(b.config)).toEqual(["x5"])
    expect(actionIds(a.config)).toEqual(["x5"])
    expect(actionIds(b.backups.at(-1)!)).toHaveLength(6)
  })

  it("brings deleted records back everywhere, each device's key too, when one writes back its config from before", async () => {
    const a = new Device("A", cloud)
    const b = new Device("B", cloud)
    await a.edit((config) => {
      for (const id of ["p", "q", "r"]) config.selectionToolbar.customActions.push(customAction(id))
      config.providersConfig.push(compatibleProvider("gateway", "Gateway", "sk-on-a"))
    })
    await settle(a, b)
    // Each device has its own key: keys never sync.
    b.writeUnnoted((config) => {
      findProvider(config, "gateway")!.apiKey = "sk-on-b"
    })
    const before = structuredClone(a.config)

    clock.advance(60_000)
    await a.edit((config) => {
      config.selectionToolbar.customActions = []
      config.providersConfig = config.providersConfig.filter((p) => p.id !== "gateway")
    })
    await settle(a, b)
    expect(actionIds(b.config)).toEqual([])
    expect(findProvider(b.config, "gateway")).toBeUndefined()
    expect(b.state.keyStash.gateway?.apiKey).toBe("sk-on-b")
    expect(findProvider(b.backups.at(-1)!, "gateway")?.apiKey).toBe("sk-on-b")

    // A puts back the config it had, as restoring a backup does.
    clock.advance(60_000)
    await a.edit(() => structuredClone(before))
    await settle(a, b)

    for (const device of [a, b]) {
      expect(actionIds(device.config)).toEqual(["p", "q", "r"])
    }
    expect(findProvider(a.config, "gateway")?.apiKey).toBe("sk-on-a")
    expect(findProvider(b.config, "gateway")?.apiKey).toBe("sk-on-b")
    expect(b.state.keyStash).toEqual({})
  })

  // The landing that brings the provider back is worked out again, or cut
  // short and landed again at the next start: the key it took from the stash
  // is still there for it.
  const interruptions = [
    {
      name: "a setting saved meanwhile",
      async sync(device: Device) {
        device.duringNextLanding = () => {
          device.writeUnnoted(
            (config) => {
              config.sideContent.width = 500
            },
            { touch: true },
          )
        }
        await device.sync()
      },
    },
    {
      name: "the background stopped",
      async sync(device: Device) {
        device.killAtNextLanding = true
        await device.sync()
        device.restart()
        await device.sync()
      },
    },
  ]
  for (const interruption of interruptions) {
    it(`brings a provider back with this device's key through a landing done again (${interruption.name})`, async () => {
      const a = new Device("A", cloud)
      const b = new Device("B", cloud)
      await a.edit((config) => {
        config.providersConfig.push(compatibleProvider("gateway", "Gateway", "sk-on-a"))
      })
      await settle(a, b)
      b.writeUnnoted((config) => {
        findProvider(config, "gateway")!.apiKey = "sk-on-b"
      })
      const before = structuredClone(a.config)
      clock.advance(60_000)
      await a.edit((config) => {
        config.providersConfig = config.providersConfig.filter((p) => p.id !== "gateway")
      })
      await settle(a, b)
      expect(b.state.keyStash.gateway?.apiKey).toBe("sk-on-b")
      clock.advance(60_000)
      await a.edit(() => structuredClone(before))
      await a.sync()

      await interruption.sync(b)
      await settle(a, b)

      expect(findProvider(b.config, "gateway")?.apiKey).toBe("sk-on-b")
      expect(b.state.keyStash).toEqual({})
    })
  }

  it("brings a default provider back with this device's key through a switch done again", async () => {
    const device = new Device("D", cloud, { userId: "alice" })
    const alicesOther = new Device("Alice's laptop", cloud, { userId: "alice" })
    device.writeUnnoted((config) => {
      findProvider(config, "openai-default")!.apiKey = "sk-openai-d"
    })
    await settle(device, alicesOther)
    await alicesOther.edit((config) => {
      config.providersConfig = config.providersConfig.filter((p) => p.id !== "openai-default")
    })
    await settle(alicesOther, device)
    expect(findProvider(device.config, "openai-default")).toBeUndefined()
    expect(device.state.keyStash["openai-default"]?.apiKey).toBe("sk-openai-d")

    // The switch to Bob brings every default provider back; a setting saved
    // meanwhile makes it work the switch out again.
    device.duringNextLanding = () => {
      device.writeUnnoted(
        (config) => {
          config.sideContent.width = 500
        },
        { touch: true },
      )
    }
    device.account = accountOf("bob")
    await device.sync()

    expect(findProvider(device.config, "openai-default")?.apiKey).toBe("sk-openai-d")
    expect(device.state.keyStash).toEqual({})
  })

  it("keeps one backup when a landing that deletes is cut short and done again", async () => {
    const a = new Device("A", cloud)
    const b = new Device("B", cloud)
    await withAction(a, "x")
    await withAction(a, "y")
    await settle(a, b)
    await deleteActions(a, ["x"])
    await a.sync()
    const backupsBefore = b.backups.length

    b.killAtNextLanding = true
    await b.sync()
    // Stopped before the config was written, and after the backup was.
    expect(b.state.landing).toBe(true)
    expect(actionIds(b.config)).toEqual(["x", "y"])
    expect(b.backups).toHaveLength(backupsBefore + 1)

    b.restart()
    expect((await b.sync()).status).toBe("synced")
    expect(actionIds(b.config)).toEqual(["y"])
    expect(b.backups).toHaveLength(backupsBefore + 1)
    expect(actionIds(b.backups.at(-1)!)).toEqual(["x", "y"])
  })

  it("keeps no backup when a delete only puts a built-in action back to its defaults", async () => {
    const a = new Device("A", cloud)
    const b = new Device("B", cloud)
    await a.edit((config) => {
      config.selectionToolbar.builtInActions.dictionary.enabled = false
    })
    await settle(a, b)
    expect(b.config.selectionToolbar.builtInActions.dictionary.enabled).toBe(false)
    const backupsBefore = b.backups.length

    // A device of another build deletes the record in the cloud.
    b.server().seed({
      kind: "builtin_action",
      id: BUILT_IN_DICTIONARY_ACTION_ID,
      data: {},
      fieldTimes: {},
      minFormat: 1,
      deletedAt: new Date(clock.now()).toISOString(),
    })
    await b.sync()

    expect(b.config.selectionToolbar.builtInActions.dictionary.enabled).toBe(
      defaultConfig().selectionToolbar.builtInActions.dictionary.enabled,
    )
    expect(b.backups).toHaveLength(backupsBefore)
  })
})

/** The changes each push carried for one record, in order, from the request at `since` on. */
function pushedChanges(device: Device, kind: string, id: string, since = 0) {
  return device
    .server()
    .requests.slice(since)
    .flatMap((request) =>
      request.op === "push"
        ? (
            request.input as {
              changes: Array<{
                kind: string
                id: string
                baseRev?: number
                fields?: Record<string, { editedAt: string; minFormat?: number }>
              }>
            }
          ).changes.filter((change) => change.kind === kind && change.id === id)
        : [],
    )
}

describe("changes the cloud would not read", () => {
  /** A number inside `depth` arrays, one in another. */
  function nested(depth: number): unknown {
    let value: unknown = 1
    for (let level = 0; level < depth; level++) value = [value]
    return value
  }

  it("parks them, pushes the rest, and pushes one once it is put right", async () => {
    const a = new Device("A", cloud)
    const b = new Device("B", cloud)
    const longId = "x".repeat(129)
    await a.edit((config) => {
      config.selectionToolbar.customActions.push(
        customAction("fine", "Fine"),
        customAction(longId, "Long id"),
      )
      config.providersConfig.push(compatibleProvider("deep", "Deep"))
      // 65 deep: the options object, and 64 arrays in it.
      findProvider(config, "deep")!.providerOptions = { nested: nested(64) }
    })

    expect((await a.sync()).status).toBe("synced")
    expect(a.server().record("ai_action", "fine")).toBeDefined()
    expect(a.server().record("ai_action", longId)).toBeUndefined()
    expect(a.server().record("provider", "deep")).toBeUndefined()
    expect(a.state.parked[`ai_action/${longId}`]?.reason).toBe("invalid")
    expect(a.state.parked["provider/deep"]?.reason).toBe("invalid")
    await b.sync()
    expect(findAction(b.config, "fine")).toBeDefined()

    await a.edit((config) => {
      findProvider(config, "deep")!.providerOptions = { nested: nested(2) }
    })
    await settle(a, b)
    expect(a.state.parked["provider/deep"]).toBeUndefined()
    expect(findProvider(b.config, "deep")?.providerOptions).toEqual({ nested: nested(2) })
    expect(findAction(b.config, longId)).toBeUndefined()
  })

  it("pushes a value with a key left undefined once, as the cloud keeps it", async () => {
    const a = new Device("A", cloud)
    await a.edit((config) => {
      config.providersConfig.push(compatibleProvider("gateway", "Gateway"))
      findProvider(config, "gateway")!.providerOptions = { reasoning: "low", effort: undefined }
    })
    expect(Object.keys(findProvider(a.config, "gateway")!.providerOptions!)).toContain("effort")

    await a.sync()
    expect(a.state.parked).toEqual({})
    expect(a.server().record("provider", "gateway")!.data.providerOptions).toEqual({
      reasoning: "low",
    })
    const since = a.server().requests.length
    await a.sync()
    expect(pushedKeys(a, since)).toEqual([])
  })
})

describe("records the cloud lost", () => {
  // A record a full pull has in neither list was lost by the cloud (its
  // database restored to an earlier time, say), not deleted: a deletion leaves
  // a marker for good. Here another device takes the revision up first, then
  // the cloud loses the record, and A's next pull is a full one without it.

  async function twoDevices() {
    const a = new Device("A", cloud)
    const b = new Device("B", cloud)
    await withAction(a, "x", "Explain")
    await withAction(a, "y", "Translate")
    await settle(a, b)
    return { a, b, server: a.server() }
  }

  async function moveTheRevisionOn(b: Device) {
    await b.edit((config) => {
      findAction(config, "y")!.name = "Translate, renamed on B"
    })
    await b.sync()
  }

  it("pushes a record the cloud lost whole again, deleting nothing here", async () => {
    const { a, b, server } = await twoDevices()
    const backups = a.backups.length
    await moveTheRevisionOn(b)
    server.lose("ai_action", "x")

    const since = server.requests.length
    expect((await a.sync()).status).toBe("synced")
    expect(findAction(a.config, "x")!.name).toBe("Explain")
    expect(findAction(a.config, "y")!.name).toBe("Translate, renamed on B")
    const pushed = pushedChanges(a, "ai_action", "x", since)
    expect(pushed).toHaveLength(1)
    expect(pushed[0]!.baseRev).toBeUndefined()
    expect(Object.keys(pushed[0]!.fields ?? {})).toEqual(expect.arrayContaining(["name", "prompt"]))
    expect(server.record("ai_action", "x")!.data.name).toBe("Explain")
    // No backup: nothing left the config.
    expect(a.backups).toHaveLength(backups)

    await settle(a, b)
    expect(findAction(b.config, "x")!.name).toBe("Explain")
    expect(a.state.pending).toEqual({})
  })

  it("drops the base of a deleted record whose marker the cloud lost, and pushes nothing", async () => {
    const { a, b, server } = await twoDevices()
    await a.edit((config) => {
      config.selectionToolbar.customActions = config.selectionToolbar.customActions.filter(
        (action) => action.id !== "x",
      )
    })
    await settle(a, b)
    expect(a.state.base["ai_action/x"]).toMatchObject({ deleted: true })
    await moveTheRevisionOn(b)
    server.lose("ai_action", "x")

    const since = server.requests.length
    expect((await a.sync()).status).toBe("synced")
    expect(a.state.base["ai_action/x"]).toBeUndefined()
    expect(pushedKeys(a, since)).toEqual([])
    expect(findAction(a.config, "x")).toBeUndefined()
    expect(server.record("ai_action", "x")).toBeUndefined()
  })

  it("keeps a locked record the cloud lost as it is, and pushes nothing of it", async () => {
    const { a, b, server } = await twoDevices()
    // A newer build changes "x" in a way this one would misread.
    const stored = server.record("ai_action", "x")!
    server.rev += 1
    Object.assign(stored, {
      minFormat: CONFIG_SYNC_FORMAT + 1,
      rev: server.rev,
      data: { ...stored.data, name: "Needs a newer build" },
    })
    await a.sync()
    expect(isLockedRecord(a.state, "ai_action/x")).toBe(true)
    const base = structuredClone(a.state.base["ai_action/x"])
    await moveTheRevisionOn(b)
    server.lose("ai_action", "x")

    const since = server.requests.length
    expect((await a.sync()).status).toBe("synced")
    expect(a.state.base["ai_action/x"]).toEqual(base)
    expect(isLockedRecord(a.state, "ai_action/x")).toBe(true)
    expect(findAction(a.config, "x")!.name).toBe("Explain")
    expect(pushedKeys(a, since)).toEqual([])
    expect(server.record("ai_action", "x")).toBeUndefined()
  })

  it("sends a delete made during the pull without a base, which leaves a marker", async () => {
    const { a, b, server } = await twoDevices()
    await moveTheRevisionOn(b)
    server.lose("ai_action", "x")

    // A's user deletes "x" while the pull that would bring it back is on its way.
    a.duringNextPull = () =>
      a.edit((config) => {
        config.selectionToolbar.customActions = config.selectionToolbar.customActions.filter(
          (action) => action.id !== "x",
        )
      })
    const since = server.requests.length
    expect((await a.sync()).status).toBe("synced")
    const sent = pushedChanges(a, "ai_action", "x", since)
    expect(sent).toHaveLength(1)
    expect(sent[0]).toMatchObject({ op: "delete" })
    expect(sent[0]!.baseRev).toBeUndefined()
    expect(server.record("ai_action", "x")!.deletedAt).toBeDefined()

    await settle(b, a)
    expect(findAction(b.config, "x")).toBeUndefined()
    expect(findAction(a.config, "x")).toBeUndefined()
  })
})

describe("a clock running behind", () => {
  const HOUR = 60 * 60 * 1000

  async function setUp() {
    const onTime = new Device("On time", cloud)
    const behind = new Device("Behind", cloud, { clockOffset: -HOUR })
    await withAction(onTime, "x", "Explain")
    await settle(onTime, behind)
    return { onTime, behind }
  }

  function rename(device: Device, name: string) {
    return device.edit((config) => {
      findAction(config, "x")!.name = name
    })
  }

  it("still gets a change in, made after the one the device was shown", async () => {
    const { onTime, behind } = await setUp()
    await rename(behind, "Renamed behind")
    await settle(behind, onTime)

    expect(onTime.server().record("ai_action", "x")!.data.name).toBe("Renamed behind")
    expect(findAction(onTime.config, "x")!.name).toBe("Renamed behind")
    expect(findAction(behind.config, "x")!.name).toBe("Renamed behind")
  })

  it("gets the second of two changes in when the first push's answer was lost", async () => {
    const { onTime, behind } = await setUp()
    await rename(behind, "First")
    behind.server().loseNextPushResponse = true
    expect((await behind.sync()).status).toBe("failed")
    // The cloud took it; the device never heard.
    expect(behind.server().record("ai_action", "x")!.data.name).toBe("First")

    await rename(behind, "Second")
    await settle(behind, onTime)

    expect(findAction(behind.config, "x")!.name).toBe("Second")
    expect(findAction(onTime.config, "x")!.name).toBe("Second")
  })

  it("sends a change again with the time it gave the first time", async () => {
    const { behind } = await setUp()
    const since = behind.server().requests.length
    await rename(behind, "Renamed behind")
    behind.server().loseNextPushResponse = true
    await behind.sync()
    clock.advance(60_000)
    await behind.sync()

    const times = pushedChanges(behind, "ai_action", "x", since).map(
      (change) => change.fields?.name?.editedAt,
    )
    expect(times).toHaveLength(2)
    expect(times[1]).toBe(times[0])
  })
})

describe("records made again", () => {
  it("makes a record from what the device has, when its user made it again after the deletion landed", async () => {
    const a = new Device("A", cloud)
    const b = new Device("B", cloud)
    const c = new Device("C", cloud)
    await a.edit((config) => {
      config.selectionToolbar.customActions.push(
        customAction("x", "Explain", { layout: "Old layout" }),
      )
    })
    await settle(a, b, c)
    await a.edit((config) => {
      config.selectionToolbar.customActions = []
    })
    await a.sync()
    await b.sync()
    expect(findAction(b.config, "x")).toBeUndefined()
    const marker = b.server().record("ai_action", "x")!

    // An import, say: the same action, without the layout.
    await b.edit((config) => {
      config.selectionToolbar.customActions.push(
        customAction("x", "Explain again", { layout: undefined }),
      )
    })
    await settle(b, c, a)

    expect(pushedChanges(b, "ai_action", "x").at(-1)!.baseRev).toBe(marker.rev)
    expect(b.server().record("ai_action", "x")!.data.layout).toBeUndefined()
    for (const device of [a, b, c]) {
      expect(findAction(device.config, "x")!.name).toBe("Explain again")
      expect(findAction(device.config, "x")!.layout).toBeUndefined()
    }
  })

  it("gets a change in after the answer to a record made again was lost, on a clock running behind", async () => {
    const minute = 60_000
    const a = new Device("A", cloud)
    // B's clock runs ten minutes behind the cloud's.
    const b = new Device("B", cloud, { clockOffset: -10 * minute })
    await withAction(a, "x", "Explain")
    await settle(a, b)
    await a.edit((config) => {
      findAction(config, "x")!.name = "Named on A"
    })
    await a.sync()
    clock.advance(2 * minute)
    await a.edit((config) => {
      config.selectionToolbar.customActions = []
    })
    await a.sync()
    await b.sync()
    expect(findAction(b.config, "x")).toBeUndefined()

    // Two minutes on, B's user makes it again, and the push's answer is lost.
    clock.advance(2 * minute)
    await b.edit((config) => {
      config.selectionToolbar.customActions.push(customAction("x", "Made again on B"))
    })
    const server = b.server()
    server.loseNextPushResponse = true
    expect((await b.sync()).status).toBe("failed")
    expect(server.record("ai_action", "x")!.data.name).toBe("Made again on B")

    // A minute later they rename it. It goes again, and later than what the
    // first push left in the cloud: its fields went with times past the
    // deletion, as no field of the deleted record has a later one.
    clock.advance(minute)
    await b.edit((config) => {
      findAction(config, "x")!.name = "Renamed on B"
    })
    expect((await b.sync()).status).toBe("synced")
    expect(server.record("ai_action", "x")!.data.name).toBe("Renamed on B")
    await settle(b, a)
    expect(findAction(a.config, "x")!.name).toBe("Renamed on B")
  })

  it("gives a record made again while nothing noted it times past its deletion", async () => {
    const minute = 60_000
    const a = new Device("A", cloud)
    const b = new Device("B", cloud, { clockOffset: -10 * minute })
    await withAction(a, "x", "Explain")
    await settle(a, b)
    await a.edit((config) => {
      config.selectionToolbar.customActions = []
    })
    await settle(a, b)
    const deletedAt = Date.parse(b.server().record("ai_action", "x")!.deletedAt!)

    // With Beta off on B, its user makes it again; the next sync counts it.
    b.writeUnnoted(
      (config) => {
        config.selectionToolbar.customActions.push(customAction("x", "Made again on B"))
      },
      { touch: true },
    )
    const since = b.server().requests.length
    await b.sync()

    const sent = pushedChanges(b, "ai_action", "x", since).at(-1)!
    const times = Object.values(sent.fields ?? {}).map((field) => Date.parse(field.editedAt))
    expect(times.length).toBeGreaterThan(0)
    for (const time of times) expect(time).toBeGreaterThan(deletedAt)
    expect(b.server().record("ai_action", "x")!.data.name).toBe("Made again on B")
  })

  it("merges a record changed before its deletion came into what it held", async () => {
    const a = new Device("A", cloud)
    const b = new Device("B", cloud)
    const c = new Device("C", cloud)
    await withAction(a, "x", "Explain")
    await settle(a, b, c)
    // C gives it a layout B does not hear of; then A deletes it.
    await c.edit((config) => {
      findAction(config, "x")!.layout = "From C"
    })
    await c.sync()
    await a.sync()
    await a.edit((config) => {
      config.selectionToolbar.customActions = []
    })
    await a.sync()

    // B's user renames it while the pull that brings the deletion is on its way.
    b.duringNextPull = () =>
      b.edit((config) => {
        findAction(config, "x")!.name = "Changed on B"
      })
    await b.sync()
    await settle(b, a, c)

    expect(pushedChanges(b, "ai_action", "x").at(-1)!.baseRev).toBeUndefined()
    for (const device of [a, b, c]) {
      expect(findAction(device.config, "x")!.name).toBe("Changed on B")
      expect(findAction(device.config, "x")!.layout).toBe("From C")
    }
  })
})

describe("a parked record and later changes from elsewhere", () => {
  const TOO_LARGE = "x".repeat(300_000)
  const SHORT = "You are a dictionary."

  async function setUp() {
    const a = new Device("A", cloud)
    const b = new Device("B", cloud)
    await withAction(a, "explain", "Explain")
    await settle(a, b)
    return { a, b }
  }

  function setPrompt(device: Device, prompt: string) {
    return device.edit((config) => {
      findAction(config, "explain")!.systemPrompt = prompt
    })
  }

  it("takes a later change from elsewhere over a parked one, and parks it no more", async () => {
    const { a, b } = await setUp()
    await setPrompt(b, TOO_LARGE)
    await b.sync()
    expect(b.state.parked["ai_action/explain"]?.reason).toBe("too_large")

    clock.advance(60_000)
    await setPrompt(a, SHORT)
    await a.sync()
    const cloudBefore = structuredClone(b.server().record("ai_action", "explain"))
    const since = b.server().requests.length
    await b.sync()

    expect(findAction(b.config, "explain")!.systemPrompt).toBe(SHORT)
    expect(b.state.pending["ai_action/explain"]).toBeUndefined()
    expect(b.state.parked["ai_action/explain"]).toBeUndefined()
    expect(pushedKeys(b, since)).toEqual([])
    expect(b.server().record("ai_action", "explain")).toEqual(cloudBefore)
  })

  it("pushes what is left of a parked record once a later change from elsewhere brings it under the limit", async () => {
    const { a, b } = await setUp()
    await b.edit((config) => {
      const action = findAction(config, "explain")!
      action.systemPrompt = TOO_LARGE
      action.name = "Explain, named on B"
    })
    await b.sync()
    expect(b.state.parked["ai_action/explain"]?.reason).toBe("too_large")

    clock.advance(60_000)
    await setPrompt(a, SHORT)
    await a.sync()
    await b.sync()

    expect(findAction(b.config, "explain")!.systemPrompt).toBe(SHORT)
    expect(findAction(b.config, "explain")!.name).toBe("Explain, named on B")
    expect(b.state.parked["ai_action/explain"]).toBeUndefined()
    expect(b.state.pending["ai_action/explain"]).toBeUndefined()
    await a.sync()
    expect(findAction(a.config, "explain")!.name).toBe("Explain, named on B")
    expect(findAction(a.config, "explain")!.systemPrompt).toBe(SHORT)
  })

  it("parks no record that has nothing left to push", async () => {
    const { b } = await setUp()
    const before = findAction(b.config, "explain")!.systemPrompt
    await setPrompt(b, TOO_LARGE)
    await b.sync()
    expect(b.state.parked["ai_action/explain"]?.reason).toBe("too_large")

    // Undone where nothing notes it (with Beta off for a while, say).
    b.writeUnnoted(
      (config) => {
        findAction(config, "explain")!.systemPrompt = before
      },
      { touch: true },
    )
    await b.sync()

    expect(b.state.pending["ai_action/explain"]).toBeUndefined()
    expect(b.state.parked["ai_action/explain"]).toBeUndefined()
  })

  it("keeps a parked change made after the one from elsewhere, parked", async () => {
    const { a, b } = await setUp()
    await setPrompt(a, SHORT)
    await a.sync()
    clock.advance(60_000)
    // B has not pulled A's change.
    await setPrompt(b, TOO_LARGE)
    await b.sync()

    expect(findAction(b.config, "explain")!.systemPrompt).toBe(TOO_LARGE)
    expect(b.state.pending["ai_action/explain"]?.fields.systemPrompt).toBeDefined()
    expect(b.state.parked["ai_action/explain"]?.reason).toBe("too_large")
    expect(b.server().record("ai_action", "explain")!.data.systemPrompt).toBe(SHORT)
  })
})

describe("fields whose value needs a newer format", () => {
  const AUDIO_LAYOUT = "{{ fields.word }} {% audio fields.word %}"
  const OLD_LAYOUT = "{{ fields.word }}"
  const NEXT_FORMAT = CONFIG_SYNC_FORMAT + 1
  /** Marks an AI action's layout that uses the `{% audio %}` tag as needing the next format. */
  const markAudio = (kinds: SyncFormatContext["kinds"]) =>
    kinds.map((kind) =>
      kind.kind === "ai_action"
        ? {
            ...kind,
            minFormatOf: (field: string, value: unknown) =>
              field === "layout" && typeof value === "string" && value.includes("{% audio")
                ? NEXT_FORMAT
                : 1,
          }
        : kind,
    )
  /** A build of the next format, whose layouts may use a tag this one renders wrong. */
  const NEXT_BUILD: SyncFormatContext = {
    ...DEFAULT_FORMAT_CONTEXT,
    format: NEXT_FORMAT,
    kinds: markAudio(DEFAULT_FORMAT_CONTEXT.kinds),
  }

  async function setUp() {
    const newer = new Device("Newer", cloud, { context: NEXT_BUILD })
    const older = new Device("Older", cloud)
    await withAction(newer, "x", "Explain")
    await settle(newer, older)
    return { newer, older }
  }

  function setLayout(device: Device, layout: string) {
    return device.edit((config) => {
      findAction(config, "x")!.layout = layout
    })
  }

  function markedFields(change: ReturnType<typeof pushedChanges>[number]) {
    return Object.entries(change.fields ?? {})
      .filter(([, field]) => field.minFormat !== undefined)
      .map(([name, field]) => `${name}:${field.minFormat}`)
  }

  it("marks a value only a newer format reads, and an older device locks the record", async () => {
    const { newer, older } = await setUp()
    const since = newer.server().requests.length
    await setLayout(newer, AUDIO_LAYOUT)
    await withAction(newer, "plain", "Plain")
    await newer.sync()

    expect(markedFields(pushedChanges(newer, "ai_action", "x", since).at(-1)!)).toEqual([
      `layout:${NEXT_FORMAT}`,
    ])
    expect(markedFields(pushedChanges(newer, "ai_action", "plain", since).at(-1)!)).toEqual([])
    expect(newer.server().record("ai_action", "x")!.minFormat).toBe(NEXT_FORMAT)

    await older.sync()
    expect(isLockedRecord(older.state, "ai_action/x")).toBe(true)
    expect(findAction(older.config, "x")!.layout).not.toBe(AUDIO_LAYOUT)
    expect(findAction(older.config, "plain")).toBeDefined()
    const olderSince = older.server().requests.length
    await older.edit((config) => {
      findAction(config, "x")!.name = "Edited on the older device"
    })
    await older.sync()
    expect(pushedKeys(older, olderSince)).toEqual([])
  })

  it("unlocks the record once the field is put back to a value older devices read", async () => {
    const { newer, older } = await setUp()
    await setLayout(newer, AUDIO_LAYOUT)
    await newer.sync()
    await older.sync()
    expect(isLockedRecord(older.state, "ai_action/x")).toBe(true)

    const since = newer.server().requests.length
    await setLayout(newer, OLD_LAYOUT)
    await newer.sync()
    expect(markedFields(pushedChanges(newer, "ai_action", "x", since).at(-1)!)).toEqual([])
    expect(newer.server().record("ai_action", "x")!.minFormat).toBe(1)

    await older.sync()
    expect(isLockedRecord(older.state, "ai_action/x")).toBe(false)
    expect(findAction(older.config, "x")!.layout).toBe(OLD_LAYOUT)
  })

  it("takes what the newer device made once the older one is updated, and pushes none of it", async () => {
    const { newer, older } = await setUp()
    await setLayout(newer, AUDIO_LAYOUT)
    await newer.edit((config) => {
      findAction(config, "x")!.name = "Renamed on the newer device"
    })
    await withAction(newer, "made-there", "Made on the newer device")
    await newer.edit((config) => {
      findAction(config, "made-there")!.layout = AUDIO_LAYOUT
    })
    await newer.sync()
    await older.sync()
    expect(isLockedRecord(older.state, "ai_action/x")).toBe(true)
    expect(findAction(older.config, "made-there")).toBeUndefined()
    // A later change of the user's on the older device, to another action.
    await withAction(older, "made-here", "Made on the older device")

    older.restart(NEXT_BUILD)
    const since = older.server().requests.length
    expect((await older.sync()).status).toBe("synced")

    // The action made here, and the toolbar's order, which making it changed.
    expect(pushedKeys(older, since)).toEqual([
      "ai_action/made-here",
      "setting/selectionToolbar.order",
    ])
    expect(findAction(older.config, "x")).toMatchObject({
      name: "Renamed on the newer device",
      layout: AUDIO_LAYOUT,
    })
    expect(findAction(older.config, "made-there")).toMatchObject({ layout: AUDIO_LAYOUT })
    await settle(newer, older)
    expect(findAction(newer.config, "x")).toMatchObject({
      name: "Renamed on the newer device",
      layout: AUDIO_LAYOUT,
    })
  })

  // Google Drive or an import brought the newer device's values while the
  // record was locked: nothing is left to land, and it unlocks all the same.
  it("unlocks the record once updated when the device holds the cloud's values already", async () => {
    const { newer, older } = await setUp()
    await setLayout(newer, AUDIO_LAYOUT)
    await newer.sync()
    await older.sync()
    expect(isLockedRecord(older.state, "ai_action/x")).toBe(true)
    older.writeUnnoted((config) => {
      findAction(config, "x")!.layout = AUDIO_LAYOUT
    })

    older.restart(NEXT_BUILD)
    const since = older.server().requests.length
    expect((await older.sync()).status).toBe("synced")

    expect(isLockedRecord(older.state, "ai_action/x", NEXT_BUILD)).toBe(false)
    expect(pushedKeys(older, since)).toEqual([])
  })

  it("keeps the record locked when another of its fields changes", async () => {
    const { newer, older } = await setUp()
    await setLayout(newer, AUDIO_LAYOUT)
    await newer.sync()
    await newer.edit((config) => {
      findAction(config, "x")!.name = "Renamed on the newer device"
    })
    await newer.sync()

    expect(newer.server().record("ai_action", "x")!.minFormat).toBe(NEXT_FORMAT)
    await older.sync()
    expect(isLockedRecord(older.state, "ai_action/x")).toBe(true)
    expect(findAction(older.config, "x")!.name).toBe("Explain")
  })

  it("marks the value again when the record goes whole", async () => {
    const { newer } = await setUp()
    await setLayout(newer, AUDIO_LAYOUT)
    await newer.sync()
    newer.server().resetDataset()

    const since = newer.server().requests.length
    await newer.sync()
    const change = pushedChanges(newer, "ai_action", "x", since).at(-1)!
    expect(change.baseRev).toBeUndefined()
    expect(markedFields(change)).toEqual([`layout:${NEXT_FORMAT}`])
    expect(newer.server().record("ai_action", "x")!.minFormat).toBe(NEXT_FORMAT)
  })

  it("parks a record whose value is marked past this build's own format", async () => {
    // A build that marks a value past its own format by mistake.
    const device = new Device("D", cloud, {
      context: { ...DEFAULT_FORMAT_CONTEXT, kinds: markAudio(DEFAULT_FORMAT_CONTEXT.kinds) },
    })
    await device.edit((config) => {
      config.selectionToolbar.customActions.push(
        customAction("x", "Explain", { layout: AUDIO_LAYOUT }),
        customAction("fine", "Fine"),
      )
    })

    expect((await device.sync()).status).toBe("synced")
    expect(device.state.parked["ai_action/x"]?.reason).toBe("invalid")
    expect(device.server().record("ai_action", "x")).toBeUndefined()
    expect(device.server().record("ai_action", "fine")).toBeDefined()
  })
})

describe("updates", () => {
  // An AI action's `layout` plays a field a build adds: the build before it
  // neither reads nor writes it, as a build from before a field would not.
  const LAYOUT_DEFAULT = "{{ fields.answer }}"
  const PICKED_ELSEWHERE = "<i>{{ fields.answer }}</i>"
  const actionKind = DEFAULT_FORMAT_CONTEXT.kinds.find((kind) => kind.kind === "ai_action")!

  function withActionKind(recordKind: RecordKind): SyncFormatContext {
    return {
      ...DEFAULT_FORMAT_CONTEXT,
      kinds: DEFAULT_FORMAT_CONTEXT.kinds.map((kind) =>
        kind.kind === "ai_action" ? recordKind : kind,
      ),
    }
  }

  function dropLayout(fields: SyncFields): SyncFields {
    const { layout: _layout, ...rest } = fields
    return rest
  }

  /** A build from before the field. */
  const BEFORE = withActionKind({
    ...actionKind,
    read: (config) =>
      new Map([...actionKind.read(config)].map(([id, fields]) => [id, dropLayout(fields)])),
    knownFields: (fields) => actionKind.knownFields(fields).filter((field) => field !== "layout"),
    write: (config, records, context) =>
      actionKind.write(
        config,
        new Map([...records].map(([id, fields]) => [id, fields && dropLayout(fields)])),
        context,
      ),
  })

  function layoutsDefaulted(config: Config, layout: string): Config {
    const customActions = config.selectionToolbar.customActions.map((action) => ({
      ...action,
      layout: action.layout ?? layout,
    }))
    return { ...config, selectionToolbar: { ...config.selectionToolbar, customActions } }
  }

  /**
   * The build that adds the field. Given a default, its schema gives it to an
   * action without one: the build reads that there, and landing such a record
   * writes it. Without, the field is optional and has none.
   */
  function adding(schemaDefault?: string): SyncFormatContext {
    if (schemaDefault === undefined) return DEFAULT_FORMAT_CONTEXT
    return withActionKind({
      ...actionKind,
      read: (config) => actionKind.read(layoutsDefaulted(config, schemaDefault)),
      missingValue: (id, field, fields) =>
        field === "layout" ? schemaDefault : actionKind.missingValue?.(id, field, fields),
      write: (config, records, context) => {
        const result = actionKind.write(config, records, context)
        return { ...result, config: layoutsDefaulted(result.config, schemaDefault) }
      },
    })
  }

  /** The update's migration, giving every action the default. Nothing notes it. */
  function migrateToDefault(device: Device) {
    device.writeUnnoted((config) => layoutsDefaulted(config, LAYOUT_DEFAULT))
  }

  async function makeAction(device: Device, id: string, layout?: string) {
    await device.edit((config) => {
      config.selectionToolbar.customActions.push(customAction(id, `Action ${id}`, { layout }))
    })
  }

  function pushedFields(device: Device, id: string, since: number): string[] {
    return pushedChanges(device, "ai_action", id, since).flatMap((change) =>
      Object.keys(change.fields ?? {}),
    )
  }

  it("pushes nothing for the default a migration wrote, and pushes a value the user picks", async () => {
    const a = new Device("A", cloud, { context: BEFORE })
    const b = new Device("B", cloud, { context: BEFORE })
    await makeAction(a, "x")
    await settle(a, b)

    migrateToDefault(b)
    b.restart(adding(LAYOUT_DEFAULT))
    const since = b.server().requests.length
    await b.sync()
    expect(pushedKeys(b, since)).toEqual([])
    expect(b.server().record("ai_action", "x")!.data).not.toHaveProperty("layout")
    expect(findAction(b.config, "x")!.layout).toBe(LAYOUT_DEFAULT)

    // A device of the build before changes another field. It lands here, and
    // the default still goes nowhere, at this sync or a later one.
    await a.edit((config) => {
      findAction(config, "x")!.name = "Renamed on A"
    })
    await a.sync()
    // The server's requests are of every device of the account: B's from here.
    const fromB = b.server().requests.length
    await b.sync()
    await b.sync()
    expect(findAction(b.config, "x")!.name).toBe("Renamed on A")
    expect(findAction(b.config, "x")!.layout).toBe(LAYOUT_DEFAULT)
    expect(pushedKeys(b, fromB)).toEqual([])
    expect(b.server().record("ai_action", "x")!.data).not.toHaveProperty("layout")

    // A layout the user picks goes as any change does.
    await b.edit((config) => {
      findAction(config, "x")!.layout = "<b>{{ fields.answer }}</b>"
    })
    await b.sync()
    expect(pushedKeys(b, fromB)).toEqual(["ai_action/x"])
    expect(pushedFields(b, "x", fromB)).toEqual(["layout"])
    expect(b.server().record("ai_action", "x")!.data.layout).toBe("<b>{{ fields.answer }}</b>")
  })

  for (const variant of [
    { migration: "writes no value", schemaDefault: undefined },
    { migration: "writes the default", schemaDefault: LAYOUT_DEFAULT },
  ]) {
    it(`takes the cloud's value of the field the build before landed, when the migration ${variant.migration}`, async () => {
      const newer = new Device("Newer", cloud, { context: adding(variant.schemaDefault) })
      const b = new Device("B", cloud, { context: BEFORE })
      await makeAction(newer, "x", PICKED_ELSEWHERE)
      await settle(newer, b)
      expect(findAction(b.config, "x")!.layout).toBeUndefined()
      const record = structuredClone(b.server().record("ai_action", "x")!)

      // B's user changes another setting after the layout was picked, so the
      // config's last change is later than the cloud's for the layout.
      await b.edit((config) => {
        config.selectionToolbar.visible = false
      })
      await b.sync()

      if (variant.schemaDefault !== undefined) migrateToDefault(b)
      b.restart(adding(variant.schemaDefault))
      const since = b.server().requests.length
      await b.sync()

      expect(pushedKeys(b, since)).toEqual([])
      expect(findAction(b.config, "x")!.layout).toBe(PICKED_ELSEWHERE)
      expect(b.server().record("ai_action", "x")).toEqual(record)
      expect(b.state.pending).toEqual({})
    })
  }

  it("takes the cloud's records of a kind the build before did not sync", async () => {
    const withoutBuiltIns: SyncFormatContext = {
      ...DEFAULT_FORMAT_CONTEXT,
      kinds: DEFAULT_FORMAT_CONTEXT.kinds.filter((kind) => kind.kind !== "builtin_action"),
    }
    const newer = new Device("Newer", cloud)
    const b = new Device("B", cloud, { context: withoutBuiltIns })
    await newer.edit((config) => {
      config.selectionToolbar.builtInActions.dictionary.enabled = false
    })
    await settle(newer, b)
    expect(b.config.selectionToolbar.builtInActions.dictionary.enabled).toBe(true)
    const record = structuredClone(
      b.server().record("builtin_action", BUILT_IN_DICTIONARY_ACTION_ID)!,
    )

    await b.edit((config) => {
      config.selectionToolbar.visible = false
    })
    await b.sync()

    b.restart()
    const since = b.server().requests.length
    await b.sync()

    expect(pushedKeys(b, since)).toEqual([])
    expect(b.config.selectionToolbar.builtInActions.dictionary.enabled).toBe(false)
    expect(b.server().record("builtin_action", BUILT_IN_DICTIONARY_ACTION_ID)).toEqual(record)
  })

  it("pushes no unset when a conversion makes a built-in action's value the default", async () => {
    const a = new Device("A", cloud)
    const b = new Device("B", cloud)
    await a.edit((config) => {
      config.selectionToolbar.builtInActions.dictionary.providerId = "retired-provider"
    })
    await settle(a, b)

    // B updates to a build where that provider became the default one: its
    // migration moves the action there, and it reads the cloud's id so.
    const upgraded: SyncFormatContext = {
      ...DEFAULT_FORMAT_CONTEXT,
      conversions: [
        {
          kind: "builtin_action",
          field: "providerId",
          convert: (value) =>
            value === "retired-provider" ? DEFAULT_BUILT_IN_AI_PROVIDER_ID : value,
        },
      ],
    }
    b.writeUnnoted((config) => {
      config.selectionToolbar.builtInActions.dictionary.providerId = DEFAULT_BUILT_IN_AI_PROVIDER_ID
    })
    b.restart(upgraded)
    const since = b.server().requests.length
    await b.sync()

    expect(pushedKeys(b, since)).toEqual([])
    expect(
      b.server().record("builtin_action", BUILT_IN_DICTIONARY_ACTION_ID)!.data.providerId,
    ).toBe("retired-provider")
    expect(b.config.selectionToolbar.builtInActions.dictionary.providerId).toBe(
      DEFAULT_BUILT_IN_AI_PROVIDER_ID,
    )
  })

  it("still pushes what the user changed in other fields before the update, while nothing noted it", async () => {
    const newer = new Device("Newer", cloud, { context: adding(LAYOUT_DEFAULT) })
    const b = new Device("B", cloud, { context: BEFORE })
    await makeAction(newer, "x", PICKED_ELSEWHERE)
    await makeAction(b, "y")
    await settle(newer, b)

    // With Beta off on B, its user renames both.
    b.writeUnnoted(
      (config) => {
        findAction(config, "x")!.name = "X, renamed with Beta off"
        findAction(config, "y")!.name = "Y, renamed with Beta off"
      },
      { touch: true },
    )

    // B updates, and Beta goes back on: what changed meanwhile is counted.
    migrateToDefault(b)
    b.restart(adding(LAYOUT_DEFAULT))
    const since = b.server().requests.length
    await b.engine.reconcile()
    await b.sync()

    expect(pushedKeys(b, since).sort()).toEqual(["ai_action/x", "ai_action/y"])
    expect(pushedFields(b, "x", since)).toEqual(["name"])
    expect(pushedFields(b, "y", since)).toEqual(["name"])
    const x = b.server().record("ai_action", "x")!
    expect(x.data.name).toBe("X, renamed with Beta off")
    expect(x.data.layout).toBe(PICKED_ELSEWHERE)
    expect(findAction(b.config, "x")!.name).toBe("X, renamed with Beta off")
    expect(findAction(b.config, "x")!.layout).toBe(PICKED_ELSEWHERE)
    const y = b.server().record("ai_action", "y")!
    expect(y.data.name).toBe("Y, renamed with Beta off")
    expect(y.data).not.toHaveProperty("layout")
  })
})
