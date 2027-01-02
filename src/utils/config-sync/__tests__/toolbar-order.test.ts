import type { SyncFormatContext } from "../changes"
import type { Config } from "@/types/config/config"
import { beforeEach, describe, expect, it } from "vitest"
import { reorderSelectionToolbarItems } from "@/utils/selection-toolbar-items"
import { customAction, Device, FakeClock, FakeCloud, settle } from "./harness"
import { cloudSetting, pushedKeys, THREE_KINDS_BUILD } from "./settings-harness"

// The selection toolbar's order and its pins: two lists every parse of the
// config keeps in step with the actions the device has, so a difference from
// the cloud's is not by itself the user's doing.

let clock: FakeClock
let cloud: FakeCloud

beforeEach(() => {
  clock = new FakeClock()
  cloud = new FakeCloud(clock)
})

const ORDER = "setting/selectionToolbar.order"
const FACTORY = [
  "translate",
  "speak",
  "default-dictionary",
  "default-sentence-analysis",
  "default-sentence-analysis-with-words",
  "default-improve-writing",
]

// Ids the cloud does not hand out in the order they were made: a pull lists
// the records by id.
const FIRST = "c-made-first"
const SECOND = "a-made-second"
const THIRD = "b-made-third"

function orderOf(device: Device): string[] {
  return device.config.selectionToolbar.order
}

function listOf(device: Device): string[] {
  return device.actions().map((action) => action.id)
}

function withActions(config: Config, ...ids: string[]): void {
  config.selectionToolbar.customActions.push(...ids.map((id) => customAction(id)))
}

/** The user drags the toolbar's items into `ids`' order, in its menu. */
function drag(config: Config, ...ids: string[]): void {
  config.selectionToolbar = reorderSelectionToolbarItems(config.selectionToolbar, ids)
}

/** A browser used before it ever synced: what it holds, nothing noted. */
function usedBefore(name: string, change: (config: Config) => void, context?: SyncFormatContext) {
  const device = new Device(name, cloud, { context })
  device.writeUnnoted(change, { touch: true })
  return device
}

describe("a device's first sync", () => {
  it("gives a browser with nothing the order and the list of the one with the actions", async () => {
    const a = usedBefore("A", (config) => withActions(config, FIRST, SECOND, THIRD))
    const b = new Device("B", cloud)

    await settle(a, b)

    expect(orderOf(a)).toEqual([...FACTORY, FIRST, SECOND, THIRD])
    expect(orderOf(b)).toEqual(orderOf(a))
    expect(listOf(b)).toEqual([FIRST, SECOND, THIRD])
    expect(listOf(a)).toEqual([FIRST, SECOND, THIRD])

    const since = a.server().requests.length
    await settle(a, b)
    expect(pushedKeys(a, since)).toEqual([])
  })

  it("sends no order from a browser as it was installed", async () => {
    const a = new Device("A", cloud)
    await a.sync()
    expect(pushedKeys(a)).toEqual([])
    expect(cloudSetting(a, "selectionToolbar.order")).toBeUndefined()
  })

  it("keeps the later device's order when both have one, the other's in its backups", async () => {
    const a = usedBefore("A", (config) => {
      withActions(config, FIRST, SECOND)
      drag(config, SECOND, "translate")
    })
    const b = usedBefore("B", (config) => drag(config, "speak", "translate"))
    const before = structuredClone(a.config)

    await settle(a, b)

    // B was changed last. Its order names none of A's actions: they go after.
    expect(cloudSetting(a, "selectionToolbar.order")).toEqual([
      "speak",
      "translate",
      ...FACTORY.slice(2),
    ])
    expect(orderOf(a).slice(0, FACTORY.length)).toEqual(["speak", "translate", ...FACTORY.slice(2)])
    expect(orderOf(b).slice(0, FACTORY.length)).toEqual(orderOf(a).slice(0, FACTORY.length))
    expect(a.backups).toContainEqual(before)

    const since = a.server().requests.length
    await settle(a, b)
    expect(pushedKeys(a, since)).toEqual([])
  })

  it("sends the pins of a browser whose user chose them, and none as a browser starts", async () => {
    const a = usedBefore("A", (config) => {
      config.selectionToolbar.unpinned = ["speak"]
    })
    const b = new Device("B", cloud)
    // As an install from before the toolbar's menu has it: nothing unpinned.
    const c = usedBefore("C", (config) => {
      config.selectionToolbar.unpinned = []
    })

    await a.sync()
    await c.sync()
    expect(pushedKeys(a)).toEqual(["setting/selectionToolbar.unpinned"])

    await settle(a, b, c)
    for (const device of [a, b, c]) {
      expect(device.config.selectionToolbar.unpinned).toEqual(["speak"])
    }
  })
})

describe("a device that has counted its settings", () => {
  // The actions came to B in the order of their ids. That is no order its
  // user chose: sent, it would replace the one A's user has.
  it("sends no order it holds only because actions came to it", async () => {
    // A still runs the build that syncs no settings.
    const a = usedBefore(
      "A",
      (config) => withActions(config, FIRST, SECOND, THIRD),
      THREE_KINDS_BUILD,
    )
    await a.sync()
    const b = new Device("B", cloud)

    const since = b.server().requests.length
    await settle(b, b)

    expect(listOf(b)).toEqual([SECOND, THIRD, FIRST])
    expect(orderOf(b)).toEqual([...FACTORY, SECOND, THIRD, FIRST])
    expect(pushedKeys(b, since)).toEqual([])
    expect(cloudSetting(b, "selectionToolbar.order")).toBeUndefined()

    // A is updated: its order is the user's, and comes to B.
    a.restart()
    await settle(a, b)

    expect(orderOf(b)).toEqual([...FACTORY, FIRST, SECOND, THIRD])
    expect(listOf(b)).toEqual([FIRST, SECOND, THIRD])
    expect(orderOf(a)).toEqual(orderOf(b))
  })

  it("sends no order changed while nothing noted it", async () => {
    const a = new Device("A", cloud)
    const b = new Device("B", cloud)
    await a.edit((config) => drag(config, "speak", "translate"))
    await settle(a, b)

    // With Beta off, say.
    b.writeUnnoted((config) => drag(config, "translate", "speak"), { touch: true })
    const since = b.server().requests.length
    await settle(b, a)

    expect(pushedKeys(b, since)).toEqual([])
    expect(orderOf(a).slice(0, 2)).toEqual(["speak", "translate"])
  })
})

describe("with sync on", () => {
  it("sends the order with every action made or deleted, so a browser that joins later has it", async () => {
    const a = new Device("A", cloud)
    await a.sync()

    await a.edit((config) => withActions(config, FIRST))
    await a.edit((config) => withActions(config, SECOND))
    await a.sync()
    expect(cloudSetting(a, "selectionToolbar.order")).toEqual([...FACTORY, FIRST, SECOND])

    await a.edit((config) => withActions(config, THIRD))
    await a.edit((config) => {
      config.selectionToolbar.customActions = config.selectionToolbar.customActions.filter(
        (action) => action.id !== SECOND,
      )
    })
    await a.sync()
    expect(cloudSetting(a, "selectionToolbar.order")).toEqual([...FACTORY, FIRST, THIRD])

    const c = new Device("C", cloud)
    await settle(c, a)

    expect(orderOf(c)).toEqual([...FACTORY, FIRST, THIRD])
    expect(listOf(c)).toEqual([FIRST, THIRD])
  })

  it("carries a drag, and the list of actions follows it on the other device", async () => {
    const a = new Device("A", cloud)
    const b = new Device("B", cloud)
    await a.edit((config) => withActions(config, FIRST, SECOND, THIRD))
    await settle(a, b)

    await a.edit((config) => drag(config, THIRD, "translate", SECOND, FIRST))
    const since = a.server().requests.length
    await settle(a, b)

    expect(pushedKeys(a, since)).toEqual([ORDER])
    expect(orderOf(b)).toEqual(orderOf(a))
    expect(listOf(a)).toEqual([THIRD, SECOND, FIRST])
    expect(listOf(b)).toEqual([THIRD, SECOND, FIRST])
    // The list's order is in no record: nothing waits to go.
    expect(b.state.pending).toEqual({})
    const after = a.server().requests.length
    await settle(a, b)
    expect(pushedKeys(a, after)).toEqual([])
  })

  it("carries a pin taken off", async () => {
    const a = new Device("A", cloud)
    const b = new Device("B", cloud)
    await settle(a, b)

    await a.edit((config) => {
      config.selectionToolbar.unpinned = [...config.selectionToolbar.unpinned, "translate"]
    })
    await settle(a, b)

    expect(b.config.selectionToolbar.unpinned).toEqual(a.config.selectionToolbar.unpinned)
    expect(b.config.selectionToolbar.unpinned).toContain("translate")
  })
})

describe("a device that lacks an action the order names", () => {
  // B holds an action of its own it has not sent yet, and none of A's order
  // names it: it goes after the ones the order names.
  it("lands the order with its own actions after, and sends nothing for it", async () => {
    const a = new Device("A", cloud)
    const b = new Device("B", cloud)
    await a.edit((config) => withActions(config, FIRST, SECOND))
    await a.edit((config) => drag(config, SECOND, "translate"))
    await settle(a, b)

    // An action A has that B cannot take: a newer build made it.
    const server = a.server()
    server.seed({
      kind: "ai_action",
      id: "newer",
      data: { name: "From a newer build" },
      fieldTimes: { name: new Date(clock.now()).toISOString() },
      minFormat: 99,
    })
    server.rev += 1
    const order = server.record("setting", "selectionToolbar.order")!
    order.rev = server.rev
    order.data = { value: ["newer", ...(order.data.value as string[])] }
    order.fieldTimes = { value: new Date(clock.now()).toISOString() }

    const since = server.requests.length
    await settle(b, b)

    expect(orderOf(b)[0]).toBe(SECOND)
    expect(orderOf(b)).not.toContain("newer")
    expect(pushedKeys(b, since)).toEqual([])
    expect(cloudSetting(b, "selectionToolbar.order")).toEqual(order.data.value)
  })
})

describe("a page's write over a landing whose order only the parse brought in step", () => {
  // The landing changes the actions and writes no order: the config as stored
  // has it in step with them all the same. A page that read the config before
  // the landing writes its own change on what it read, and the push goes five
  // seconds later, when no count can catch the write any more.
  async function writesOnTheConfigBefore(device: Device, before: Config) {
    await device.edit(() => {
      const written = structuredClone(before)
      written.sideContent.width = 500
      return written
    })
    clock.advance(5_000)
  }

  it("keeps an action from a build that syncs no order", async () => {
    const a = new Device("A", cloud, { context: THREE_KINDS_BUILD })
    const b = new Device("B", cloud)
    await a.edit((config) => withActions(config, FIRST))
    await settle(a, b)
    await a.edit((config) => withActions(config, SECOND))
    await a.sync()
    const before = structuredClone(b.config)
    await b.sync()
    expect(listOf(b)).toEqual([FIRST, SECOND])

    await writesOnTheConfigBefore(b, before)
    await settle(b, a)

    for (const device of [a, b]) expect(listOf(device)).toEqual([FIRST, SECOND])
    expect(orderOf(b)).toEqual([...FACTORY, FIRST, SECOND])
    expect(a.server().record("ai_action", SECOND)!.deletedAt).toBeUndefined()
    expect(b.config.sideContent.width).toBe(500)
  })

  it("leaves deleted an action a build that syncs no order deleted", async () => {
    const a = new Device("A", cloud, { context: THREE_KINDS_BUILD })
    const b = new Device("B", cloud)
    await a.edit((config) => withActions(config, FIRST, SECOND))
    await settle(a, b)
    await a.edit((config) => {
      config.selectionToolbar.customActions = config.selectionToolbar.customActions.filter(
        (action) => action.id !== SECOND,
      )
    })
    await a.sync()
    const before = structuredClone(b.config)
    await b.sync()
    expect(listOf(b)).toEqual([FIRST])

    await writesOnTheConfigBefore(b, before)
    await settle(b, a)

    for (const device of [a, b]) expect(listOf(device)).toEqual([FIRST])
    expect(a.server().record("ai_action", SECOND)!.deletedAt).toBeDefined()
  })

  it("keeps an action that came while this device's own order won", async () => {
    const a = new Device("A", cloud)
    const b = new Device("B", cloud)
    await a.edit((config) => withActions(config, FIRST))
    await settle(a, b)
    await a.edit((config) => withActions(config, SECOND))
    await a.sync()
    // Dragged after A made the action: this order is the later one, and names no SECOND.
    await b.edit((config) => drag(config, FIRST, "translate"))
    const before = structuredClone(b.config)
    await b.sync()
    expect(listOf(b)).toContain(SECOND)

    await writesOnTheConfigBefore(b, before)
    await settle(b, a)

    for (const device of [a, b])
      expect(listOf(device).toSorted()).toEqual([SECOND, FIRST].toSorted())
    expect(a.server().record("ai_action", SECOND)!.deletedAt).toBeUndefined()
  })
})
