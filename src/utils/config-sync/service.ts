import type { ConfigSyncAccount, ConfigSyncEngine } from "./engine"
import type { ConfigSyncFailureKind } from "./errors"
import type { RecordKey } from "./format"
import type {
  ConfigSyncDecision,
  ConfigSyncPlan,
  ConfigSyncSkipReason,
  ConfigSyncTrigger,
} from "./scheduler"
import type { ConfigSyncState } from "./state"
import type { Config } from "@/types/config/config"
import { dequal } from "dequal"
import { parseConfig } from "@/utils/config/repair"
import { isLockedRecord } from "./changes"
import {
  CONFIG_SYNC_ALARM_MIN_DELAY_MS,
  CONFIG_SYNC_DUE_ALARM,
  CONFIG_SYNC_INTERVAL_ALARM,
  CONFIG_SYNC_INTERVAL_MINUTES,
  CONFIG_SYNC_PUSH_DELAY_MS,
  CONFIG_SYNC_RETRY_ALARM,
} from "./constants"
import { takeExpectedConfigWrite } from "./own-writes"
import { admitSync, isPaidConfigSyncPlan, isPlanRecheckDue, recordFailure } from "./scheduler"
import { isConfigSyncActiveIn } from "./state"

/** The part of `browser.alarms` sync uses. */
export interface ConfigSyncAlarms {
  get: (name: string) => Promise<unknown>
  create: (
    name: string,
    info: { when: number } | { periodInMinutes: number },
  ) => Promise<void> | void
  clear: (name: string) => Promise<unknown>
}

/** What the session cookies tell, without asking the server. */
export interface ConfigSyncSessionProbe {
  /** A request would go out with a session: there is a session cookie, or no telling. */
  mayBeSignedIn: boolean
  /** A digest of the session cookies (never their values); null when they cannot be read. */
  digest: string | null
}

export interface ConfigSyncServiceDeps {
  engine: ConfigSyncEngine
  now: () => number
  clientVersion: string
  /** `betaExperience.enabled` in the stored config. */
  readBetaEnabled: () => Promise<boolean>
  probeSession: () => Promise<ConfigSyncSessionProbe>
  /** Asks the server who is signed in. */
  fetchAccount: () => Promise<ConfigSyncAccount | null>
  /**
   * Asks the server for the plan, for the daily look at a sync stopped for the
   * plan, and before a switch to another account (`refuseSwitch`).
   */
  readPlan: () => Promise<ConfigSyncPlan | null>
  alarms: ConfigSyncAlarms
  /** Keeps the records that need an update where the pages that run them can read them. */
  writeLocked: (keys: RecordKey[]) => Promise<void>
}

/** The account signed in, and the digest of the session cookies it was known by (`ConfigSyncSessionProbe`). */
interface ResolvedAccount {
  account: ConfigSyncAccount
  digest: string | null
}

export type ConfigSyncRequestOutcome =
  | { status: "synced" }
  | { status: "failed"; kind: ConfigSyncFailureKind }
  | { status: "skipped"; reason: ConfigSyncSkipReason | "signed_out" }

const TRIGGER_RANK: Record<ConfigSyncTrigger, number> = {
  open: 0,
  interval: 1,
  retry: 1,
  due: 1,
  startup: 1,
  enabled: 2,
  manual: 2,
  // Ends a stop for being signed out. A trigger of the user's own runs as
  // this one when it finds the user signed in after all (`runOnce`).
  signed_in: 3,
}

/** The triggers of a user's own: a stop for being signed out looks at who is signed in for them. */
const USER_TRIGGERS: ReadonlySet<ConfigSyncTrigger> = new Set(["manual", "enabled", "open"])

interface QueuedRun {
  trigger: ConfigSyncTrigger
  plan: ConfigSyncPlan | null | undefined
  promise: Promise<ConfigSyncRequestOutcome>
}

function lockedKeys(state: ConfigSyncState): RecordKey[] {
  const keys = new Set([...Object.keys(state.base), ...Object.keys(state.unlandable)])
  return [...keys].filter((key) => isLockedRecord(state, key)).sort()
}

/** `betaExperience.enabled` in a stored config value, read without parsing it. */
function rawBetaEnabled(value: unknown): boolean {
  if (typeof value !== "object" || value === null) return false
  const beta: unknown = (value as { betaExperience?: unknown }).betaExperience
  return (
    typeof beta === "object" && beta !== null && (beta as { enabled?: unknown }).enabled === true
  )
}

function readConfigValue(value: unknown): Config | null {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return null
  return parseConfig(value).config
}

/**
 * When to sync, in the background. One sync runs at a time; a trigger that
 * comes while one runs makes exactly one more run after it. Nothing here
 * syncs because the background started: the background restarts all the
 * time, and every time it can sync is kept in storage, as alarms or in the
 * sync state.
 */
export class ConfigSyncService {
  private current: Promise<ConfigSyncRequestOutcome> | null = null
  private queued: QueuedRun | null = null
  private pushTimer: ReturnType<typeof setTimeout> | null = null
  private timerRun: Promise<void> = Promise.resolve()
  private lastLocked: RecordKey[] | null = null

  constructor(private readonly deps: ConfigSyncServiceDeps) {}

  private get engine() {
    return this.deps.engine
  }

  /**
   * At every start of the background: finishes a landing cut short and makes
   * the 15-minute alarm if it is missing. Sends nothing.
   */
  async start(): Promise<void> {
    if (!(await this.deps.readBetaEnabled())) {
      await this.clearAlarms()
      // Not through the engine: a browser that never had Beta on keeps no state.
      await this.writeLocked([])
      return
    }
    await this.engine.recover()
    await this.ensureIntervalAlarm()
    // A push that was waiting when the last background stopped goes when its
    // alarm rings, never because this one started.
    await this.publishLocked()
  }

  /** A write of the stored config, with the value it replaced. */
  async onConfigChanged(nextValue: unknown, previousValue: unknown): Promise<void> {
    // A migration, the sync's own landing, what Google Drive brought: not a
    // change the user made, to note. Beta turned on or off by one, though, is
    // handled like any turning of Beta.
    const ownWrite = takeExpectedConfigWrite(nextValue)
    // Before any parsing: without Beta, on either side, there is nothing to do.
    if (!rawBetaEnabled(nextValue) && !rawBetaEnabled(previousValue)) return
    const next = readConfigValue(nextValue)
    const previous = readConfigValue(previousValue)
    if (!next || !previous) return
    const betaBefore = previous.betaExperience.enabled
    const betaAfter = next.betaExperience.enabled
    if (!betaBefore && !betaAfter) return
    if (!betaAfter) {
      this.cancelPushTimer()
      await this.clearAlarms()
      await this.publishLocked()
      return
    }
    if (!betaBefore) {
      // Counts what changed while nothing was noting it, then connects.
      await this.engine.reconcile(await this.activeWithBeta())
      await this.ensureIntervalAlarm()
      await this.publishLocked()
      await this.request("enabled")
      return
    }
    if (ownWrite === "drive") {
      // What it brought of the parts sync keeps in step is counted now, as
      // changes nothing noted, dated as `writeConfigFromDrive` says. Counted
      // later, after a change the user makes meanwhile, it would take that
      // change's time, and win over a later change from elsewhere as one made
      // then.
      await this.engine.reconcile(await this.activeWithBeta())
      return
    }
    if (ownWrite) return
    if (await this.engine.track(previous, next)) await this.schedulePush()
  }

  /** Whether cloud sync is on, Beta being on (`isConfigSyncActiveIn`). */
  private async activeWithBeta(): Promise<boolean> {
    return isConfigSyncActiveIn(await this.engine.readState(), true)
  }

  /**
   * Something asked for a sync. The plan is passed by the pages that just read
   * it. A run waiting to go takes only a paid plan from a request that joins
   * it: only a paid plan tells anything (it ends a stop for the plan), and a
   * page's other plan may be stale.
   */
  request(
    trigger: ConfigSyncTrigger,
    plan?: ConfigSyncPlan | null,
  ): Promise<ConfigSyncRequestOutcome> {
    if (!this.current && !this.queued) return this.run(trigger, plan)
    if (this.queued) {
      if (TRIGGER_RANK[trigger] > TRIGGER_RANK[this.queued.trigger]) this.queued.trigger = trigger
      if (isPaidConfigSyncPlan(plan)) this.queued.plan = plan
      return this.queued.promise
    }
    const queued: QueuedRun = { trigger, plan, promise: Promise.resolve({ status: "synced" }) }
    const settled = this.current!.then(
      () => {},
      () => {},
    )
    queued.promise = settled.then(() => {
      this.queued = null
      return this.run(queued.trigger, queued.plan)
    })
    this.queued = queued
    return queued.promise
  }

  private run(trigger: ConfigSyncTrigger, plan: ConfigSyncPlan | null | undefined) {
    const run = (async () => {
      try {
        return await this.runOnce(trigger, plan)
      } finally {
        this.current = null
      }
    })()
    this.current = run
    return run
  }

  private async runOnce(
    trigger: ConfigSyncTrigger,
    plan: ConfigSyncPlan | null | undefined,
  ): Promise<ConfigSyncRequestOutcome> {
    // A recovery reset from here on ends this run: nothing of it goes in the
    // new state, what it asks the server included.
    const resets = this.engine.resetCount()
    const betaEnabled = await this.deps.readBetaEnabled()
    if (!betaEnabled) return { status: "skipped", reason: "beta_off" }
    if (
      USER_TRIGGERS.has(trigger) &&
      (await this.engine.readState()).stop?.reason === "signed_out"
    ) {
      // The server refused the session once, and nothing else ends that stop
      // before the session cookie changes. Signed in after all (a refusal of
      // its own, say), the user asking ends it, as a sign-in would.
      try {
        if (await this.resolveAccount(resets)) trigger = "signed_in"
      } catch {
        // Could not ask: offline, most likely. It stays stopped.
      }
    }
    if (trigger === "signed_in" && !isPaidConfigSyncPlan(plan)) {
      // A sync stopped for the plan looks at the plan of whoever signed in,
      // rather than asking the sync to be refused again. A page's plan that
      // is not paid may be the last account's.
      const { stop } = await this.engine.readState()
      if (stop?.reason === "subscription") {
        plan = await this.readPlan()
        // Still free: it stays stopped, and the daily look counts from now.
        if (plan === "free") {
          const checkedAt = this.deps.now()
          await this.engine.updateSince(resets, (state) => {
            state.planCheckedAt = checkedAt
          })
        }
      }
    }
    const now = this.deps.now()
    const decision: ConfigSyncDecision | undefined = await this.engine.updateSince(
      resets,
      (state) => {
        const admitted = admitSync(
          state,
          trigger,
          { betaEnabled, plan },
          now,
          this.deps.clientVersion,
        )
        // A sync pushes every change there is: a push waiting to go is either
        // in this one, or waits for what stops it.
        if (admitted.run || trigger === "due") state.pushDueAt = null
        return admitted
      },
    )
    // Reset since: the browser starts over, with Beta off.
    if (!decision) return { status: "skipped", reason: "beta_off" }
    if (!decision.run) {
      if (trigger === "due") await this.cancelPush()
      return { status: "skipped", reason: decision.reason }
    }
    await this.cancelPush()
    let resolved: ResolvedAccount | null
    try {
      resolved = await this.resolveAccount(resets)
    } catch {
      // Could not ask who is signed in: offline, most likely. Tried again later.
      await this.engine.updateSince(resets, (state) =>
        recordFailure(state, { kind: "failed" }, this.deps.now(), this.deps.clientVersion),
      )
      await this.armRetry(await this.engine.readState())
      return { status: "failed", kind: "failed" }
    }
    if (!resolved) return { status: "skipped", reason: "signed_out" }
    const { account, digest } = resolved
    const refused = await this.refuseSwitch(account, resets)
    if (refused) {
      await this.armRetry(await this.engine.readState())
      return { status: "failed", kind: refused }
    }
    const result = await this.engine.sync(account, resets, () =>
      this.accountChanged(account, digest),
    )
    await this.armRetry(await this.engine.readState())
    await this.publishLocked()
    return result.status === "synced" ? result : { status: "failed", kind: result.kind }
  }

  /**
   * Why the device may not sync with `account` yet, recorded as a failure of
   * the run; null when it may. One bound to another account takes this one's
   * settings in place of its own (`connect`), before any request, and only an
   * account whose plan syncs has settings to give: the server refuses a free
   * one's sync just after, the device's own gone for nothing. So the plan is
   * read from the server first (not a page's, which may be the other
   * account's). A free one stops the sync for the plan, as the refusal would,
   * with the device still the other account's; with no plan read (offline,
   * most likely), the sync is tried again later.
   */
  private async refuseSwitch(
    account: ConfigSyncAccount,
    resets: number,
  ): Promise<ConfigSyncFailureKind | null> {
    const { accountId } = await this.engine.readState()
    if (accountId === null || accountId === account.userId) return null
    const plan = await this.readPlan()
    if (isPaidConfigSyncPlan(plan)) return null
    const kind = plan === "free" ? "subscription" : "failed"
    await this.engine.updateSince(resets, (state) =>
      recordFailure(state, { kind }, this.deps.now(), this.deps.clientVersion),
    )
    return kind
  }

  /**
   * The account signed in, from the session cookies when they are the ones
   * last seen, or else from the server. Null when signed out: then nothing is
   * asked at all.
   */
  private async resolveAccount(since = this.engine.resetCount()): Promise<ResolvedAccount | null> {
    const probe = await this.deps.probeSession()
    if (!probe.mayBeSignedIn) {
      await this.engine.updateSince(since, (state) => {
        state.session = null
      })
      return null
    }
    const { session } = await this.engine.readState()
    if (probe.digest !== null && session?.digest === probe.digest) {
      return {
        account: { userId: session.userId, account: session.account },
        digest: probe.digest,
      }
    }
    const account = await this.deps.fetchAccount()
    await this.engine.updateSince(since, (state) => {
      state.session = account
        ? { digest: probe.digest, userId: account.userId, account: account.account }
        : null
    })
    return account ? { account, digest: probe.digest } : null
  }

  /**
   * Whether the browser has signed in to another account since `account` was
   * read, when the session cookies' digest was `digest`. The same cookies are
   * the same session. With others, or with cookies that cannot be read, the
   * server is asked, as a new session may be the same account's. Signed out
   * is no other account: the next request finds it.
   */
  private async accountChanged(account: ConfigSyncAccount, digest: string | null) {
    const probe = await this.deps.probeSession()
    if (!probe.mayBeSignedIn) return false
    if (digest !== null && probe.digest === digest) return false
    const current = await this.deps.fetchAccount()
    return current !== null && current.userId !== account.userId
  }

  /** The session cookies changed. A sign-in syncs at once; a refresh of the same session does nothing. */
  async onSessionChanged(): Promise<void> {
    if (!(await this.deps.readBetaEnabled())) return
    const probe = await this.deps.probeSession()
    if (!probe.mayBeSignedIn) {
      await this.engine.update((state) => {
        state.session = null
      })
      return
    }
    const { session } = await this.engine.readState()
    if (probe.digest !== null && session?.digest === probe.digest) return
    await this.request("signed_in")
  }

  async onAlarm(name: string): Promise<void> {
    if (
      name !== CONFIG_SYNC_INTERVAL_ALARM &&
      name !== CONFIG_SYNC_RETRY_ALARM &&
      name !== CONFIG_SYNC_DUE_ALARM
    ) {
      return
    }
    if (!(await this.deps.readBetaEnabled())) {
      await this.clearAlarms()
      return
    }
    switch (name) {
      case CONFIG_SYNC_INTERVAL_ALARM:
        await this.onInterval()
        return
      case CONFIG_SYNC_RETRY_ALARM:
        await this.request("retry")
        return
      case CONFIG_SYNC_DUE_ALARM:
        await this.onPushDue()
        return
      default:
        return
    }
  }

  /** The 15-minute alarm. A sync stopped for the plan looks at the plan once a day instead. */
  private async onInterval() {
    const state = await this.engine.readState()
    if (!isPlanRecheckDue(state, this.deps.now())) {
      await this.request("interval")
      return
    }
    if (!state.enabled || !(await this.resolveAccount())) return
    const plan = await this.readPlan()
    // Not read (offline, most likely): looked at again at the next alarm.
    if (plan === null) return
    const checkedAt = this.deps.now()
    await this.engine.update((draft) => {
      draft.planCheckedAt = checkedAt
    })
    if (plan === "pro" || plan === "ultra") await this.request("interval", plan)
  }

  /** The plan from the server; null when it cannot be read (looked at again later). */
  private async readPlan(): Promise<ConfigSyncPlan | null> {
    try {
      return await this.deps.readPlan()
    } catch {
      return null
    }
  }

  private async onPushDue() {
    const state = await this.engine.readState()
    if (state.pushDueAt === null) {
      await this.cancelPush()
      return
    }
    if (state.pushDueAt > this.deps.now()) {
      this.armPushTimer(state.pushDueAt - this.deps.now())
      return
    }
    await this.request("due")
  }

  /** Pushes the changes 5 seconds after the last one, whatever else is going on. */
  private async schedulePush() {
    const dueAt = this.deps.now() + CONFIG_SYNC_PUSH_DELAY_MS
    await this.engine.update((state) => {
      state.pushDueAt = dueAt
    })
    this.armPushTimer(CONFIG_SYNC_PUSH_DELAY_MS)
    await this.deps.alarms.create(CONFIG_SYNC_DUE_ALARM, {
      when: Math.max(dueAt, this.deps.now() + CONFIG_SYNC_ALARM_MIN_DELAY_MS),
    })
  }

  private armPushTimer(delay: number) {
    this.cancelPushTimer()
    this.pushTimer = setTimeout(() => {
      this.pushTimer = null
      this.timerRun = this.onPushDue().catch(() => {})
    }, delay)
  }

  /** The background goes away: what it kept in memory goes with it. */
  dispose(): void {
    this.cancelPushTimer()
  }

  /** Settles once nothing runs: tests wait on it. */
  async idle(): Promise<void> {
    await this.timerRun
    while (this.current || this.queued) {
      await (this.queued?.promise ?? this.current)?.catch(() => {})
    }
  }

  private cancelPushTimer() {
    if (this.pushTimer !== null) clearTimeout(this.pushTimer)
    this.pushTimer = null
  }

  private async cancelPush() {
    this.cancelPushTimer()
    await this.deps.alarms.clear(CONFIG_SYNC_DUE_ALARM)
  }

  private async armRetry(state: ConfigSyncState) {
    if (state.nextRetryAt === null) {
      await this.deps.alarms.clear(CONFIG_SYNC_RETRY_ALARM)
      return
    }
    await this.deps.alarms.create(CONFIG_SYNC_RETRY_ALARM, {
      when: Math.max(state.nextRetryAt, this.deps.now() + CONFIG_SYNC_ALARM_MIN_DELAY_MS),
    })
  }

  private async ensureIntervalAlarm() {
    if (await this.deps.alarms.get(CONFIG_SYNC_INTERVAL_ALARM)) return
    await this.deps.alarms.create(CONFIG_SYNC_INTERVAL_ALARM, {
      periodInMinutes: CONFIG_SYNC_INTERVAL_MINUTES,
    })
  }

  private async clearAlarms() {
    await Promise.all([
      this.deps.alarms.clear(CONFIG_SYNC_INTERVAL_ALARM),
      this.deps.alarms.clear(CONFIG_SYNC_RETRY_ALARM),
      this.deps.alarms.clear(CONFIG_SYNC_DUE_ALARM),
    ])
  }

  /**
   * Keeps the locked records' keys where the pages read them (`locked.ts`):
   * while sync is on, Beta and the switch, the ones the state has. With it off
   * the list is empty: nothing of a record goes up then, and what this browser
   * has of it is this build's own, to run and edit like any other. It locks
   * again once sync is back on. Worked out in a step, from Beta and the state
   * as they are then, so that a list from before a change never lands after
   * the list from after it.
   */
  private async publishLocked() {
    await this.engine.update(async (state) => {
      const betaEnabled = await this.deps.readBetaEnabled()
      await this.writeLocked(betaEnabled && state.enabled ? lockedKeys(state) : [])
    })
  }

  private async writeLocked(keys: RecordKey[]) {
    if (this.lastLocked && dequal(this.lastLocked, keys)) return
    await this.deps.writeLocked(keys)
    this.lastLocked = keys
  }

  /**
   * The switch in the options page. Turning it on syncs at once, with the plan
   * the page has, when it has one: a paid one ends a stop for the plan.
   */
  async setEnabled(
    enabled: boolean,
    plan?: ConfigSyncPlan | null,
  ): Promise<ConfigSyncRequestOutcome | null> {
    await this.engine.update((state) => {
      state.enabled = enabled
    })
    await this.publishLocked()
    if (!enabled) {
      await this.cancelPush()
      await this.deps.alarms.clear(CONFIG_SYNC_RETRY_ALARM)
      return null
    }
    return await this.request("enabled", plan)
  }

  /** The user dismissed a notice: the switch to another account's settings, the one there is. */
  async dismissNotice(_notice: "accountSwitched"): Promise<void> {
    await this.engine.update((state) => {
      state.notices.accountSwitchedAt = null
    })
  }

  /** The recovery reset: this device starts over, as on a fresh install. Pushes nothing. */
  async resetForReinstall(defaults: Config): Promise<void> {
    this.cancelPushTimer()
    await this.engine.resetForReinstall(defaults)
    await this.deps.alarms.clear(CONFIG_SYNC_DUE_ALARM)
    await this.deps.alarms.clear(CONFIG_SYNC_RETRY_ALARM)
    await this.publishLocked()
  }
}
