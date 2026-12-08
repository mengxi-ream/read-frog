import type { ConfigSyncAccount } from "../engine"
import type { ConfigSyncPlan } from "../scheduler"
import type { Config } from "@/types/config/config"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { DEFAULT_FORMAT_CONTEXT } from "../changes"
import {
  CONFIG_SYNC_DUE_ALARM,
  CONFIG_SYNC_FORMAT,
  CONFIG_SYNC_INTERVAL_ALARM,
  CONFIG_SYNC_INTERVAL_MINUTES,
  CONFIG_SYNC_OPEN_MIN_INTERVAL_MS,
  CONFIG_SYNC_PLAN_RECHECK_MS,
  CONFIG_SYNC_PUSH_DELAY_MS,
  CONFIG_SYNC_RETRY_ALARM,
} from "../constants"
import { expectConfigWrite } from "../own-writes"
import { ConfigSyncService } from "../service"
import {
  accountOf,
  customAction,
  defaultConfig,
  Device,
  FakeClock,
  FakeCloud,
  findAction,
  settle,
} from "./harness"

// When the background syncs, on a fake clock: the requests it sends, and the
// ones it must not.

class FakeAlarms {
  readonly alarms = new Map<string, { when?: number; periodInMinutes?: number }>()
  readonly created: Array<{ name: string; when?: number; periodInMinutes?: number }> = []
  get = vi.fn<(name: string) => Promise<unknown>>(async (name) => this.alarms.get(name))
  create = vi.fn<
    (name: string, info: { when?: number; periodInMinutes?: number }) => Promise<void>
  >(async (name, info) => {
    this.alarms.set(name, info)
    this.created.push({ name, ...info })
  })

  clear = vi.fn<(name: string) => Promise<boolean>>(async (name) => this.alarms.delete(name))
}

let clock: FakeClock
let cloud: FakeCloud

beforeEach(() => {
  vi.useFakeTimers()
  clock = new FakeClock()
  cloud = new FakeCloud(clock)
})

afterEach(() => {
  vi.useRealTimers()
})

interface RigOptions {
  beta?: boolean
  signedIn?: boolean
  plan?: ConfigSyncPlan | null
  device?: Device
}

function rig(options: RigOptions = {}) {
  const device = options.device ?? new Device("D", cloud)
  device.config.betaExperience.cloudSync = options.beta ?? true
  const alarms = new FakeAlarms()
  const session = { signedIn: options.signedIn ?? true, digest: "session-1" }
  const fetchAccount = vi.fn<() => Promise<ConfigSyncAccount | null>>(async () =>
    session.signedIn ? accountOf("alice") : null,
  )
  const readPlan = vi.fn<() => Promise<ConfigSyncPlan | null>>(async () => options.plan ?? "pro")
  // Each list of locked records the background kept for the pages.
  const locked: string[][] = []
  const make = () =>
    new ConfigSyncService({
      engine: device.engine,
      now: clock.now,
      clientVersion: device.clientVersion,
      readBetaEnabled: async () => device.config.betaExperience.cloudSync,
      probeSession: async () => ({
        mayBeSignedIn: session.signedIn,
        digest: session.signedIn ? session.digest : null,
      }),
      fetchAccount,
      readPlan,
      alarms,
      writeLocked: async (keys) => {
        locked.push([...keys])
      },
    })
  const server = cloud.server("alice")
  return { device, alarms, session, fetchAccount, readPlan, server, locked, service: make(), make }
}

async function wait(ms: number) {
  clock.advance(ms)
  await vi.advanceTimersByTimeAsync(ms)
}

/** A change the user makes, as the background's storage watcher reports it. */
async function userEdit(
  setup: ReturnType<typeof rig>,
  change: (config: Config) => void,
): Promise<void> {
  const previous = structuredClone(setup.device.config)
  setup.device.writeUnnoted(change, { touch: true })
  await setup.service.onConfigChanged(structuredClone(setup.device.config), previous)
}

/** What Google Drive sync brought, which the background writes as no change of the user's. */
async function driveWrite(
  setup: ReturnType<typeof rig>,
  change: (config: Config) => void,
): Promise<void> {
  const previous = structuredClone(setup.device.config)
  setup.device.writeUnnoted(change)
  expectConfigWrite(setup.device.config, "drive")
  await setup.service.onConfigChanged(structuredClone(setup.device.config), previous)
}

describe("pushing changes", () => {
  it("pushes a run of changes once, 5 seconds after the last", async () => {
    const setup = rig()
    for (const id of ["a", "b", "c"]) {
      await userEdit(setup, (config) => {
        config.selectionToolbar.customActions.push(customAction(id))
      })
      await wait(2_000)
    }
    expect(setup.server.requests).toHaveLength(0)

    await wait(CONFIG_SYNC_PUSH_DELAY_MS)
    await setup.service.idle()
    expect(setup.server.pushCount).toBe(1)
    // The three actions, and the toolbar's order, which names them.
    expect(setup.server.records.size).toBe(4)
    expect(setup.alarms.alarms.has(CONFIG_SYNC_DUE_ALARM)).toBe(false)
  })

  it("pushes a due change from the alarm when the background stopped before its timer", async () => {
    const setup = rig()
    await userEdit(setup, (config) => {
      config.selectionToolbar.customActions.push(customAction("a"))
    })
    // A new background: the timer is gone with the old one.
    setup.service.dispose()
    const restarted = setup.make()
    await restarted.start()
    await wait(60_000)
    expect(setup.server.requests).toHaveLength(0)

    await restarted.onAlarm(CONFIG_SYNC_DUE_ALARM)
    await restarted.idle()
    expect(setup.server.pushCount).toBe(1)
  })
})

describe("the locked records", () => {
  it("are locked only while sync is on, Beta and the switch", async () => {
    const setup = rig()
    await setup.device.engine.update((state) => {
      state.unlandable["ai_action/x"] = true
    })
    await setup.service.start()
    expect(setup.locked.at(-1)).toEqual(["ai_action/x"])

    await userEdit(setup, (config) => {
      config.betaExperience.cloudSync = false
    })
    expect(setup.locked.at(-1)).toEqual([])
    await userEdit(setup, (config) => {
      config.betaExperience.cloudSync = true
    })
    expect(setup.locked.at(-1)).toEqual(["ai_action/x"])

    await setup.service.setEnabled(false)
    expect(setup.locked.at(-1)).toEqual([])
    await setup.service.setEnabled(true)
    expect(setup.locked.at(-1)).toEqual(["ai_action/x"])
  })

  it("stay unlocked when Beta goes off while a sync waits for the cloud", async () => {
    const setup = rig()
    await setup.device.engine.update((state) => {
      state.unlandable["ai_action/x"] = true
    })
    await setup.service.start()

    setup.device.duringNextPull = () =>
      userEdit(setup, (config) => {
        config.betaExperience.cloudSync = false
      })
    await setup.service.request("manual")

    expect(setup.locked.at(-1)).toEqual([])
  })

  it("are cleared by a background that starts with Beta off", async () => {
    const setup = rig({ beta: false })

    await setup.service.start()

    expect(setup.locked).toEqual([[]])
  })

  // With the switch off the pages let the user edit an action that needs a
  // newer build. Nothing notes that edit, though another record's is noted.
  it("take no change made with the switch off, which the update replaces", async () => {
    const setup = rig()
    const other = new Device("Other", cloud)
    await other.edit((config) => {
      config.selectionToolbar.customActions.push(customAction("x", "X"), customAction("y", "Y"))
    })
    await settle(other, setup.device)
    expect(await setup.service.request("manual")).toEqual({ status: "synced" })
    // As a newer build would leave it: marked for its format, with another name.
    const newer = CONFIG_SYNC_FORMAT + 1
    const stored = setup.server.record("ai_action", "x")!
    setup.server.rev += 1
    Object.assign(stored, {
      minFormat: newer,
      rev: setup.server.rev,
      data: { ...stored.data, name: "From a newer build" },
      fieldTimes: { ...stored.fieldTimes, name: new Date(clock.now()).toISOString() },
    })
    expect(await setup.service.request("manual")).toEqual({ status: "synced" })
    expect(setup.locked.at(-1)).toEqual(["ai_action/x"])

    await setup.service.setEnabled(false)
    expect(setup.locked.at(-1)).toEqual([])
    await userEdit(setup, (config) => {
      findAction(config, "x")!.name = "Edited here"
      findAction(config, "y")!.name = "Y, edited here"
    })
    expect(Object.keys(setup.device.state.pending)).toEqual(["ai_action/y"])
    await setup.service.setEnabled(true)
    await setup.service.idle()

    expect(setup.server.record("ai_action", "y")!.data.name).toBe("Y, edited here")
    expect(setup.server.record("ai_action", "x")!.data.name).toBe("From a newer build")
    expect(findAction(setup.device.config, "x")!.name).toBe("Edited here")
    expect(setup.locked.at(-1)).toEqual(["ai_action/x"])

    setup.device.restart({ ...DEFAULT_FORMAT_CONTEXT, format: newer })
    await setup.device.sync()
    expect(findAction(setup.device.config, "x")!.name).toBe("From a newer build")
  })
})

describe("the recovery reset", () => {
  // It comes while the sync asks the server who is signed in.
  async function resetWhileAsking(answer: () => ConfigSyncAccount | null) {
    const setup = rig()
    await userEdit(setup, (config) => {
      config.selectionToolbar.customActions.push(customAction("x"))
    })
    await setup.service.request("manual")
    // The action, and the toolbar's order, which names it.
    expect(setup.server.records.size).toBe(2)
    await setup.device.engine.update((state) => {
      state.session = null
    })
    setup.fetchAccount.mockImplementationOnce(async () => {
      await setup.service.resetForReinstall(defaultConfig())
      return answer()
    })
    return setup
  }

  it("lands nothing of a sync that was asking who is signed in", async () => {
    const setup = await resetWhileAsking(() => accountOf("alice"))

    await setup.service.request("manual")

    expect(setup.device.actions()).toHaveLength(0)
    expect(setup.device.state).toMatchObject({
      accountId: null,
      datasetId: null,
      knownRev: null,
      base: {},
      session: null,
    })
  })

  it("records no failure of a sync that could not ask", async () => {
    const setup = await resetWhileAsking(() => {
      throw new Error("offline")
    })

    await setup.service.request("manual")

    expect(setup.device.state).toMatchObject({ failures: 0, lastError: null, nextRetryAt: null })
  })

  // The reset is still to come in the queue of steps when the sync's request fails.
  for (const failure of ["failed", "signed_out"] as const) {
    it(`records nothing of a request that failed as it came (${failure})`, async () => {
      const setup = rig()
      await setup.service.request("manual")
      setup.device.duringNextPull = async () => {
        setup.server.failures.push(failure)
        let release!: () => void
        void setup.device.engine.update(
          () =>
            new Promise<void>((resolve) => {
              release = resolve
            }),
        )
        void setup.service.resetForReinstall(defaultConfig())
        setTimeout(() => release(), 1)
      }

      const outcome = setup.service.request("manual")
      await vi.advanceTimersByTimeAsync(10)
      await outcome
      await setup.service.idle()

      expect(setup.device.state).toMatchObject({
        accountId: null,
        failures: 0,
        lastError: null,
        nextRetryAt: null,
        stop: null,
      })
      expect(setup.alarms.alarms.has(CONFIG_SYNC_RETRY_ALARM)).toBe(false)
    })
  }
})

describe("a stop for being signed out", () => {
  // The server refused the session once, while the browser is still signed in.
  async function stoppedOnce() {
    const setup = rig()
    setup.server.failures.push("signed_out")
    expect(await setup.service.request("manual")).toEqual({
      status: "failed",
      kind: "signed_out",
    })
    expect(setup.device.state.stop?.reason).toBe("signed_out")
    return setup
  }

  it("ends when the user asks for a sync and is signed in after all", async () => {
    const setup = await stoppedOnce()

    expect(await setup.service.request("manual")).toEqual({ status: "synced" })
    expect(setup.device.state.stop).toBeNull()
  })

  it("holds when the user is signed out", async () => {
    const setup = await stoppedOnce()
    setup.session.signedIn = false

    expect(await setup.service.request("manual")).toEqual({ status: "skipped", reason: "stopped" })
    expect(setup.device.state.stop?.reason).toBe("signed_out")
  })
})

describe("opening the popup or the options page", () => {
  it("syncs once, and not again within a minute", async () => {
    const setup = rig()
    await setup.service.request("open", "pro")
    expect(setup.server.requests).toHaveLength(1)

    await wait(CONFIG_SYNC_OPEN_MIN_INTERVAL_MS / 2)
    expect(await setup.service.request("open", "pro")).toEqual({
      status: "skipped",
      reason: "recent",
    })
    expect(setup.server.requests).toHaveLength(1)

    await wait(CONFIG_SYNC_OPEN_MIN_INTERVAL_MS)
    await setup.service.request("open", "pro")
    expect(setup.server.requests).toHaveLength(2)
  })

  it("runs exactly once more for triggers that come during a sync", async () => {
    const setup = rig()
    const first = setup.service.request("manual", "pro")
    const second = setup.service.request("manual", "pro")
    const third = setup.service.request("startup")
    await Promise.all([first, second, third])
    // The first sync pulls; the one run after it pulls again.
    expect(setup.server.pullCount).toBe(2)
  })
})

describe("the background starting", () => {
  it("sends nothing when it starts, whatever is waiting", async () => {
    const setup = rig()
    await userEdit(setup, (config) => {
      config.selectionToolbar.customActions.push(customAction("a"))
    })
    setup.service.dispose()
    for (let restart = 0; restart < 5; restart++) {
      const service = setup.make()
      await service.start()
      await wait(1_000)
      await service.idle()
      service.dispose()
    }
    expect(setup.server.requests).toHaveLength(0)
    // The 15-minute alarm is made once, never moved by a restart.
    expect(
      setup.alarms.created.filter((alarm) => alarm.name === CONFIG_SYNC_INTERVAL_ALARM),
    ).toEqual([{ name: CONFIG_SYNC_INTERVAL_ALARM, periodInMinutes: CONFIG_SYNC_INTERVAL_MINUTES }])
  })
})

describe("failures", () => {
  it("waits 1, 2, 4, 8… minutes after failures, an hour at most", async () => {
    const setup = rig()
    setup.server.failures.push(...Array.from({ length: 9 }, () => "failed" as const))
    const waits: number[] = []
    await setup.service.request("manual", "pro")
    for (let attempt = 0; attempt < 8; attempt++) {
      const retry = setup.alarms.alarms.get(CONFIG_SYNC_RETRY_ALARM)!
      waits.push((retry.when! - clock.now()) / 60_000)
      // Nothing goes before then.
      expect(await setup.service.request("interval")).toEqual({
        status: "skipped",
        reason: "waiting_retry",
      })
      await wait(retry.when! - clock.now())
      await setup.service.onAlarm(CONFIG_SYNC_RETRY_ALARM)
    }
    expect(waits).toEqual([1, 2, 4, 8, 16, 32, 60, 60])
    expect(setup.server.requests).toHaveLength(9)
  })

  it("waits for resetAt when rate limited", async () => {
    const setup = rig()
    setup.server.failures.push("rate_limited")
    await setup.service.request("manual", "pro")
    expect(await setup.service.request("manual", "pro")).toEqual({
      status: "skipped",
      reason: "rate_limited",
    })
    expect(setup.server.requests).toHaveLength(1)
    await wait(30_000)
    await setup.service.onAlarm(CONFIG_SYNC_RETRY_ALARM)
    expect(setup.server.requests).toHaveLength(2)
  })

  it("ends the pause for a rate limit with a run that fails otherwise after it", async () => {
    const setup = rig()
    setup.server.failures.push("rate_limited", "failed")
    await setup.service.request("manual", "pro")
    const pausedUntil = setup.device.state.rateLimitedUntil!
    await wait(pausedUntil - clock.now())

    await setup.service.onAlarm(CONFIG_SYNC_RETRY_ALARM)

    expect(setup.server.requests).toHaveLength(2)
    expect(setup.device.state).toMatchObject({
      rateLimitedUntil: null,
      lastError: { code: "failed" },
      nextRetryAt: clock.now() + 60_000,
    })
  })

  it("stops for an outdated version until the extension is updated", async () => {
    const setup = rig()
    setup.server.failures.push("outdated")
    await setup.service.request("manual", "pro")
    for (const trigger of ["open", "interval", "manual", "signed_in", "startup"] as const) {
      await wait(CONFIG_SYNC_OPEN_MIN_INTERVAL_MS * 2)
      await setup.service.request(trigger, "pro")
    }
    expect(setup.server.requests).toHaveLength(1)

    const updated = new Device("D", cloud, { clientVersion: "1.71.0" })
    updated.storedState = setup.device.storedState
    const after = rig({ device: updated })
    await after.service.request("startup")
    expect(setup.server.requests).toHaveLength(2)
  })

  it("stops for the plan, and looks at it again once a day", async () => {
    const setup = rig({ plan: "free" })
    setup.server.failures.push("subscription")
    await setup.service.request("manual")
    expect(setup.server.requests).toHaveLength(1)

    for (let tick = 0; tick < 4 * 23; tick++) {
      await wait(15 * 60_000)
      await setup.service.onAlarm(CONFIG_SYNC_INTERVAL_ALARM)
    }
    expect(setup.readPlan).not.toHaveBeenCalled()
    await wait(CONFIG_SYNC_PLAN_RECHECK_MS)
    await setup.service.onAlarm(CONFIG_SYNC_INTERVAL_ALARM)
    expect(setup.readPlan).toHaveBeenCalledTimes(1)
    expect(setup.server.requests).toHaveLength(1)

    // Upgraded on the website: the next daily look syncs.
    setup.readPlan.mockResolvedValue("pro")
    await wait(CONFIG_SYNC_PLAN_RECHECK_MS)
    await setup.service.onAlarm(CONFIG_SYNC_INTERVAL_ALARM)
    expect(setup.server.requests).toHaveLength(2)
  })

  it("keeps a free account stopped when it signs in again, and looks a day after that", async () => {
    const hour = 60 * 60_000
    const setup = rig({ plan: "free" })
    setup.server.failures.push("subscription")
    await setup.service.request("manual")

    await wait(12 * hour)
    setup.session.digest = "session-2"
    await setup.service.onSessionChanged()
    expect(setup.readPlan).toHaveBeenCalledTimes(1)
    expect(setup.server.requests).toHaveLength(1)

    // A day after the refusal, but not after the sign-in's look: no look yet.
    await wait(CONFIG_SYNC_PLAN_RECHECK_MS - hour)
    await setup.service.onAlarm(CONFIG_SYNC_INTERVAL_ALARM)
    expect(setup.readPlan).toHaveBeenCalledTimes(1)
    await wait(2 * hour)
    await setup.service.onAlarm(CONFIG_SYNC_INTERVAL_ALARM)
    expect(setup.readPlan).toHaveBeenCalledTimes(2)
    expect(setup.server.requests).toHaveLength(1)
  })

  it("looks at the plan again at the next alarm when the daily look could not read it", async () => {
    const setup = rig({ plan: "free" })
    setup.server.failures.push("subscription")
    await setup.service.request("manual")
    await wait(CONFIG_SYNC_PLAN_RECHECK_MS)
    setup.readPlan.mockRejectedValueOnce(new Error("offline"))
    await setup.service.onAlarm(CONFIG_SYNC_INTERVAL_ALARM)
    expect(setup.readPlan).toHaveBeenCalledTimes(1)

    // Upgraded on the website meanwhile.
    setup.readPlan.mockResolvedValue("pro")
    await wait(15 * 60_000)
    await setup.service.onAlarm(CONFIG_SYNC_INTERVAL_ALARM)
    expect(setup.readPlan).toHaveBeenCalledTimes(2)
    expect(setup.server.requests).toHaveLength(2)
  })

  // Both come while a sync runs, and go as one run after it.
  it("ends on a sign-in that joins a run waiting with a page's free plan", async () => {
    const setup = rig({ plan: "free" })
    setup.server.failures.push("subscription")
    await setup.service.request("manual")
    setup.readPlan.mockResolvedValue("pro")

    await Promise.all([
      setup.service.request("manual"),
      setup.service.request("open", "free"),
      setup.service.request("signed_in"),
    ])

    expect(setup.readPlan).toHaveBeenCalledTimes(1)
    expect(setup.device.state.stop).toBeNull()
    expect(setup.server.requests).toHaveLength(2)
  })

  it("ends with a paid plan a run waiting has, whatever plan a page joins it with", async () => {
    const setup = rig({ plan: "free" })
    setup.server.failures.push("subscription")
    await setup.service.request("manual")

    await Promise.all([
      setup.service.request("manual"),
      setup.service.request("interval", "pro"),
      setup.service.request("open", null),
    ])

    expect(setup.device.state.stop).toBeNull()
    expect(setup.server.requests).toHaveLength(2)
  })
})

describe("the four conditions", () => {
  async function everyTrigger(setup: ReturnType<typeof rig>, plan?: ConfigSyncPlan) {
    await userEdit(setup, (config) => {
      config.selectionToolbar.customActions.push(customAction("a"))
    })
    await wait(CONFIG_SYNC_PUSH_DELAY_MS)
    await setup.service.idle()
    for (const trigger of [
      "startup",
      "open",
      "interval",
      "retry",
      "due",
      "signed_in",
      "enabled",
      "manual",
    ] as const) {
      await wait(CONFIG_SYNC_OPEN_MIN_INTERVAL_MS * 2)
      await setup.service.request(trigger, plan)
    }
    for (const alarm of [
      CONFIG_SYNC_INTERVAL_ALARM,
      CONFIG_SYNC_RETRY_ALARM,
      CONFIG_SYNC_DUE_ALARM,
    ]) {
      await setup.service.onAlarm(alarm)
    }
    await setup.service.onSessionChanged()
    await setup.service.idle()
  }

  it("sends nothing with Beta off", async () => {
    const setup = rig({ beta: false })
    await everyTrigger(setup, "pro")
    expect(setup.server.requests).toHaveLength(0)
    expect(setup.fetchAccount).not.toHaveBeenCalled()
  })

  it("sends nothing signed out", async () => {
    const setup = rig({ signedIn: false })
    await everyTrigger(setup, "pro")
    expect(setup.server.requests).toHaveLength(0)
    expect(setup.fetchAccount).not.toHaveBeenCalled()
  })

  it("stops at the server's first refusal on a free plan the pages read, then sends nothing", async () => {
    const setup = rig({ plan: "free" })
    setup.server.failures.push("subscription")
    // The popup or the options page opens, having read the plan: a page's plan
    // stops nothing, the server's refusal does.
    expect(await setup.service.request("open", "free")).toEqual({
      status: "failed",
      kind: "subscription",
    })
    expect(setup.device.state.stop?.reason).toBe("subscription")
    await everyTrigger(setup, "free")
    expect(setup.server.requests).toHaveLength(1)
  })

  it("keeps syncing when a page reports the free plan it read before the user paid", async () => {
    const setup = rig({ plan: "free" })
    setup.server.failures.push("subscription")
    await setup.service.request("open", "free")
    expect(setup.device.state.stop?.reason).toBe("subscription")

    // The user pays, and the options page reads the plan as paid.
    await wait(CONFIG_SYNC_OPEN_MIN_INTERVAL_MS * 2)
    await setup.service.request("open", "ultra")
    expect(setup.device.state.stop).toBeNull()
    // The popup, open since before, mounts again and reports the Free it kept.
    await setup.service.request("open", "free")
    expect(setup.device.state.stop).toBeNull()

    const pushes = setup.server.pushCount
    await userEdit(setup, (config) => {
      config.selectionToolbar.customActions.push(customAction("after-paying"))
    })
    await wait(CONFIG_SYNC_PUSH_DELAY_MS)
    await setup.service.idle()
    expect(setup.server.pushCount).toBe(pushes + 1)
  })

  it("ends a stop for the plan when a page reads a paid one", async () => {
    const setup = rig({ plan: "free" })
    setup.server.failures.push("subscription")
    await setup.service.request("manual")
    expect(setup.device.state.stop?.reason).toBe("subscription")
    const requests = setup.server.requests.length

    await wait(CONFIG_SYNC_OPEN_MIN_INTERVAL_MS * 2)
    expect(await setup.service.request("open", "pro")).toEqual({ status: "synced" })
    expect(setup.server.requests.length).toBeGreaterThan(requests)
    expect(setup.device.state.stop).toBeNull()
  })

  it("ends a stop for the plan when the switch goes on with a paid plan the page read", async () => {
    const setup = rig({ plan: "free" })
    setup.server.failures.push("subscription")
    await setup.service.request("manual")
    expect(setup.device.state.stop?.reason).toBe("subscription")

    // The user paid in another tab, came back to the options page, and turns
    // the switch off and on.
    await setup.service.setEnabled(false)
    expect(await setup.service.setEnabled(true, "pro")).toEqual({ status: "synced" })
    expect(setup.device.state.stop).toBeNull()
  })

  it("keeps a stop for the plan when the switch goes on with a free plan the page read", async () => {
    const setup = rig({ plan: "free" })
    setup.server.failures.push("subscription")
    await setup.service.request("manual")
    const requests = setup.server.requests.length

    await setup.service.setEnabled(false)
    expect(await setup.service.setEnabled(true, "free")).toEqual({
      status: "skipped",
      reason: "free_plan",
    })
    expect(setup.server.requests).toHaveLength(requests)
    expect(setup.device.state.stop?.reason).toBe("subscription")
  })

  it("stops after the server's first refusal on a free plan nobody read", async () => {
    const setup = rig({ plan: "free" })
    setup.server.failures.push("subscription")
    await everyTrigger(setup)
    expect(setup.server.requests).toHaveLength(1)
  })

  it("sends nothing with the switch off", async () => {
    const setup = rig()
    await setup.service.setEnabled(false)
    await everyTrigger(setup, "pro")
    expect(setup.server.requests).toHaveLength(0)
  })

  it("syncs at once when the switch goes back on", async () => {
    const setup = rig()
    await setup.service.setEnabled(false)
    await everyTrigger(setup, "pro")
    await setup.service.setEnabled(true)
    expect(setup.server.pushCount).toBe(1)
  })

  it("asks the server who is signed in only when the session changes", async () => {
    const setup = rig()
    await setup.service.request("manual", "pro")
    await wait(CONFIG_SYNC_OPEN_MIN_INTERVAL_MS * 2)
    await setup.service.request("open", "pro")
    await setup.service.onSessionChanged()
    expect(setup.fetchAccount).toHaveBeenCalledTimes(1)

    setup.session.digest = "session-2"
    await setup.service.onSessionChanged()
    expect(setup.fetchAccount).toHaveBeenCalledTimes(2)
  })
})

describe("another account signing in while a sync is on its way", () => {
  // Signing in as Bob on the website with no sign-out first: the session
  // cookies change, and the sync's requests from then on go out as Bob.
  function signInAsBob(setup: ReturnType<typeof rig>) {
    setup.session.digest = "session-bob"
    setup.fetchAccount.mockImplementation(async () => accountOf("bob"))
    setup.device.account = accountOf("bob")
  }

  const moments = [
    {
      name: "the pull",
      async arm(setup: ReturnType<typeof rig>) {
        setup.device.duringNextPull = async () => signInAsBob(setup)
      },
    },
    {
      name: "a push",
      async arm(setup: ReturnType<typeof rig>) {
        await userEdit(setup, (config) => {
          findAction(config, "alice-action")!.name = "Renamed"
        })
        setup.device.duringNextPush = async () => signInAsBob(setup)
      },
    },
  ]
  for (const moment of moments) {
    it(`sends nothing of the first account to it, signed in during ${moment.name}`, async () => {
      const setup = rig()
      await userEdit(setup, (config) => {
        config.selectionToolbar.customActions.push(customAction("alice-action"))
      })
      await setup.service.request("manual", "pro")
      expect(setup.server.record("ai_action", "alice-action")).toBeDefined()

      await moment.arm(setup)
      expect(await setup.service.request("manual", "pro")).toEqual({
        status: "failed",
        kind: "failed",
      })
      const bob = cloud.server("bob")
      expect(bob.record("ai_action", "alice-action")).toBeUndefined()

      // The sync the sign-in asks for switches to Bob's settings.
      expect(await setup.service.request("signed_in")).toEqual({ status: "synced" })
      expect(bob.record("ai_action", "alice-action")).toBeUndefined()
      expect(findAction(setup.device.config, "alice-action")).toBeUndefined()
    })
  }

  // Before its first push: the browser has synced with no account yet, and
  // what it has goes to the account it then syncs with.
  it("lets a browser that never synced merge with it, signed in before the first push", async () => {
    const setup = rig()
    await userEdit(setup, (config) => {
      config.selectionToolbar.customActions.push(customAction("mine"))
    })
    // Bob signs in just as the sync has read who is signed in.
    setup.fetchAccount.mockImplementationOnce(async () => {
      signInAsBob(setup)
      return accountOf("alice")
    })

    expect(await setup.service.request("manual", "pro")).toEqual({
      status: "failed",
      kind: "failed",
    })
    expect(setup.server.requests).toHaveLength(0)
    expect(setup.device.state.accountId).toBeNull()

    expect(await setup.service.request("signed_in")).toEqual({ status: "synced" })
    expect(cloud.server("bob").record("ai_action", "mine")).toBeDefined()
    expect(findAction(setup.device.config, "mine")).toBeDefined()
    expect(setup.device.state.notices.accountSwitchedAt).toBeNull()
  })

  it("goes on when the session changes for the same account", async () => {
    const setup = rig()
    await userEdit(setup, (config) => {
      config.selectionToolbar.customActions.push(customAction("alice-action"))
    })
    await setup.service.request("manual", "pro")

    // The cloud's data was reset, and the session renewed as the push goes.
    setup.server.resetDataset()
    await userEdit(setup, (config) => {
      findAction(config, "alice-action")!.name = "Renamed"
    })
    setup.device.duringNextPush = async () => {
      setup.session.digest = "session-renewed"
    }

    expect(await setup.service.request("manual", "pro")).toEqual({ status: "synced" })
    expect(setup.server.record("ai_action", "alice-action")!.data.name).toBe("Renamed")
  })
})

describe("a device synced with one account, signed in to another", () => {
  // Alice's device, with her action, and a rename not pushed yet.
  async function aliceDevice() {
    const setup = rig()
    await userEdit(setup, (config) => {
      config.selectionToolbar.customActions.push(customAction("alice-action"))
    })
    await setup.service.request("manual", "pro")
    await userEdit(setup, (config) => {
      findAction(config, "alice-action")!.name = "Renamed here"
    })
    return setup
  }

  function signInAs(setup: ReturnType<typeof rig>, userId: string) {
    setup.session.digest = `session-${userId}`
    setup.fetchAccount.mockImplementation(async () => accountOf(userId))
    setup.device.account = accountOf(userId)
  }

  it("keeps its settings for a free account, until one whose plan syncs signs in", async () => {
    const setup = await aliceDevice()

    signInAs(setup, "bob")
    setup.readPlan.mockResolvedValue("free")
    expect(await setup.service.request("signed_in")).toEqual({
      status: "failed",
      kind: "subscription",
    })
    expect(cloud.server("bob").requests).toHaveLength(0)
    expect(findAction(setup.device.config, "alice-action")!.name).toBe("Renamed here")
    expect(setup.device.state).toMatchObject({
      accountId: "alice",
      stop: { reason: "subscription" },
      notices: { accountSwitchedAt: null },
    })

    signInAs(setup, "alice")
    setup.readPlan.mockResolvedValue("pro")
    expect(await setup.service.request("signed_in")).toEqual({ status: "synced" })
    expect(setup.server.record("ai_action", "alice-action")!.data.name).toBe("Renamed here")
    expect(setup.device.state.notices.accountSwitchedAt).toBeNull()
  })

  it("keeps its settings when the plan cannot be read, and tries again later", async () => {
    const setup = await aliceDevice()

    signInAs(setup, "bob")
    setup.readPlan.mockRejectedValue(new Error("offline"))
    expect(await setup.service.request("signed_in")).toEqual({ status: "failed", kind: "failed" })
    expect(cloud.server("bob").requests).toHaveLength(0)
    expect(findAction(setup.device.config, "alice-action")!.name).toBe("Renamed here")
    expect(setup.device.state).toMatchObject({ accountId: "alice", stop: null, failures: 1 })

    // Back online, the try again switches to Bob's settings.
    setup.readPlan.mockResolvedValue("pro")
    const retry = setup.alarms.alarms.get(CONFIG_SYNC_RETRY_ALARM)!
    await wait(retry.when! - clock.now())
    await setup.service.onAlarm(CONFIG_SYNC_RETRY_ALARM)
    expect(setup.device.state.accountId).toBe("bob")
    expect(findAction(setup.device.config, "alice-action")).toBeUndefined()
  })
})

describe("noting changes", () => {
  it("does nothing for a write with Beta off on both sides, before reading the config", async () => {
    const setup = rig({ beta: false })
    const track = vi.spyOn(setup.device.engine, "track")

    // Not even a config: only Beta is looked at.
    await setup.service.onConfigChanged(
      { betaExperience: { cloudSync: false }, broken: true },
      { betaExperience: { cloudSync: false } },
    )

    expect(track).not.toHaveBeenCalled()
    expect(setup.server.requests).toHaveLength(0)
  })

  describe("of what Google Drive brought", () => {
    it("unlocks the records and clears the alarms when it turns Beta off", async () => {
      const setup = rig()
      await setup.device.engine.update((state) => {
        state.unlandable["ai_action/x"] = true
      })
      await setup.service.start()
      expect(setup.locked.at(-1)).toEqual(["ai_action/x"])

      await driveWrite(setup, (config) => {
        config.betaExperience.cloudSync = false
      })

      expect(setup.locked.at(-1)).toEqual([])
      expect(setup.alarms.alarms.has(CONFIG_SYNC_INTERVAL_ALARM)).toBe(false)
    })

    it("syncs at once and makes the 15-minute alarm when it turns Beta on", async () => {
      const setup = rig({ beta: false })
      await setup.service.start()

      await driveWrite(setup, (config) => {
        config.betaExperience.cloudSync = true
      })
      await setup.service.idle()

      expect(setup.server.requests.length).toBeGreaterThan(0)
      expect(setup.device.state.accountId).toBe("alice")
      expect(setup.alarms.alarms.has(CONFIG_SYNC_INTERVAL_ALARM)).toBe(true)
    })

    // With the switch off, Drive carries the config as it is: a record it
    // took out stays out, and comes back from the cloud's copy once sync is
    // on again, as a delete nothing noted.
    it("takes out a record until the switch is on again, which brings it back", async () => {
      const setup = rig()
      const pro = new Device("Pro", cloud)
      await pro.edit((config) => {
        config.selectionToolbar.customActions.push(customAction("x", "Explain"))
      })
      await settle(pro, setup.device)
      await setup.service.setEnabled(false)
      clock.advance(60_000)

      await driveWrite(setup, (config) => {
        config.selectionToolbar.customActions = []
      })
      expect(findAction(setup.device.config, "x")).toBeUndefined()

      await setup.service.setEnabled(true)
      await setup.service.idle()
      expect(findAction(setup.device.config, "x")!.name).toBe("Explain")
    })

    // Brought with the switch off, from a browser that renamed the action
    // before a Pro browser did. A change the user makes after it must not
    // pass it off as one made then.
    it("goes up dated to before the user's next change, and loses to a later one from elsewhere", async () => {
      const setup = rig()
      const pro = new Device("Pro", cloud)
      await pro.edit((config) => {
        config.selectionToolbar.customActions.push(customAction("x", "Explain"))
      })
      await settle(pro, setup.device)
      await setup.service.setEnabled(false)
      clock.advance(60_000)
      await pro.edit((config) => {
        findAction(config, "x")!.name = "Renamed on the Pro browser"
      })
      await pro.sync()
      clock.advance(60_000)

      await driveWrite(setup, (config) => {
        findAction(config, "x")!.name = "Renamed before, in Drive"
      })
      clock.advance(60_000)
      await userEdit(setup, (config) => {
        config.selectionToolbar.customActions.push(customAction("y", "Added after"))
      })
      await setup.service.setEnabled(true)
      await settle(pro, setup.device)

      for (const device of [pro, setup.device]) {
        expect(findAction(device.config, "x")!.name).toBe("Renamed on the Pro browser")
        expect(findAction(device.config, "y")).toBeDefined()
      }
    })
  })

  // Nothing looks at the session or the plan while Beta is off, so what the
  // sync state says of them when Beta goes on may be stale. A record the user
  // took out meanwhile comes back only with a sync the cloud answers.
  describe("made while Beta was off", () => {
    async function takeOutWithBetaOff(
      setup: ReturnType<typeof rig>,
      meanwhile: () => Promise<void> | void = () => {},
    ) {
      const pro = new Device("Pro", cloud)
      await pro.edit((config) => {
        config.selectionToolbar.customActions.push(customAction("x", "Explain"))
      })
      await settle(pro, setup.device)
      // A sync of the background's, which keeps who is signed in.
      expect(await setup.service.request("manual")).toEqual({ status: "synced" })
      expect(setup.device.state.session).not.toBeNull()
      await userEdit(setup, (config) => {
        config.betaExperience.cloudSync = false
      })
      await meanwhile()
      clock.advance(60_000)
      await userEdit(setup, (config) => {
        config.selectionToolbar.customActions = []
      })
      await userEdit(setup, (config) => {
        config.betaExperience.cloudSync = true
      })
      await setup.service.idle()
    }

    it("brings back a record taken out then with the sync Beta going on sends", async () => {
      const setup = rig()
      await takeOutWithBetaOff(setup)

      expect(findAction(setup.device.config, "x")!.name).toBe("Explain")
    })

    it("keeps it out when the user signed out meanwhile, until a sync goes through", async () => {
      const setup = rig()
      await takeOutWithBetaOff(setup, async () => {
        setup.session.signedIn = false
        // As the background tells it, which looks at nothing with Beta off.
        await setup.service.onSessionChanged()
      })
      expect(findAction(setup.device.config, "x")).toBeUndefined()

      setup.session.signedIn = true
      await setup.service.onSessionChanged()
      await setup.service.idle()
      expect(findAction(setup.device.config, "x")!.name).toBe("Explain")
    })

    it("keeps it out when the plan lapsed meanwhile, until a sync goes through", async () => {
      const setup = rig({ plan: "free" })
      await takeOutWithBetaOff(setup, () => {
        setup.server.failures.push("subscription")
      })
      expect(setup.device.state.stop?.reason).toBe("subscription")
      expect(findAction(setup.device.config, "x")).toBeUndefined()

      // The user pays again, and a page reads the plan.
      await wait(CONFIG_SYNC_OPEN_MIN_INTERVAL_MS * 2)
      expect(await setup.service.request("open", "pro")).toEqual({ status: "synced" })
      expect(findAction(setup.device.config, "x")!.name).toBe("Explain")
    })
  })

  it("skips a write it was told is not the user's", async () => {
    const setup = rig()
    const track = vi.spyOn(setup.device.engine, "track")
    const previous = structuredClone(setup.device.config)
    setup.device.writeUnnoted(
      (config) => {
        config.selectionToolbar.customActions.push(customAction("migrated", "Migrated"))
      },
      { touch: true },
    )
    expectConfigWrite(setup.device.config)

    await setup.service.onConfigChanged(structuredClone(setup.device.config), previous)
    await wait(10_000)

    expect(track).not.toHaveBeenCalled()
    expect(setup.server.pushCount).toBe(0)
  })
})
