import type { SyncFormatContext } from "../changes"
import type { RecordKind } from "../format"
import type { Config } from "@/types/config/config"
import { DEFAULT_BUILT_IN_AI_PROVIDER_ID } from "@read-frog/providers"
import { beforeEach, describe, expect, it } from "vitest"
import { migrate as migrateToV168 } from "@/utils/config/migration-scripts/v167-to-v168"
import { buildFreshDefaultConfig, DEFAULT_CONFIG } from "@/utils/constants/config"
import {
  BUILT_IN_ACTION_KEYS,
  BUILT_IN_DICTIONARY_ACTION_ID,
  BUILT_IN_SENTENCE_ANALYSIS_WORDS_ACTION_ID,
} from "@/utils/constants/custom-action"
import {
  reorderSelectionToolbarItems,
  setSelectionToolbarItemPinned,
} from "@/utils/selection-toolbar-items"
import { DEFAULT_FORMAT_CONTEXT } from "../changes"
import { RECORD_KINDS, recordKey } from "../format"
import { accountOf, customAction, Device, FakeClock, FakeCloud, settle } from "./harness"
import { cloudSetting, pushedKeys } from "./settings-harness"

// A built-in action that starts turned off. The cloud keeps of a built-in
// action only what differs from its defaults, so each action's own start has
// to be the default there: off for this one, on for the others.

let clock: FakeClock
let cloud: FakeCloud

beforeEach(() => {
  clock = new FakeClock()
  cloud = new FakeCloud(clock)
})

const WORDS = BUILT_IN_SENTENCE_ANALYSIS_WORDS_ACTION_ID
const kind = RECORD_KINDS.find((recordKind) => recordKind.kind === "builtin_action")!

function words(device: Device) {
  return device.config.selectionToolbar.builtInActions.sentenceAnalysisWords
}

function turn(on: boolean) {
  return (config: Config) => {
    config.selectionToolbar.builtInActions.sentenceAnalysisWords.enabled = on
  }
}

function cloudRecord(device: Device) {
  return device.server().record("builtin_action", WORDS)
}

const ORDER = "selectionToolbar.order"
const UNPINNED = "selectionToolbar.unpinned"

/**
 * A build from before the action: it knows the other built-in actions only,
 * each starting turned on, and takes no record of any other id. Its toolbar
 * has no place for the action, so neither the order it holds nor its list of
 * what waits in the "more" menu names it.
 */
const BEFORE_THE_ACTION: SyncFormatContext = {
  ...DEFAULT_FORMAT_CONTEXT,
  kinds: DEFAULT_FORMAT_CONTEXT.kinds.map((recordKind): RecordKind => {
    if (recordKind.kind === "setting") {
      return {
        ...recordKind,
        read: (config) => {
          const records = recordKind.read(config)
          for (const list of [ORDER, UNPINNED]) {
            const ids = records.get(list)?.value
            if (Array.isArray(ids)) records.set(list, { value: ids.filter((id) => id !== WORDS) })
          }
          return records
        },
      }
    }
    if (recordKind.kind !== "builtin_action") return recordKind
    return {
      ...recordKind,
      read: (config) => {
        const records = recordKind.read(config)
        records.delete(WORDS)
        return records
      },
      fixedIds: () => recordKind.fixedIds().filter((id) => id !== WORDS),
      isDefault: (id, field, value) =>
        field === "enabled" ? value === true : recordKind.isDefault(id, field, value),
      defaultValue: (id, field) =>
        field === "enabled" ? true : recordKind.defaultValue(id, field),
      defaultFields: () => ({ enabled: true, providerId: DEFAULT_BUILT_IN_AI_PROVIDER_ID }),
      write: (config, records, context) => {
        const known = new Map([...records].filter(([id]) => id !== WORDS))
        const result = recordKind.write(config, known, context)
        return {
          config: result.config,
          rejected: [...result.rejected, ...(records.has(WORDS) ? [WORDS] : [])],
          removedKeys: result.removedKeys,
          restoredKeys: result.restoredKeys,
        }
      },
    }
  }),
}

describe("the defaults of a built-in action", () => {
  it("are off for the one that starts off, and on for the others", () => {
    for (const id of Object.keys(BUILT_IN_ACTION_KEYS)) {
      const on = id !== WORDS
      expect(kind.defaultValue(id, "enabled")).toBe(on)
      expect(kind.defaultFields(id)).toEqual({
        enabled: on,
        providerId: DEFAULT_BUILT_IN_AI_PROVIDER_ID,
      })
      expect(kind.isDefault(id, "enabled", on)).toBe(true)
      expect(kind.isDefault(id, "enabled", !on)).toBe(false)
    }
  })

  // What sync takes for untouched has to be what an install starts with, or a
  // device nobody set up would send its built-in actions.
  it("are what a new install starts with", () => {
    for (const config of [DEFAULT_CONFIG, buildFreshDefaultConfig()]) {
      for (const [id, fields] of kind.read(config)) {
        for (const [field, value] of Object.entries(fields)) {
          expect(kind.isDefault(id, field, value), `${id} ${field}`).toBe(true)
        }
      }
    }
  })

  it("count no key as this action's default, which has none", () => {
    expect(kind.isDefault(WORDS, "shortcut", undefined)).toBe(true)
    expect(kind.isDefault(WORDS, "shortcut", "Alt+Shift+W")).toBe(false)
    expect(kind.isDefault(BUILT_IN_DICTIONARY_ACTION_ID, "shortcut", "Alt+Shift+W")).toBe(false)
  })
})

describe("a built-in action that starts off", () => {
  it("sends nothing while it is as it started", async () => {
    const a = new Device("A", cloud)
    const b = new Device("B", cloud)
    await settle(a, b)

    expect(cloudRecord(a)).toBeUndefined()
    expect(words(a).enabled).toBe(false)
    expect(words(b).enabled).toBe(false)
  })

  it("carries being turned on, and being turned off again", async () => {
    const a = new Device("A", cloud)
    const b = new Device("B", cloud)
    await settle(a, b)

    await a.edit(turn(true))
    await settle(a, b)
    expect(cloudRecord(a)!.data).toEqual({ enabled: true })
    expect(words(b).enabled).toBe(true)

    await b.edit(turn(false))
    await settle(a, b)
    expect(words(a).enabled).toBe(false)
  })

  it("stays off where a record of it lands that says nothing of it being on", async () => {
    const a = new Device("A", cloud)
    const b = new Device("B", cloud)
    await a.edit((config) => {
      config.selectionToolbar.builtInActions.sentenceAnalysisWords.providerId = "deepseek-default"
    })
    await settle(a, b)

    expect(cloudRecord(a)!.data).toEqual({ providerId: "deepseek-default" })
    expect(words(b)).toEqual({ enabled: false, providerId: "deepseek-default" })
  })

  it("goes back off at a switch to an account that has nothing of it", async () => {
    const device = new Device("D", cloud, { userId: "alice" })
    await device.edit(turn(true))
    await device.sync()

    device.account = accountOf("bob")
    await device.sync()

    expect(words(device).enabled).toBe(false)
    // The others go back on.
    expect(device.config.selectionToolbar.builtInActions.dictionary.enabled).toBe(true)
  })

  it("still sends another action turned off, and lands it", async () => {
    const a = new Device("A", cloud)
    const b = new Device("B", cloud)
    await a.edit((config) => {
      config.selectionToolbar.builtInActions.dictionary.enabled = false
    })
    await settle(a, b)

    expect(a.server().record("builtin_action", BUILT_IN_DICTIONARY_ACTION_ID)!.data).toEqual({
      enabled: false,
    })
    expect(b.config.selectionToolbar.builtInActions.dictionary.enabled).toBe(false)
  })
})

describe("the update that brings the action", () => {
  /** The device updates: its config, as the build before kept it, goes through the migration. */
  function update(device: Device) {
    device.writeUnnoted((config) => {
      const before = structuredClone(config) as any
      delete before.selectionToolbar.builtInActions.sentenceAnalysisWords
      before.selectionToolbar.order = before.selectionToolbar.order.filter(
        (id: string) => id !== WORDS,
      )
      const updated = migrateToV168(before)
      // Another version's migration would pass these tests too: the parse
      // starts an action that has no state the same way.
      expect(updated.selectionToolbar.builtInActions).toHaveProperty("sentenceAnalysisWords")
      return updated
    })
    device.restart()
  }

  // SYNC.md: upgrading the extension never writes anything to the cloud.
  it("sends nothing, whatever model Sentence Analysis runs on", async () => {
    const device = new Device("D", cloud, { context: BEFORE_THE_ACTION })
    const other = new Device("Other", cloud, { context: BEFORE_THE_ACTION })
    await device.edit((config) => {
      config.selectionToolbar.builtInActions.sentenceAnalysis.providerId = "deepseek-default"
      config.selectionToolbar.builtInActions.dictionary.providerId = "openai-default"
    })
    await settle(device, other)
    const since = device.server().requests.length

    update(device)
    await settle(device, other)

    expect(pushedKeys(device, since)).toEqual([])
    expect(cloudRecord(device)).toBeUndefined()
    expect(words(device)).toEqual({ enabled: false, providerId: DEFAULT_BUILT_IN_AI_PROVIDER_ID })
    expect(device.state.unlandable).toEqual({})

    // And the other, still on the build before, is told of nothing to update for.
    expect(other.state.unlandable).toEqual({})
  })

  const placeOf = (device: Device) => {
    const { order } = device.config.selectionToolbar
    return order.slice(order.indexOf(WORDS) - 1, order.indexOf(WORDS) + 2)
  }

  it("gives the action its place in a toolbar nobody arranged, and sends nothing", async () => {
    const device = new Device("D", cloud, { context: BEFORE_THE_ACTION })
    await device.sync()
    const since = device.server().requests.length

    update(device)
    await settle(device, device)

    expect(pushedKeys(device, since)).toEqual([])
    expect(cloudSetting(device, ORDER)).toBeUndefined()
    expect(placeOf(device)).toEqual(["default-sentence-analysis", WORDS, "default-improve-writing"])
  })

  it("gives it its place in an order the user arranged, which the cloud keeps as it is", async () => {
    const device = new Device("D", cloud, { context: BEFORE_THE_ACTION })
    await device.edit((config) => {
      config.selectionToolbar.customActions.push(customAction("mine"))
    })
    await device.edit((config) => {
      config.selectionToolbar = reorderSelectionToolbarItems(config.selectionToolbar, [
        "default-improve-writing",
        "mine",
        "default-sentence-analysis",
        "translate",
      ])
    })
    await device.sync()
    const arranged = cloudSetting(device, ORDER) as string[]
    expect(arranged).not.toContain(WORDS)
    const since = device.server().requests.length

    update(device)
    await settle(device, device)

    expect(pushedKeys(device, since)).toEqual([])
    expect(cloudSetting(device, ORDER)).toEqual(arranged)
    const after = arranged.indexOf("default-sentence-analysis") + 1
    expect(device.config.selectionToolbar.order).toEqual([
      ...arranged.slice(0, after),
      WORDS,
      ...arranged.slice(after),
    ])
  })
})

describe("an order from a build before the action", () => {
  // The other browser's toolbar has no such action, so every order it sends
  // leaves it out. Here it stays after Sentence Analysis, and does not end
  // behind the user's own actions each time.
  it("lands with the action still after Sentence Analysis", async () => {
    const newer = new Device("Newer", cloud)
    const older = new Device("Older", cloud, { context: BEFORE_THE_ACTION })
    await newer.edit((config) => {
      config.selectionToolbar.customActions.push(customAction("mine"))
      turn(true)(config)
    })
    await settle(newer, older)

    await older.edit((config) => {
      config.selectionToolbar = reorderSelectionToolbarItems(config.selectionToolbar, [
        "mine",
        "default-sentence-analysis",
        "translate",
      ])
    })
    await settle(older, newer)

    const sent = cloudSetting(newer, ORDER) as string[]
    expect(sent).not.toContain(WORDS)
    const after = sent.indexOf("default-sentence-analysis") + 1
    expect(newer.config.selectionToolbar.order).toEqual([
      ...sent.slice(0, after),
      WORDS,
      ...sent.slice(after),
    ])
    expect(words(newer).enabled).toBe(true)
  })

  // Accepted (see SYNC.md): the list of what waits in the "more" menu goes
  // whole as well, and the other browser's cannot name the action.
  it("puts the action back on the toolbar once that build changes a pin", async () => {
    const newer = new Device("Newer", cloud)
    const older = new Device("Older", cloud, { context: BEFORE_THE_ACTION })
    await newer.edit((config) => {
      config.selectionToolbar = setSelectionToolbarItemPinned(config.selectionToolbar, WORDS, false)
    })
    await settle(newer, older)
    expect(newer.config.selectionToolbar.unpinned).toContain(WORDS)

    await older.edit((config) => {
      config.selectionToolbar = setSelectionToolbarItemPinned(
        config.selectionToolbar,
        "speak",
        false,
      )
    })
    await settle(older, newer)

    expect(cloudSetting(newer, UNPINNED)).not.toContain(WORDS)
    expect(newer.config.selectionToolbar.unpinned).toContain("speak")
    expect(newer.config.selectionToolbar.unpinned).not.toContain(WORDS)
  })
})

describe("a build from before the action", () => {
  it("holds its record back, sends nothing for it, and takes it once updated", async () => {
    const newer = new Device("Newer", cloud)
    const older = new Device("Older", cloud, { context: BEFORE_THE_ACTION })
    await settle(newer, older)
    await newer.edit((config) => {
      turn(true)(config)
      config.selectionToolbar.builtInActions.dictionary.enabled = false
    })
    const record = () => structuredClone(cloudRecord(newer)!)
    await newer.sync()
    const sent = record()

    const since = older.server().requests.length
    await settle(older, older)

    expect(older.state.unlandable[recordKey("builtin_action", WORDS)]).toBe(true)
    expect(pushedKeys(older, since)).toEqual([])
    expect(record()).toEqual(sent)
    // What it does know came with the same pull.
    expect(older.config.selectionToolbar.builtInActions.dictionary.enabled).toBe(false)
    expect(words(older).enabled).toBe(false)

    // Its own changes still go up, and leave the record alone.
    await older.edit((config) => {
      config.selectionToolbar.builtInActions.dictionary.enabled = true
    })
    await settle(older, newer)
    expect(record()).toEqual(sent)
    expect(words(newer).enabled).toBe(true)
    expect(newer.config.selectionToolbar.builtInActions.dictionary.enabled).toBe(true)

    older.restart()
    const sinceUpdate = older.server().requests.length
    await settle(older, older)
    expect(words(older).enabled).toBe(true)
    expect(pushedKeys(older, sinceUpdate)).toEqual([])
    expect(record()).toEqual(sent)
  })
})
