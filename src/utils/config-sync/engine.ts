import type {
  ConfigSyncPullInput,
  ConfigSyncPullOutput,
  ConfigSyncPushInput,
  ConfigSyncPushOutput,
} from "@read-frog/api-contract"
import type { PreparedChange, PullOutcome, SyncFormatContext, WrittenLanding } from "./changes"
import type { ConfigSyncFailureKind } from "./errors"
import type { LandingContext, RecordKey } from "./format"
import type { ConfigSyncState } from "./state"
import type { Config } from "@/types/config/config"
import type { SelectionToolbarCustomActionNotebaseAccount } from "@/types/config/selection-toolbar"
import { dequal } from "dequal"
import {
  applyPull,
  applyPushResponse,
  baseKeys,
  DEFAULT_FORMAT_CONTEXT,
  dropDeletesUnderLanding,
  kindsNewHere,
  landRecords,
  missingRecords,
  preparePushChanges,
  reconcile,
  removesRecords,
  resetDataset,
  resetForReinstall,
  sameRecords,
  splitIntoPushes,
  switchAccount,
  takeUpNewKinds,
  trackConfigChange,
  undoWriteOverLanding,
  writeRecords,
} from "./changes"
import { CONFIG_SYNC_APP, CONFIG_SYNC_MAX_PUSH_ROUNDS } from "./constants"
import { ConfigChangedDuringSyncError, ConfigSyncRequestError } from "./errors"
import { providerKeysIn } from "./format"
import { recordFailure, recordSuccess } from "./scheduler"

/** The two requests to the cloud. They throw `ConfigSyncRequestError`. */
export interface ConfigSyncTransport {
  pull: (input: ConfigSyncPullInput) => Promise<ConfigSyncPullOutput>
  push: (input: ConfigSyncPushInput) => Promise<ConfigSyncPushOutput>
}

export interface LocalConfig {
  config: Config
  /** When the config was last written (its meta's `lastModifiedAt`). */
  lastModifiedAt: number
  /**
   * When the user last changed a part sync keeps in step, from a page or
   * through the background, or when the browser whose copy Google Drive
   * brought last changed them (the meta's `syncedPartsModifiedAt`): what a
   * change nothing noted is dated to. Unlike `lastModifiedAt`, turning Beta
   * on does not move it.
   */
  changedAt: number
  /** Whether `changedAt` is on this browser's clock: not when a Google Drive copy brought it. */
  changedHere: boolean
}

/** Where the engine keeps things. The background's is browser storage; the tests' is memory. */
export interface ConfigSyncStorage {
  readState: () => Promise<ConfigSyncState>
  writeState: (state: ConfigSyncState) => Promise<void>
  readConfig: () => Promise<LocalConfig>
  /**
   * Writes a config the sync landed, and gives it back as stored: the schema
   * brings some of its parts in step with others as it parses (the toolbar's
   * lists, with the actions there are). The change tracker must not take it
   * for one the user made.
   */
  writeConfig: (config: Config) => Promise<Config>
  /**
   * Keeps the stored config in the backups if it needed repairs, which a write
   * makes stick. Done before the check that the config is still the one read,
   * so that `writeConfig`, right after the check, reads nothing first.
   */
  keepRepairedConfig: () => Promise<void>
  /**
   * Keeps the config in the backups, before sync replaces or deletes what the
   * user had. Skips a config the same as the newest backup, so a landing done
   * again keeps no second copy.
   */
  backupConfig: (config: Config) => Promise<void>
}

export interface ConfigSyncEngineDeps {
  storage: ConfigSyncStorage
  transport: ConfigSyncTransport
  now: () => number
  /** The extension's version, which the server can refuse to sync with. */
  clientVersion: string
  context?: SyncFormatContext
}

/** The account a sync runs for. */
export interface ConfigSyncAccount {
  userId: string
  /** What a Notebase connection made on another device is made with here. */
  account: SelectionToolbarCustomActionNotebaseAccount | null
}

export type ConfigSyncRunResult =
  | { status: "synced" }
  | { status: "failed"; kind: ConfigSyncFailureKind; resetAt?: number }

/** Times a landing starts over when the user keeps changing the config under it. */
const MAX_LANDING_ATTEMPTS = 3

/**
 * How long after a landing a page's write may still be one it made on the
 * config from before it (see `catchWriteOverLanding`): a page writes within
 * moments of its read.
 */
const WRITE_OVER_LANDING_MS = 2_000

/** One sync, and the recovery resets there had been when it began. */
interface SyncRun {
  account: ConfigSyncAccount
  resets: number
  /** Whether the browser has signed in to another account since the sync began (`sync`). */
  accountChanged: () => Promise<boolean>
}

/** A recovery reset came while a sync ran: the state it would change is a new one. */
class ResetDuringSyncError extends Error {
  constructor() {
    super("The recovery reset came while a sync ran")
    this.name = "ResetDuringSyncError"
  }
}

/** The browser signed in to another account while a sync ran: its requests go out as that one. */
class AccountChangedDuringSyncError extends Error {
  constructor() {
    super("The browser signed in to another account while a sync ran")
    this.name = "AccountChangedDuringSyncError"
  }
}

/**
 * Syncs this device's settings with the cloud. Everything it keeps goes
 * through one queue, one step at a time, and no step waits on the network:
 * a change the user makes while a sync waits for the cloud is noted between
 * the sync's steps.
 *
 * A step that lands keeps the new base first, marked as landing, and only
 * then writes the config. A sync cut off in between lands the base again when
 * it next starts, so a value the cloud sent never sits in the config with an
 * older base, where it would pass for a change the user made. A landing that
 * takes records out of the config keeps the config in the backups first.
 */
export class ConfigSyncEngine {
  private queue: Promise<unknown> = Promise.resolve()
  private readonly context: SyncFormatContext
  /** Recovery resets so far: a sync that began before one lands none of its answers. */
  private resets = 0
  /**
   * The landings written lately, one after another, while a page may still
   * write over them (`catchWriteOverLanding`): every config they went
   * through, and what the last made of it. A switch to another account lands,
   * and its pull right after: a page may have read the config before the
   * switch, or as the switch left it, and writes over both.
   */
  private lastLanding: (WrittenLanding & { at: number }) | null = null
  /** A page's write over a landing, noted already, until the tracker brings it (`track`). */
  private writeOverLanding: { replaced: Config; written: Config } | null = null
  /**
   * The records the pushes of a sync carry, from when they are built until
   * each one's answer is applied (`trackConfigChange`).
   */
  private inFlight: ReadonlySet<RecordKey> = new Set()

  constructor(private readonly deps: ConfigSyncEngineDeps) {
    this.context = deps.context ?? DEFAULT_FORMAT_CONTEXT
  }

  /** Runs `step` on the latest state, after every step before it, and keeps the state it leaves. */
  private step<T>(step: (state: ConfigSyncState) => Promise<T> | T): Promise<T> {
    const task = this.queue.then(async () => {
      const state = await this.deps.storage.readState()
      takeUpNewKinds(state, this.context)
      const result = await step(state)
      await this.deps.storage.writeState(state)
      return result
    })
    this.queue = task.catch(() => {})
    return task
  }

  /** The state, once every step queued before has finished. */
  readState(): Promise<ConfigSyncState> {
    return this.step((state) => structuredClone(state))
  }

  /** Changes the state, after every step queued before. */
  update<T>(change: (state: ConfigSyncState) => T): Promise<T> {
    return this.step(change)
  }

  /**
   * The recovery resets there have been. A run that takes it as it begins and
   * passes it on (`updateSince`, `sync`) changes nothing once one comes.
   */
  resetCount(): number {
    return this.resets
  }

  /** `update`, unless a recovery reset came since `since` (`resetCount`): then nothing. */
  updateSince<T>(since: number, change: (state: ConfigSyncState) => T): Promise<T | undefined> {
    return this.step((state) => (since === this.resets ? change(state) : undefined))
  }

  /** A step of `run`, which a recovery reset since it began stops before it changes anything. */
  private runStep<T>(run: SyncRun, step: (state: ConfigSyncState) => Promise<T> | T): Promise<T> {
    return this.step((state) => {
      if (run.resets !== this.resets) throw new ResetDuringSyncError()
      return step(state)
    })
  }

  private landingContext(
    state: ConfigSyncState,
    account: ConfigSyncAccount | null,
  ): LandingContext {
    return {
      account: account?.account ?? state.session?.account ?? null,
      keyStash: state.keyStash,
    }
  }

  /**
   * Writes what `compute` makes of the config, when it changes anything. The
   * state goes first, marked as landing; then, when records leave the config,
   * a backup of it, and of a stored config that needed repairs; then, if the
   * config is still the one read, the config, with nothing in between. A
   * config the user changed meanwhile has the change noted and the landing
   * worked out again on it, so the change is not written over; but a record
   * deleted meanwhile that the landing changes comes back, as the delete was
   * made on values the cloud has since changed. A provider's API keys it
   * takes from the stash leave the stash only once the config is written.
   * `compute` runs at least once, even when it changes nothing.
   */
  private async land(
    state: ConfigSyncState,
    local: LocalConfig,
    compute: (config: Config) => Config,
    options: { switched?: boolean } = {},
  ): Promise<void> {
    let current = local
    for (let attempt = 1; ; attempt++) {
      const stash = { ...state.keyStash }
      const next = compute(current.config)
      // A provider's keys the landing takes from the stash stay there until
      // the config that holds them is written: a landing worked out again
      // (after a change of the user's, or cut short and landed again at the
      // next start) takes them again.
      const restored = Object.keys(stash).filter((id) => !Object.hasOwn(state.keyStash, id))
      for (const id of restored) state.keyStash[id] = stash[id]!
      if (dequal(next, current.config)) {
        // The user's change since the try before already made the config
        // what it lands: nothing is left to land.
        if (attempt > 1) state.landing = false
        return
      }
      state.landing = true
      await this.deps.storage.writeState(state)
      // Deleted elsewhere: what this device had stays in the backups. Done
      // again when the landing is, which keeps no second copy.
      if (removesRecords(current.config, next, this.context)) {
        await this.deps.storage.backupConfig(current.config)
      }
      await this.deps.storage.keepRepairedConfig()
      const latest = await this.deps.storage.readConfig()
      if (
        latest.lastModifiedAt === current.lastModifiedAt &&
        dequal(latest.config, current.config)
      ) {
        const stored = await this.deps.storage.writeConfig(next)
        for (const id of restored) delete state.keyStash[id]
        state.landing = false
        const now = this.deps.now()
        const previous = this.lastLanding
        const chained = previous !== null && now - previous.at <= WRITE_OVER_LANDING_MS
        const before = chained ? [...previous.before, previous.after] : []
        // A change the user made since the landing before is a config a page may have read too.
        if (!before.some((config) => dequal(config, current.config))) before.push(current.config)
        this.lastLanding = {
          before,
          // As stored, which is what a page's write replaces (`catchWriteOverLanding`).
          after: stored,
          switched: (chained && previous.switched) || options.switched === true,
          at: now,
        }
        return
      }
      // Left marked as landing: the next sync lands the base again.
      if (attempt >= MAX_LANDING_ATTEMPTS) throw new ConfigChangedDuringSyncError()
      trackConfigChange(
        state,
        current.config,
        latest.config,
        this.deps.now(),
        this.context,
        this.inFlight,
      )
      dropDeletesUnderLanding(state, current.config, next, this.context)
      current = latest
    }
  }

  /**
   * Finishes a landing cut short. Sends nothing, notes nothing.
   *
   * A switch to another account is done again, as the config may still hold
   * the old account's records. Otherwise the whole base lands again, with the
   * account: a Notebase connection made on another device is made with it
   * here. With none known (signed out since), the landing waits for a sync
   * that has one, rather than refuse such a record and drop its changes.
   */
  private async reland(
    state: ConfigSyncState,
    local: LocalConfig,
    account: ConfigSyncAccount | null,
  ): Promise<void> {
    if (!state.landing) return
    if (state.switching && state.accountId !== null) {
      await this.deps.storage.backupConfig(local.config)
      await this.switchTo(state, local, state.accountId, account)
      state.landing = false
      return
    }
    if (account === null && state.session === null) return
    await this.land(state, local, (config) =>
      landRecords(
        state,
        config,
        baseKeys(state),
        this.landingContext(state, account),
        this.context,
      ),
    )
    state.landing = false
  }

  /**
   * A page that read the config before a landing, and wrote its change just
   * after it, wrote back with the change what the landing had replaced. What
   * the landing changed is written again where the write put the old value
   * back (`undoWriteOverLanding`), and what stays of the write is noted as the
   * user's, against what the landing made. Taken whole for the user's, the
   * values from before would go up and undo the change from elsewhere on
   * every device, or, after a switch, bring the other account's records into
   * this one. `replaced`, when known, is what the write replaced: the call
   * comes from the tracker's event for the write. Without it, the write was
   * read first, and its event, when it comes, is skipped (`track`).
   *
   * What stays of the write is noted before the undo is written: should the
   * undo not be, the change stays noted, and the next landing keeps it.
   */
  private async catchWriteOverLanding(
    state: ConfigSyncState,
    written: Config,
    account: ConfigSyncAccount | null,
    replaced?: Config,
  ): Promise<boolean> {
    const landed = this.lastLanding
    if (!landed || this.deps.now() - landed.at > WRITE_OVER_LANDING_MS) return false
    if (replaced && !sameRecords(replaced, landed.after, this.context)) return false
    if (undoWriteOverLanding(written, landed, this.context).size === 0) return false
    this.lastLanding = null
    if (!replaced) this.writeOverLanding = { replaced: landed.after, written }
    const landingContext: LandingContext = {
      ...this.landingContext(state, account),
      // A provider written back has the keys it had as the landings left it:
      // one they took from the stash is no longer in it.
      keyStash: { ...state.keyStash, ...providerKeysIn(landed.after) },
    }
    const undo = (config: Config, into: ConfigSyncState) =>
      writeRecords(
        into,
        config,
        undoWriteOverLanding(config, landed, this.context),
        landingContext,
        this.context,
      )
    trackConfigChange(
      state,
      landed.after,
      undo(written, structuredClone(state)),
      this.deps.now(),
      this.context,
      this.inFlight,
    )
    await this.land(state, await this.deps.storage.readConfig(), (config) => undo(config, state))
    return true
  }

  /**
   * The config, with the state made ready to change it: a landing cut short
   * is finished first, and changes not noted yet (the change tracker runs an
   * event behind the config) are counted against the base they were made on.
   *
   * The first count of a kind new to this build (`kindsNewHere`) starts that
   * kind's first merge, which takes the cloud's later values over what this
   * device had: the config is kept in the backups before it, as at a device's
   * first sync (`connect`). Only this count makes the kind known, so no step
   * before it keeps a copy, and none after it a second one.
   */
  private async readForChange(
    state: ConfigSyncState,
    account: ConfigSyncAccount | null,
  ): Promise<LocalConfig> {
    let local = await this.deps.storage.readConfig()
    if (await this.catchWriteOverLanding(state, local.config, account)) {
      local = await this.deps.storage.readConfig()
    }
    if (state.landing) {
      await this.reland(state, local, account)
      // Still landing, with no account to land with: nothing is counted until
      // it lands, or the base's values the config lacks would pass for changes.
      if (state.landing) return local
      local = await this.deps.storage.readConfig()
    }
    if (kindsNewHere(state, this.context).size > 0) {
      await this.deps.storage.backupConfig(local.config)
    }
    const toLand = reconcile(state, local, this.context, this.inFlight)
    if (toLand.length > 0) {
      await this.land(state, local, (config) =>
        landRecords(state, config, toLand, this.landingContext(state, account), this.context),
      )
      local = await this.deps.storage.readConfig()
    }
    return local
  }

  /**
   * Notes a write of the config the user made: not a migration, not the sync's
   * own landing. One made over a landing (`catchWriteOverLanding`) has what
   * the landing changed written back, and says there is something to sync.
   */
  track(previous: Config, next: Config): Promise<boolean> {
    return this.step(async (state) => {
      const caught = this.writeOverLanding
      if (
        caught &&
        sameRecords(previous, caught.replaced, this.context) &&
        sameRecords(next, caught.written, this.context)
      ) {
        this.writeOverLanding = null
        return true
      }
      if (await this.catchWriteOverLanding(state, next, null, previous)) return true
      return trackConfigChange(state, previous, next, this.deps.now(), this.context, this.inFlight)
    })
  }

  /**
   * Counts the changes made while nothing was noting them: on a build that
   * kept cloud sync in the beta, with its Beta off (at the first start after
   * the update, `ConfigSyncService.start`), or what Google Drive sync wrote. A
   * record such a change took out (`missingRecords`) stays out until a sync
   * the cloud answers goes through (`sync`), and comes back from the cloud's
   * copy then: what the state says of the session and the plan may be out of
   * date (that build looked at neither with its Beta off), and a sync the
   * cloud refuses stays off.
   */
  reconcile(): Promise<void> {
    return this.step(async (state) => {
      const local = await this.readForChange(state, null)
      if (!state.landing && missingRecords(state, local.config, this.context).length > 0) {
        state.restoreMissing = true
      }
    })
  }

  /** Counts the changes nothing noted, and lands the records they took out (`missingRecords`). */
  private async restoreMissing(
    state: ConfigSyncState,
    account: ConfigSyncAccount | null,
  ): Promise<void> {
    const local = await this.readForChange(state, account)
    if (state.landing) return
    state.restoreMissing = false
    const missing = missingRecords(state, local.config, this.context)
    if (missing.length === 0) return
    await this.land(state, local, (config) =>
      landRecords(state, config, missing, this.landingContext(state, account), this.context),
    )
  }

  /** Lands the base again when a landing was cut short. Sends nothing. */
  recover(account: ConfigSyncAccount | null = null): Promise<void> {
    return this.step(async (state) => {
      if (!state.landing) return
      await this.reland(state, await this.deps.storage.readConfig(), account)
    })
  }

  /**
   * One sync: push what changed here, pull what changed elsewhere, land it.
   * `since` is the reset count its run began with (`resetCount`).
   * `accountChanged` tells whether the browser has signed in to another
   * account since `account` was read (`ensureSameAccount`).
   */
  async sync(
    account: ConfigSyncAccount,
    since = this.resets,
    accountChanged: () => Promise<boolean> = async () => false,
  ): Promise<ConfigSyncRunResult> {
    const run: SyncRun = { account, resets: since, accountChanged }
    try {
      await this.connect(run)
      await this.exchange(run)
      await this.runStep(run, async (state) => {
        // Records a change nothing noted took out (`reconcile`): back only
        // once the cloud has answered, as a sync it refuses stays off.
        if (state.restoreMissing) await this.restoreMissing(state, account)
        recordSuccess(state, this.deps.now())
      })
      return { status: "synced" }
    } catch (error) {
      const failure =
        error instanceof ConfigSyncRequestError
          ? error
          : new ConfigSyncRequestError("failed", { cause: error })
      // Not after a recovery reset, even one still in its step when the
      // request failed: nothing of this sync goes in the new state.
      const recorded = await this.updateSince(run.resets, (state) => {
        recordFailure(state, failure, this.deps.now(), this.deps.clientVersion)
        return true
      })
      if (!recorded) return { status: "failed", kind: "failed" }
      return { status: "failed", kind: failure.kind, resetAt: failure.resetAt }
    }
  }

  /**
   * Readies the device for the signed-in account. One the cloud has not
   * answered yet (it never synced, or its first sync failed before an answer
   * came) simply starts with it: its records merge with the account's, and
   * the first answer binds it to the account (`bindOnAnswer`). One bound to
   * another account takes this account's settings instead, keeping the config
   * it had in the backups; the service lets it only for an account whose plan
   * syncs (`refuseSwitch`).
   */
  private connect(run: SyncRun): Promise<void> {
    const { account } = run
    return this.runStep(run, async (state) => {
      let local = await this.deps.storage.readConfig()
      if (state.landing) {
        await this.reland(state, local, account)
        local = await this.deps.storage.readConfig()
      }
      const bound = state.accountId === account.userId
      // A device's first merge takes the cloud's later values over what it
      // had, which stays in the backups. (For the first merge of a kind new
      // to this build, see `readForChange`.)
      if (!bound) await this.deps.storage.backupConfig(local.config)
      if (bound || state.accountId === null) return
      await this.switchTo(state, local, account.userId, account)
    })
  }

  /**
   * The cloud answered the run: the device is bound to its account, if it was
   * not yet. Bound before an answer, a device whose first sync failed (the
   * plan, the network, another account signing in) would take the next
   * account it syncs with for another one's, and drop the records it made
   * itself, which no cloud has.
   */
  private bindOnAnswer(state: ConfigSyncState, run: SyncRun) {
    state.accountId ??= run.account.userId
  }

  /** Takes the account's settings instead of the config's (`switchAccount`), and writes them. */
  private async switchTo(
    state: ConfigSyncState,
    local: LocalConfig,
    accountId: string,
    account: ConfigSyncAccount | null,
  ): Promise<void> {
    await this.land(
      state,
      local,
      (config) =>
        switchAccount(
          state,
          config,
          accountId,
          this.landingContext(state, account),
          this.deps.now(),
          this.context,
        ),
      { switched: true },
    )
    state.switching = false
  }

  /**
   * Stops the run once the browser has signed in to another account: its
   * requests now go out as that account, and the cloud answers for it. That
   * account's dataset would pass for this one's, reset, and every record here
   * would go up to it, as would a push with no dataset. The sync the sign-in
   * asks for then takes it up for that account (`connect`, and the service's
   * `refuseSwitch`).
   */
  private async ensureSameAccount(run: SyncRun): Promise<void> {
    if (await run.accountChanged()) throw new AccountChangedDuringSyncError()
  }

  private requestShape(state: ConfigSyncState) {
    return {
      app: CONFIG_SYNC_APP,
      format: this.context.format,
      clientVersion: this.deps.clientVersion,
      ...(state.datasetId !== null && { datasetId: state.datasetId }),
    }
  }

  /**
   * Pushes, then pulls when the pushes show something changed elsewhere (or
   * there was nothing to push), and goes round again while landing or the
   * cloud's answers leave something to push. A quiet sync is one or two
   * requests; the cap only stops a sync that keeps finding work.
   */
  private async exchange(run: SyncRun): Promise<void> {
    let pullNeeded = true
    for (let round = 0; round < CONFIG_SYNC_MAX_PUSH_ROUNDS; round++) {
      const pushed = await this.pushAll(run)
      if (pushed.reset) {
        pullNeeded = true
        continue
      }
      if (pushed.sent) pullNeeded = pushed.needsPull
      if (pushed.again) continue
      if (!pullNeeded) return
      const outcome = await this.pull(run)
      pullNeeded = outcome === "reset"
      if (!pullNeeded && !(await this.hasChangesToPush(run))) return
    }
  }

  /**
   * Gets the next push ready, and says whether it has anything. What that
   * finds is kept: a record the cloud's values unparked and that is still too
   * large is parked again now, not at the next sync.
   */
  private hasChangesToPush(run: SyncRun): Promise<boolean> {
    return this.runStep(run, async (state) => {
      const local = await this.readForChange(state, run.account)
      return preparePushChanges(state, local.config, this.deps.now(), this.context).length > 0
    })
  }

  /** Pushes every change there is, in as many pushes as the limits need. */
  private async pushAll(run: SyncRun): Promise<{
    sent: boolean
    needsPull: boolean
    again: boolean
    reset: boolean
  }> {
    const pushes = await this.runStep(run, async (state) => {
      const local = await this.readForChange(state, run.account)
      const built = splitIntoPushes(
        preparePushChanges(state, local.config, this.deps.now(), this.context),
      )
      // On their way from now, the later pushes' too: what each carries is
      // fixed, and its answer must not undo what the user does meanwhile.
      this.inFlight = new Set(built.flat().map((change) => change.key))
      return built
    })
    let needsPull = false
    let again = false
    try {
      for (const changes of pushes) {
        const shape = await this.runStep(run, (state) => this.requestShape(state))
        // With no dataset, the cloud takes the push into whichever account
        // it goes out as.
        if (shape.datasetId === undefined) await this.ensureSameAccount(run)
        let response: ConfigSyncPushOutput
        try {
          response = await this.deps.transport.push({
            ...shape,
            changes: changes.map((change) => change.change),
          })
        } catch (error) {
          if (error instanceof ConfigSyncRequestError && error.kind === "dataset_changed") {
            // The cloud's data was reset: every base goes, nothing is deleted,
            // and the records go again as ones the cloud does not have. No
            // push carries them any more. Unless the push went out as
            // another account.
            this.inFlight = new Set()
            await this.ensureSameAccount(run)
            await this.runStep(run, async (state) => {
              const local = await this.readForChange(state, run.account)
              resetDataset(state, local.config, this.context)
            })
            return { sent: true, needsPull: true, again: false, reset: true }
          }
          throw error
        }
        const outcome = await this.applyPush(run, changes, response)
        needsPull ||= outcome.needsPull
        again ||= outcome.again
      }
    } finally {
      this.inFlight = new Set()
    }
    return { sent: pushes.length > 0, needsPull, again, reset: false }
  }

  private applyPush(run: SyncRun, changes: PreparedChange[], response: ConfigSyncPushOutput) {
    const { account } = run
    return this.runStep(run, async (state) => {
      this.bindOnAnswer(state, run)
      const local = await this.readForChange(state, account)
      const outcome = applyPushResponse(
        state,
        local.config,
        changes,
        response,
        this.deps.now(),
        this.context,
      )
      // Not when another device changed something since: the base lacks it
      // until the pull.
      if (!outcome.needsPull) state.baseTakenAt = this.deps.now()
      await this.land(state, local, (config) =>
        landRecords(
          state,
          config,
          outcome.landed,
          this.landingContext(state, account),
          this.context,
        ),
      )
      // Answered: from the next step on, these records are noted as usual.
      const answered = new Set(changes.map((change) => change.key))
      this.inFlight = new Set([...this.inFlight].filter((key) => !answered.has(key)))
      return outcome
    })
  }

  private async pull(run: SyncRun): Promise<PullOutcome> {
    const { account } = run
    const input = await this.runStep(run, (state) => ({
      ...this.requestShape(state),
      ...(state.knownRev !== null && { knownRev: state.knownRev }),
    }))
    const response = await this.deps.transport.pull(input)
    // Another dataset: the cloud's data was reset, or this is the first pull;
    // or the pull went out as another account.
    if (response.datasetId !== input.datasetId) await this.ensureSameAccount(run)
    return this.runStep(run, async (state) => {
      this.bindOnAnswer(state, run)
      const local = await this.readForChange(state, account)
      const outcome = applyPull(state, local.config, response, this.context)
      // Not when the cloud lost the data the base came from: there is none.
      if (outcome !== "reset") state.baseTakenAt = this.deps.now()
      if (outcome === "changed") {
        await this.land(state, local, (config) =>
          landRecords(
            state,
            config,
            baseKeys(state),
            this.landingContext(state, account),
            this.context,
          ),
        )
      }
      return outcome
    })
  }

  /**
   * The recovery reset: the config goes back to `defaults` on this device only,
   * and sync starts over as on a fresh install. Nothing is pushed for it, no
   * delete least of all. The config is kept in the backups first. A sync that
   * runs meanwhile stops at its next step (`runStep`), so nothing the cloud
   * answers it lands in the new state.
   */
  resetForReinstall(defaults: Config): Promise<void> {
    return this.step(async (state) => {
      this.resets++
      this.lastLanding = null
      this.writeOverLanding = null
      const { config } = await this.deps.storage.readConfig()
      await this.deps.storage.backupConfig(config)
      await this.deps.storage.keepRepairedConfig()
      resetForReinstall(state)
      await this.deps.storage.writeState(state)
      await this.deps.storage.writeConfig(defaults)
    })
  }
}
