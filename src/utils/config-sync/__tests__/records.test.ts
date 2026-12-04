import type { Config } from "@/types/config/config"
import type { TestSeriesObject } from "@/utils/config/__tests__/example/types"
import { beforeEach, describe, expect, it } from "vitest"
import { configSchema } from "@/types/config/config"
import { LATEST_SCHEMA_VERSION, migrateConfig } from "@/utils/config/migration"
import { recordKey } from "../format"
import { isLockedAction, isLockedProvider } from "../locked"
import {
  accountOf,
  compatibleProvider,
  customAction,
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
      // never synced deletes nothing. Everything of A's is on B as it is on A.
      const onB = syncedView(b.config)
      expect(onB.builtInActions).toEqual(view.builtInActions)
      for (const action of view.actions) expect(onB.actions).toContainEqual(action)
      for (const provider of view.providers) expect(onB.providers).toContainEqual(provider)
    })
  }
})
