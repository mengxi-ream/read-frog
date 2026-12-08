import type { Config } from "@/types/config/config"
import type { TestSeriesObject } from "@/utils/config/__tests__/example/types"
import { beforeEach, describe, expect, it } from "vitest"
import { configSchema } from "@/types/config/config"
import {
  selectionToolbarBuiltInActionStateSchema,
  selectionToolbarCustomActionSchema,
} from "@/types/config/selection-toolbar"
import { LATEST_SCHEMA_VERSION, migrateConfig } from "@/utils/config/migration"
import { RECORD_KINDS, recordKey } from "../format"
import { isLockedAction, isLockedProvider } from "../locked"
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
  settle,
  syncedView,
} from "./harness"

// What goes into the records, and what never leaves the device.

let clock: FakeClock
let cloud: FakeCloud

beforeEach(() => {
  clock = new FakeClock()
  cloud = new FakeCloud(clock)
})

function sent(device: Device): string {
  return JSON.stringify(device.server().requests)
}

describe("what stays on the device", () => {
  it("never sends an API key or headers, and keeps each device's own", async () => {
    const a = new Device("A", cloud)
    const b = new Device("B", cloud)
    await a.edit((config) => {
      findProvider(config, "openai-default")!.apiKey = "sk-only-on-a"
      config.providersConfig.push({
        ...compatibleProvider("gateway", "Gateway", "sk-gateway-on-a"),
        headers: { "X-Gateway-Secret": "header-on-a" },
      } as Config["providersConfig"][number])
    })
    await b.edit((config) => {
      findProvider(config, "openai-default")!.apiKey = "sk-only-on-b"
    })

    await settle(a, b)

    const everything = sent(a)
    for (const secret of ["sk-only-on-a", "sk-gateway-on-a", "header-on-a", "sk-only-on-b"]) {
      expect(everything).not.toContain(secret)
    }
    // B has the gateway, without A's key and headers, and its own OpenAI key.
    expect(findProvider(b.config, "gateway")).toMatchObject({ name: "Gateway" })
    expect(findProvider(b.config, "gateway")!.apiKey).toBeUndefined()
    expect(findProvider(b.config, "gateway")!.headers).toBeUndefined()
    expect(findProvider(b.config, "openai-default")!.apiKey).toBe("sk-only-on-b")
    expect(findProvider(a.config, "openai-default")!.apiKey).toBe("sk-only-on-a")
  })

  it("keeps the Notebase account of each device, and sends no account", async () => {
    const a = new Device("A", cloud)
    const b = new Device("B", cloud)
    const onA = { id: "alice", name: "Alice on A", email: "alice-a@example.com", image: null }
    await a.edit((config) => {
      config.selectionToolbar.customActions.push(
        customAction("saver", "Save words", {
          notebaseConnection: {
            notebaseId: "notebase-1",
            notebaseNameSnapshot: "Words",
            connectedAccount: onA,
            mappings: [],
          },
        }),
      )
    })

    await settle(a, b)

    expect(sent(a)).not.toContain("alice-a@example.com")
    expect(sent(a)).not.toContain("Alice on A")
    expect(findAction(a.config, "saver")!.notebaseConnection?.connectedAccount).toEqual(onA)
    // B made the connection with the account signed in there.
    expect(findAction(b.config, "saver")!.notebaseConnection).toMatchObject({
      notebaseId: "notebase-1",
      connectedAccount: accountOf("alice").account,
    })
  })
})

describe("the built-in actions", () => {
  it("syncs their settings, and they stay however they are deleted", async () => {
    const a = new Device("A", cloud)
    const b = new Device("B", cloud)
    await a.edit((config) => {
      config.selectionToolbar.builtInActions.dictionary.enabled = false
      config.selectionToolbar.builtInActions.sentenceAnalysis.providerId = "openai-default"
    })

    await settle(a, b)

    expect(b.config.selectionToolbar.builtInActions.dictionary.enabled).toBe(false)
    expect(b.config.selectionToolbar.builtInActions.sentenceAnalysis.providerId).toBe(
      "openai-default",
    )
    expect(syncedView(b.config)).toEqual(syncedView(a.config))
  })
})

describe("a default provider's description", () => {
  // Written at install, in that install's language, by the build of the day,
  // and never brought up to date: no change of the user's until one is seen.
  it("stays as each device was installed with, until the user changes it", async () => {
    const a = new Device("A", cloud)
    const b = new Device("B", cloud)
    const installed = (description: string) => (config: Config) => {
      findProvider(config, "openai-default")!.description = description
    }
    a.writeUnnoted(installed("Provides models like GPT-4o"), { touch: true })
    b.writeUnnoted(installed("OpenAI 官方 API，提供 GPT 系列模型"), { touch: true })
    await settle(a, b)

    expect(findProvider(a.config, "openai-default")!.description).toBe(
      "Provides models like GPT-4o",
    )
    expect(findProvider(b.config, "openai-default")!.description).toBe(
      "OpenAI 官方 API，提供 GPT 系列模型",
    )
    expect(a.server().record("provider", "openai-default")?.data.description).toBeUndefined()

    await a.edit(installed("My work account"))
    await settle(a, b)
    expect(findProvider(b.config, "openai-default")!.description).toBe("My work account")
  })

  function describedAs(device: Device) {
    return findProvider(device.config, "openai-default")!.description
  }

  function withDescription(description: string | undefined) {
    return (config: Config) => {
      findProvider(config, "openai-default")!.description = description
    }
  }

  // The tests' default providers have no description (see vitest.setup.ts):
  // the default is none.
  it("goes back to the default everywhere when the user puts it back on one device", async () => {
    const a = new Device("A", cloud)
    const b = new Device("B", cloud)
    await a.edit(withDescription("Work"))
    await settle(a, b)
    expect(describedAs(b)).toBe("Work")

    await a.edit(withDescription(undefined))
    await settle(a, b)

    for (const device of [a, b]) expect(describedAs(device)).toBeUndefined()
  })

  it("goes back to the default at a switch to another account, as the rest of the record", async () => {
    const device = new Device("D", cloud, { userId: "alice" })
    await device.edit((config) => {
      findProvider(config, "openai-default")!.name = "Alice's OpenAI"
      findProvider(config, "openai-default")!.description = "Alice's work account"
    })
    await device.sync()

    device.account = accountOf("bob")
    await device.sync()

    expect(findProvider(device.config, "openai-default")!.name).toBe(
      findProvider(defaultConfig(), "openai-default")!.name,
    )
    expect(describedAs(device)).toBeUndefined()
  })
})

describe("the locked records' keys", () => {
  it("are the record keys the sync format makes", () => {
    const locked = new Set([
      recordKey("ai_action", "a1"),
      recordKey("builtin_action", "dictionary"),
      recordKey("provider", "p1"),
    ])
    expect(isLockedAction(locked, "a1")).toBe(true)
    expect(isLockedAction(locked, "dictionary")).toBe(true)
    expect(isLockedProvider(locked, "p1")).toBe(true)
    expect(isLockedAction(locked, "p1")).toBe(false)
    expect(isLockedProvider(locked, "a1")).toBe(false)
  })
})

describe("the sync format", () => {
  // A kind's name is in every record of it the cloud keeps: it stays. The
  // order is the one a landing writes them in, the settings after what they
  // refer to.
  it("has these kinds, the settings last", () => {
    expect(RECORD_KINDS.map((recordKind) => recordKind.kind)).toEqual([
      "ai_action",
      "builtin_action",
      "provider",
      "prompt_page",
      "prompt_subtitle",
      "site_rule",
      "builtin_ai_model",
      "setting",
    ])
  })

  // The actions' synced fields are listed by hand: a field left out never
  // syncs, and a landing from the cloud drops it on this device.
  it("syncs every field of an action but its id and its preview's sample", () => {
    expect([...kindOf("ai_action").knownFields({})].sort()).toEqual(
      Object.keys(selectionToolbarCustomActionSchema.shape)
        .filter((field) => field !== "id" && field !== "sampleData")
        .sort(),
    )
    expect([...kindOf("builtin_action").knownFields({})].sort()).toEqual(
      Object.keys(selectionToolbarBuiltInActionStateSchema.shape).sort(),
    )
  })

  // The cloud keeps a default provider as only the fields the user changed
  // from its defaults. Were one to leave the defaults, devices updated to that
  // build would push it whole, and new ones could not land it: its id and its
  // defaults have to stay in the sync format.
  it("keeps every default provider the cloud may hold a record of", () => {
    expect(kindOf("provider").fixedIds()).toEqual(
      expect.arrayContaining([
        "google-translate-default",
        "microsoft-translate-default",
        "openai-default",
        "jalapenocloud-default",
        "ifapi-default",
        "deepseek-default",
      ]),
    )
  })
})

function kindOf(kind: string) {
  return RECORD_KINDS.find((recordKind) => recordKind.kind === kind)!
}

const EXAMPLES = import.meta.glob<{ testSeries: TestSeriesObject }>(
  "../../config/__tests__/example/v*.ts",
  { eager: true },
)

function examplesOf(version: number) {
  const name = `v${String(version).padStart(3, "0")}`
  const module = EXAMPLES[`../../config/__tests__/example/${name}.ts`]
  if (!module) throw new Error(`No example configs for ${name}`)
  return Object.entries(module.testSeries).map(([series, { config }]) => ({
    name: `${name} ${series}`,
    version,
    config,
  }))
}

describe("the example configs", () => {
  // Every example config of the current schema, and of a few old ones once
  // migrated, goes up from one device and down to another that never synced:
  // nothing of it is lost on the way, and the device it came from keeps it as
  // it was.
  const examples = [
    ...examplesOf(LATEST_SCHEMA_VERSION),
    ...[60, 100, 118].flatMap((version) => examplesOf(version)),
  ]
  for (const example of examples) {
    it(`carries ${example.name} whole`, async () => {
      const migrated = configSchema.parse(
        await migrateConfig(structuredClone(example.config), example.version),
      )
      const a = new Device("A", cloud, { config: migrated })
      a.writeUnnoted(() => {}, { touch: true })
      const b = new Device("B", cloud)

      await settle(a, b)

      const view = syncedView(migrated)
      expect(syncedView(a.config)).toEqual(view)
      // B keeps the defaults A removed before it ever synced: a device that
      // never synced deletes nothing. Everything of A's is on B as it is on A,
      // but a default provider's description, which goes up only once seen
      // changed (`notedOnly`): each device keeps the one it was installed with.
      const onB = syncedView(b.config)
      expect(onB.builtInActions).toEqual(view.builtInActions)
      for (const action of view.actions) expect(onB.actions).toContainEqual(action)
      const providers = kindOf("provider")
      const asSynced = (provider: Record<string, unknown>) =>
        providers.isFixed(String(provider.id)) ? { ...provider, description: undefined } : provider
      for (const provider of view.providers) {
        expect(onB.providers.map(asSynced)).toContainEqual(asSynced(provider))
      }
    })
  }
})
