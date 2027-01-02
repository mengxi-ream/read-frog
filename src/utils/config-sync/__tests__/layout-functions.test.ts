import type { SyncFormatContext } from "../changes"
import { beforeEach, describe, expect, it } from "vitest"
import { CUSTOM_ACTION_TEMPLATES } from "@/utils/constants/custom-action-templates"
import { DEFAULT_FORMAT_CONTEXT, isLockedRecord, lockedRecordKeys } from "../changes"
import { customAction, Device, FakeClock, FakeCloud, findAction, settle } from "./harness"
import { pushedChanges, pushedKeys } from "./settings-harness"

// An AI action whose layout calls a function, on a build that knows functions
// and on one from before them, which cannot compile such a layout.

let cloud: FakeCloud

beforeEach(() => {
  cloud = new FakeCloud(new FakeClock())
})

/** A build of format 1: it marks no value, and holds back what is marked. */
const BEFORE_FUNCTIONS: SyncFormatContext = {
  ...DEFAULT_FORMAT_CONTEXT,
  format: 1,
  kinds: DEFAULT_FORMAT_CONTEXT.kinds.map((kind) =>
    kind.kind === "ai_action" ? { ...kind, minFormatOf: undefined } : kind,
  ),
}

const SHARED = "<p>{{ Meaning }}</p>"
const RESET = "<b>{{ Word }}</b><p>{{ Meaning }}</p>"
const CALLS =
  '{% assign found = "notebase.find" | call: notebase: "nb", values: Word %}<p>{{ found[0].show }}</p>'
const KEY = "ai_action/x"

const layoutOf = (device: Device, id = "x") => findAction(device.config, id)?.layout

function setLayout(device: Device, layout: string, id = "x") {
  return device.edit((config) => {
    findAction(config, id)!.layout = layout
  })
}

/** The formats a device's pushes said the layout of `id` needs, in order. */
function layoutFormats(device: Device, id = "x", since = 0) {
  return pushedChanges(device, since)
    .filter((change) => change.id === id && change.fields?.layout)
    .map((change) => (change.fields!.layout as { minFormat?: number }).minFormat ?? 1)
}

/** Both have the action "x" with a layout either build can draw. */
async function setUp() {
  const newer = new Device("Newer", cloud)
  const older = new Device("Older", cloud, { context: BEFORE_FUNCTIONS })
  await newer.edit((config) => {
    config.selectionToolbar.customActions.push(customAction("x", "Explain", { layout: SHARED }))
  })
  await settle(newer, older)
  expect(layoutOf(older)).toBe(SHARED)
  return { newer, older }
}

/** What the older build's pages show as "Available after update". */
const needsUpdate = (device: Device) => lockedRecordKeys(device.state, () => true, BEFORE_FUNCTIONS)

describe("a layout that calls a function, next to a build from before functions", () => {
  it("says it needs format 2, and the other fields and layouts say nothing", async () => {
    const { newer } = await setUp()
    const since = newer.server().requests.length
    await newer.edit((config) => {
      Object.assign(findAction(config, "x")!, { name: "Look up", layout: CALLS })
      config.selectionToolbar.customActions.push(
        customAction("text", "Text", { layout: "<p>{{ Meaning }} | call: me</p>" }),
      )
    })
    await newer.sync()

    const [change] = pushedChanges(newer, since).filter(({ id }) => id === "x")
    expect(change!.fields).toEqual({
      name: { value: "Look up", editedAt: expect.any(String) },
      layout: { value: CALLS, editedAt: expect.any(String), minFormat: 2 },
    })
    expect(newer.server().record("ai_action", "x")!.minFormat).toBe(2)
    expect(layoutFormats(newer, "text")).toEqual([1])
    expect(newer.server().record("ai_action", "text")!.minFormat).toBe(1)
  })

  it("leaves the older build the layout it has, to update for, and sends none of its changes", async () => {
    const { newer, older } = await setUp()
    await setLayout(newer, CALLS)
    await settle(newer, older)
    expect(layoutOf(older)).toBe(SHARED)
    expect(needsUpdate(older)).toEqual([KEY])

    // The reset that used to take the layout from the newer build.
    const since = older.server().requests.length
    await setLayout(older, RESET)
    await settle(older, newer)
    expect(pushedKeys(older, since)).toEqual([])
    expect(layoutOf(newer)).toBe(CALLS)
  })

  // The two were changed apart, and the newer build synced first.
  it.each(["before", "after"])(
    "keeps the layout from a change the older build made %s it, offline",
    async (when) => {
      const { newer, older } = await setUp()
      if (when === "before") await setLayout(older, RESET)
      await setLayout(newer, CALLS)
      if (when === "after") await setLayout(older, RESET)
      await newer.sync()

      await settle(older, newer)
      expect(layoutOf(newer)).toBe(CALLS)
      expect(newer.server().record("ai_action", "x")!.data.layout).toBe(CALLS)
      // The older build keeps what its user last saw there.
      expect(layoutOf(older)).toBe(RESET)
      expect(needsUpdate(older)).toEqual([KEY])
    },
  )

  // Nothing said yet that the action needs a newer build: the later change
  // wins, as between any two builds.
  it.each([
    { later: "newer", ends: CALLS, locked: [KEY] },
    { later: "older", ends: RESET, locked: [] },
  ])("goes by the times when the older build synced first, the $later one's later", async (row) => {
    const { newer, older } = await setUp()
    if (row.later === "older") await setLayout(newer, CALLS)
    await setLayout(older, RESET)
    if (row.later === "newer") await setLayout(newer, CALLS)
    await older.sync()

    await settle(newer, older)
    expect(layoutOf(newer)).toBe(row.ends)
    expect(layoutOf(older)).toBe(RESET)
    expect(needsUpdate(older)).toEqual(row.locked)
  })

  it("stays held back while it is typed and does not parse", async () => {
    const { newer, older } = await setUp()
    await setLayout(newer, CALLS)
    await settle(newer, older)
    const since = newer.server().requests.length
    await setLayout(newer, `${CALLS}{% if found`)
    await settle(newer, older)

    expect(layoutFormats(newer, "x", since)).toEqual([2])
    expect(layoutOf(older)).toBe(SHARED)
    expect(needsUpdate(older)).toEqual([KEY])
  })

  it("comes to the older build again once it calls no function", async () => {
    const { newer, older } = await setUp()
    await setLayout(newer, CALLS)
    await settle(newer, older)
    await setLayout(newer, RESET)
    await settle(newer, older)

    expect(layoutFormats(newer)).toEqual([1, 2, 1])
    expect(newer.server().record("ai_action", "x")!.minFormat).toBe(1)
    expect(layoutOf(older)).toBe(RESET)
    expect(needsUpdate(older)).toEqual([])
    // Its own changes go again too.
    await setLayout(older, SHARED)
    await settle(older, newer)
    expect(layoutOf(newer)).toBe(SHARED)
  })

  it("lands once the older build is updated, which sends nothing for it", async () => {
    const { newer, older } = await setUp()
    await setLayout(newer, CALLS)
    await settle(newer, older)
    await setLayout(older, RESET)

    older.restart()
    const since = older.server().requests.length
    await settle(older, newer)
    expect(pushedKeys(older, since)).toEqual([])
    expect(layoutOf(older)).toBe(CALLS)
    expect(isLockedRecord(older.state, KEY)).toBe(false)
  })

  it("keeps an action made from the template with functions off the older build, to update for", async () => {
    const { newer, older } = await setUp()
    const template = CUSTOM_ACTION_TEMPLATES.find(({ id }) => id === "sentence-analysis-words")!
    const made = { ...template.createAction("p"), id: "made" }
    await newer.edit((config) => {
      config.selectionToolbar.customActions.push(made)
    })
    await settle(newer, older)

    expect(layoutFormats(newer, "made")).toEqual([2])
    expect(findAction(older.config, "made")).toBeUndefined()
    expect(needsUpdate(older)).toEqual(["ai_action/made"])
    // Its other actions are as they were.
    expect(layoutOf(older)).toBe(SHARED)
    older.restart()
    await older.sync()
    expect(layoutOf(older, "made")).toBe(made.layout)
  })
})

// The format went up for the layouts that call a function alone.
it("sends what it sent before, with nothing to update for, where no layout calls a function", async () => {
  // Made once: their ids are random.
  const actions = CUSTOM_ACTION_TEMPLATES.filter(({ id }) => id !== "sentence-analysis-words").map(
    ({ id, createAction }) => ({ ...createAction("p"), id }),
  )

  /** What two devices of one account ask of the cloud through a few changes. */
  async function requestsOf(context: SyncFormatContext) {
    const account = new FakeCloud(new FakeClock())
    const a = new Device("A", account, { context })
    const b = new Device("B", account, { context: BEFORE_FUNCTIONS })
    for (const action of actions) {
      await a.edit((config) => {
        config.selectionToolbar.customActions.push(action)
      })
    }
    await settle(a, b)
    await setLayout(a, "<p>| call: {{ Meaning }}{% if", "dictionary")
    await settle(a, b)
    await setLayout(b, SHARED, "dictionary")
    await a.edit((config) => {
      const { builtInActions, customActions } = config.selectionToolbar
      builtInActions.sentenceAnalysisWords.enabled = true
      findAction(config, "sentence-analysis")!.name = "Renamed"
      config.selectionToolbar.customActions = customActions.filter(({ id }) => id !== "blank")
    })
    await settle(a, b)

    for (const device of [a, b]) {
      expect(lockedRecordKeys(device.state, () => true, BEFORE_FUNCTIONS)).toEqual([])
    }
    expect(a.server().pushCount).toBeGreaterThan(3)
    return a.server().requests.map(({ op, input }) => {
      const { format: _format, datasetId: _datasetId, ...rest } = input as Record<string, unknown>
      return { op, ...rest }
    })
  }

  expect(await requestsOf(DEFAULT_FORMAT_CONTEXT)).toEqual(await requestsOf(BEFORE_FUNCTIONS))
})
