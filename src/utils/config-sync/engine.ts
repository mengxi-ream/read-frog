import type {
  ConfigSyncPullInput,
  ConfigSyncPullOutput,
  ConfigSyncPushInput,
  ConfigSyncPushOutput,
} from "@read-frog/api-contract"
import type { PreparedChange, PullOutcome, SyncFormatContext } from "./changes"
import type { ConfigSyncFailureKind } from "./errors"
import type { LandingContext } from "./format"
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
  landRecords,
  preparePushChanges,
  reconcile,
  removesRecords,
  resetDataset,
  resetForReinstall,
  splitIntoPushes,
  switchAccount,
  trackConfigChange,
} from "./changes"
import { CONFIG_SYNC_APP, CONFIG_SYNC_MAX_PUSH_ROUNDS } from "./constants"
import { ConfigChangedDuringSyncError, ConfigSyncRequestError } from "./errors"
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
}

/** Where the engine keeps things. The background's is browser storage; the tests' is memory. */
export interface ConfigSyncStorage {
  readState: () => Promise<ConfigSyncState>
  writeState: (state: ConfigSyncState) => Promise<void>
  readConfig: () => Promise<LocalConfig>
  /** Writes a config the sync landed. The change tracker must not take it for one the user made. */
  writeConfig: (config: Config) => Promise<void>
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

  constructor(private readonly deps: ConfigSyncEngineDeps) {
    this.context = deps.context ?? DEFAULT_FORMAT_CONTEXT
  }

  /** Runs `step` on the latest state, after every step before it, and keeps the state it leaves. */
  private step<T>(step: (state: ConfigSyncState) => Promise<T> | T): Promise<T> {
    const task = this.queue.then(async () => {
      const state = await this.deps.storage.readState()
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
   * made on values the cloud has since changed. `compute` runs at least once,
   * even when it changes nothing.
   */
  private async land(
    state: ConfigSyncState,
    local: LocalConfig,
    compute: (config: Config) => Config,
  ): Promise<void> {
    let current = local
    for (let attempt = 1; ; attempt++) {
      const next = compute(current.config)
      if (dequal(next, current.config)) return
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
        await this.deps.storage.writeConfig(next)
        state.landing = false
        return
      }
      // Left marked as landing: the next sync lands the base again.
      if (attempt >= MAX_LANDING_ATTEMPTS) throw new ConfigChangedDuringSyncError()
      trackConfigChange(state, current.config, latest.config, this.deps.now(), this.context)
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
   * The config, with the state made ready to change it: a landing cut short
   * is finished first, and changes not noted yet (the change tracker runs an
   * event behind the config) are counted against the base they were made on.
   */
  private async readForChange(
    state: ConfigSyncState,
    account: ConfigSyncAccount | null,
  ): Promise<LocalConfig> {
    let local = await this.deps.storage.readConfig()
    if (state.landing) {
      await this.reland(state, local, account)
      // Still landing, with no account to land with: nothing is counted until
      // it lands, or the base's values the config lacks would pass for changes.
      if (state.landing) return local
      local = await this.deps.storage.readConfig()
    }
    const toLand = reconcile(state, local.config, local.lastModifiedAt, this.context)
    if (toLand.length > 0) {
      await this.land(state, local, (config) =>
        landRecords(state, config, toLand, this.landingContext(state, account), this.context),
      )
      local = await this.deps.storage.readConfig()
    }
    return local
  }

  /** Notes a write of the config the user made: not a migration, not the sync's own landing. */
  track(previous: Config, next: Config): Promise<boolean> {
    return this.step((state) =>
      trackConfigChange(state, previous, next, this.deps.now(), this.context),
    )
  }

  /** Counts the changes made while nothing was noting them (Beta just turned on, say). */
  reconcile(): Promise<void> {
    return this.step(async (state) => {
      await this.readForChange(state, null)
    })
  }

  /** Lands the base again when a landing was cut short. Sends nothing. */
  recover(account: ConfigSyncAccount | null = null): Promise<void> {
    return this.step(async (state) => {
      if (!state.landing) return
      await this.reland(state, await this.deps.storage.readConfig(), account)
    })
  }

  /** One sync: push what changed here, pull what changed elsewhere, land it. */
  async sync(account: ConfigSyncAccount): Promise<ConfigSyncRunResult> {
    try {
      await this.connect(account)
      await this.exchange(account)
      await this.step((state) => recordSuccess(state, this.deps.now()))
      return { status: "synced" }
    } catch (error) {
      const failure =
        error instanceof ConfigSyncRequestError
          ? error
          : new ConfigSyncRequestError("failed", { cause: error })
      await this.step((state) =>
        recordFailure(state, failure, this.deps.now(), this.deps.clientVersion),
      )
      return { status: "failed", kind: failure.kind, resetAt: failure.resetAt }
    }
  }

  /**
   * Binds the device to the signed-in account. One that never synced simply
   * starts with it, and its records merge with the account's. One that synced
   * with another account takes this account's settings instead, keeping the
   * config it had in the backups.
   */
  private connect(account: ConfigSyncAccount): Promise<void> {
    return this.step(async (state) => {
      let local = await this.deps.storage.readConfig()
      if (state.landing) {
        await this.reland(state, local, account)
        local = await this.deps.storage.readConfig()
      }
      if (state.accountId === account.userId) return
      if (state.accountId === null) {
        // The first merge takes the cloud's later values over what this
        // device had: what it had stays in the backups.
        await this.deps.storage.backupConfig(local.config)
        state.accountId = account.userId
        return
      }
      await this.deps.storage.backupConfig(local.config)
      await this.switchTo(state, local, account.userId, account)
    })
  }

  /** Takes the account's settings instead of the config's (`switchAccount`), and writes them. */
  private async switchTo(
    state: ConfigSyncState,
    local: LocalConfig,
    accountId: string,
    account: ConfigSyncAccount | null,
  ): Promise<void> {
    await this.land(state, local, (config) =>
      switchAccount(
        state,
        config,
        accountId,
        this.landingContext(state, account),
        this.deps.now(),
        this.context,
      ),
    )
    state.switching = false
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
  private async exchange(account: ConfigSyncAccount): Promise<void> {
    let pullNeeded = true
    for (let round = 0; round < CONFIG_SYNC_MAX_PUSH_ROUNDS; round++) {
      const pushed = await this.pushAll(account)
      if (pushed.reset) {
        pullNeeded = true
        continue
      }
      if (pushed.sent) pullNeeded = pushed.needsPull
      if (pushed.again) continue
      if (!pullNeeded) return
      const outcome = await this.pull(account)
      pullNeeded = outcome === "reset"
      if (!pullNeeded && !(await this.hasChangesToPush(account))) return
    }
  }

  /**
   * Gets the next push ready, and says whether it has anything. What that
   * finds is kept: a record the cloud's values unparked and that is still too
   * large is parked again now, not at the next sync.
   */
  private hasChangesToPush(account: ConfigSyncAccount): Promise<boolean> {
    return this.step(async (state) => {
      const local = await this.readForChange(state, account)
      return preparePushChanges(state, local.config, this.deps.now(), this.context).length > 0
    })
  }

  /** Pushes every change there is, in as many pushes as the limits need. */
  private async pushAll(account: ConfigSyncAccount): Promise<{
    sent: boolean
    needsPull: boolean
    again: boolean
    reset: boolean
  }> {
    const pushes = await this.step(async (state) => {
      const local = await this.readForChange(state, account)
      return splitIntoPushes(preparePushChanges(state, local.config, this.deps.now(), this.context))
    })
    let needsPull = false
    let again = false
    for (const changes of pushes) {
      const shape = await this.step((state) => this.requestShape(state))
      let response: ConfigSyncPushOutput
      try {
        response = await this.deps.transport.push({
          ...shape,
          changes: changes.map((change) => change.change),
        })
      } catch (error) {
        if (error instanceof ConfigSyncRequestError && error.kind === "dataset_changed") {
          // The cloud's data was reset: every base goes, nothing is deleted,
          // and the records go again as ones the cloud does not have.
          await this.step(async (state) => {
            const local = await this.readForChange(state, account)
            resetDataset(state, local.config, this.context)
          })
          return { sent: true, needsPull: true, again: false, reset: true }
        }
        throw error
      }
      const outcome = await this.applyPush(account, changes, response)
      needsPull ||= outcome.needsPull
      again ||= outcome.again
    }
    return { sent: pushes.length > 0, needsPull, again, reset: false }
  }

  private applyPush(
    account: ConfigSyncAccount,
    changes: PreparedChange[],
    response: ConfigSyncPushOutput,
  ) {
    return this.step(async (state) => {
      const local = await this.readForChange(state, account)
      const outcome = applyPushResponse(
        state,
        local.config,
        changes,
        response,
        this.deps.now(),
        this.context,
      )
      await this.land(state, local, (config) =>
        landRecords(
          state,
          config,
          outcome.landed,
          this.landingContext(state, account),
          this.context,
        ),
      )
      return outcome
    })
  }

  private async pull(account: ConfigSyncAccount): Promise<PullOutcome> {
    const input = await this.step((state) => ({
      ...this.requestShape(state),
      ...(state.knownRev !== null && { knownRev: state.knownRev }),
    }))
    const response = await this.deps.transport.pull(input)
    return this.step(async (state) => {
      const local = await this.readForChange(state, account)
      const outcome = applyPull(state, local.config, response, this.context)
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
   * delete least of all. The config is kept in the backups first.
   */
  resetForReinstall(defaults: Config): Promise<void> {
    return this.step(async (state) => {
      const { config } = await this.deps.storage.readConfig()
      await this.deps.storage.backupConfig(config)
      await this.deps.storage.keepRepairedConfig()
      resetForReinstall(state)
      await this.deps.storage.writeState(state)
      await this.deps.storage.writeConfig(defaults)
    })
  }
}
