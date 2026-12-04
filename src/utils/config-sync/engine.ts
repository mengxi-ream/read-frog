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
  confirmMassDelete,
  DEFAULT_FORMAT_CONTEXT,
  keepMassDeleted,
  landRecords,
  preparePushChanges,
  reconcile,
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
  /** Keeps the config in the backups, before sync replaces what the user had. */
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
 * older base, where it would pass for a change the user made.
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
   * state goes first, marked as landing; then, if the config is still the one
   * read, the config. A config the user changed meanwhile has the change noted
   * and the landing worked out again on it, so the change is not written over.
   * `compute` runs at least once, even when it changes nothing.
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
      current = latest
    }
  }

  /** Lands the whole base again after a landing was cut short. Sends nothing, notes nothing. */
  private async reland(
    state: ConfigSyncState,
    local: LocalConfig,
    account: ConfigSyncAccount | null,
  ): Promise<void> {
    if (!state.landing) return
    await this.land(state, local, (config) =>
      landRecords(
        state,
        config,
        baseKeys(state),
        this.landingContext(state, account),
        { guardMassDelete: true, now: this.deps.now() },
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
      local = await this.deps.storage.readConfig()
    }
    const toLand = reconcile(state, local.config, local.lastModifiedAt, this.context)
    if (toLand.length > 0) {
      await this.land(state, local, (config) =>
        landRecords(
          state,
          config,
          toLand,
          this.landingContext(state, account),
          { guardMassDelete: false, now: this.deps.now() },
          this.context,
        ),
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
        state.accountId = account.userId
        return
      }
      await this.deps.storage.backupConfig(local.config)
      await this.land(state, local, (config) =>
        switchAccount(
          state,
          config,
          account.userId,
          this.landingContext(state, account),
          this.deps.now(),
          this.context,
        ),
      )
    })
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
      if (!pullNeeded && !(await this.hasChangesToPush())) return
    }
  }

  private hasChangesToPush(): Promise<boolean> {
    return this.step(async (state) => {
      const draft = structuredClone(state)
      const local = await this.deps.storage.readConfig()
      reconcile(draft, local.config, local.lastModifiedAt, this.context)
      return preparePushChanges(draft, local.config, this.deps.now(), this.context).length > 0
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
          { guardMassDelete: false, now: this.deps.now() },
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
      const outcome = applyPull(state, local.config, response, this.deps.now(), this.context)
      if (outcome === "changed") {
        await this.land(state, local, (config) =>
          landRecords(
            state,
            config,
            baseKeys(state),
            this.landingContext(state, account),
            { guardMassDelete: true, now: this.deps.now() },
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
      resetForReinstall(state)
      await this.deps.storage.writeState(state)
      await this.deps.storage.writeConfig(defaults)
    })
  }

  /** The user's answer to a held mass delete. Deleting keeps the config in the backups first. */
  resolveMassDelete(choice: "delete" | "keep", account: ConfigSyncAccount | null): Promise<void> {
    return this.step(async (state) => {
      if (!state.massDelete) return
      const local = await this.readForChange(state, account)
      if (choice === "keep") {
        keepMassDeleted(state, local.config, this.deps.now(), this.context)
        return
      }
      await this.deps.storage.backupConfig(local.config)
      const held = structuredClone(state.massDelete)
      await this.land(state, local, (config) => {
        state.massDelete = structuredClone(held)
        return confirmMassDelete(
          state,
          config,
          this.landingContext(state, account),
          this.deps.now(),
          this.context,
        )
      })
      state.massDelete = null
    })
  }
}
