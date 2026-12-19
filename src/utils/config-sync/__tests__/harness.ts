import type { ProviderConfig } from "@read-frog/providers"
import type { SyncFormatContext } from "../changes"
import type { ConfigSyncAccount, ConfigSyncRunResult, ConfigSyncStorage } from "../engine"
import type { ConfigSyncState } from "../state"
import type { Config } from "@/types/config/config"
import type { SelectionToolbarCustomAction } from "@/types/config/selection-toolbar"
import { DEFAULT_PROVIDER_CONFIG } from "@read-frog/providers"
import { dequal } from "dequal"
import { configSchema } from "@/types/config/config"
import { DEFAULT_CONFIG } from "@/utils/constants/config"
import { getBuiltInDictionaryAction } from "@/utils/custom-actions"
import { ConfigSyncEngine } from "../engine"
import { readConfigSyncState } from "../state"
import { FakeConfigSyncServer } from "./fake-server"

export const START = Date.parse("2026-12-01T00:00:00.000Z")

export class FakeClock {
  time = START
  now = () => this.time
  advance(ms: number) {
    this.time += ms
  }
}

export function accountOf(userId: string): ConfigSyncAccount {
  return {
    userId,
    account: { id: userId, name: `User ${userId}`, email: `${userId}@example.com`, image: null },
  }
}

/** The cloud: one dataset per account. */
export class FakeCloud {
  readonly servers = new Map<string, FakeConfigSyncServer>()
  constructor(readonly clock: FakeClock) {}
  server(userId: string): FakeConfigSyncServer {
    let server = this.servers.get(userId)
    if (!server) {
      server = new FakeConfigSyncServer(this.clock.now)
      this.servers.set(userId, server)
    }
    return server
  }
}

export class Killed extends Error {}

export function defaultConfig(): Config {
  return configSchema.parse(structuredClone(DEFAULT_CONFIG))
}

export function customAction(
  id: string,
  name = `Action ${id}`,
  overrides: Partial<SelectionToolbarCustomAction> = {},
): SelectionToolbarCustomAction {
  return {
    ...structuredClone(getBuiltInDictionaryAction(DEFAULT_CONFIG.selectionToolbar)),
    id,
    name,
    ...overrides,
  }
}

export function compatibleProvider(id: string, name: string, apiKey?: string): ProviderConfig {
  return {
    ...structuredClone(DEFAULT_PROVIDER_CONFIG["openai-compatible"]),
    id,
    name,
    baseURL: `https://${id}.example/v1`,
    ...(apiKey !== undefined && { apiKey }),
  }
}

export function findAction(config: Config, id: string) {
  return config.selectionToolbar.customActions.find((action) => action.id === id)
}

export function findProvider(config: Config, id: string) {
  return config.providersConfig.find((provider) => provider.id === id) as
    | (ProviderConfig & Record<string, unknown>)
    | undefined
}

/**
 * A browser with the extension: its stored config, its sync state and its
 * backups, all in memory. The user's edits go through `edit`, which notes
 * them as the background's storage watcher does.
 */
export class Device {
  config: Config
  lastModifiedAt: number
  /** When the user last changed what sync keeps in step (`LocalConfig.changedAt`). */
  changedAt: number
  /** Whether `changedAt` is on this browser's clock (`LocalConfig.changedHere`). */
  changedHere = true
  storedState: unknown = null
  readonly backups: Config[] = []
  /** The account the browser is signed in to. */
  account: ConfigSyncAccount | null
  /** The background is stopped right after the next landing kept its state. */
  killAtNextLanding = false
  /** The background is stopped right after it next keeps its state. */
  killAtNextStateWrite = false
  /** Runs while the next pull is on its way, before the cloud answers it. */
  duringNextPull: (() => Promise<void>) | null = null
  /** Runs while the next push is on its way, before the cloud takes it. */
  duringNextPush: (() => Promise<void>) | null = null
  /**
   * Runs once the next landing that changes the config has kept its state,
   * before it reads the config again to write it: the user's change then is
   * one the landing did not see. It cannot wait for the engine, which the
   * landing holds.
   */
  duringNextLanding: (() => void) | null = null
  /**
   * Runs right after the next landing wrote the config, before anything else
   * reads it: a page's write that lands then, before the tracker hears of it.
   */
  afterNextLanding: (() => void) | null = null
  engine: ConfigSyncEngine
  readonly clientVersion: string
  /** How far this browser's clock is from the cloud's: below 0, it runs behind. */
  readonly clockOffset: number

  constructor(
    readonly name: string,
    readonly cloud: FakeCloud,
    options: {
      config?: Config
      userId?: string | null
      context?: SyncFormatContext
      clientVersion?: string
      clockOffset?: number
    } = {},
  ) {
    this.clockOffset = options.clockOffset ?? 0
    this.config = configSchema.parse(structuredClone(options.config ?? defaultConfig()))
    this.lastModifiedAt = this.now()
    this.changedAt = this.lastModifiedAt
    this.account = options.userId === null ? null : accountOf(options.userId ?? "alice")
    this.clientVersion = options.clientVersion ?? "1.70.0"
    this.engine = this.createEngine(options.context)
  }

  /** This browser's clock. */
  readonly now = () => this.cloud.clock.now() + this.clockOffset

  private storage(): ConfigSyncStorage {
    return {
      readState: async () => readConfigSyncState(structuredClone(this.storedState)),
      writeState: async (state) => {
        this.storedState = structuredClone(state)
        if (this.killAtNextStateWrite) {
          this.killAtNextStateWrite = false
          throw new Killed("The background was stopped")
        }
        if (state.landing && this.duringNextLanding) {
          const during = this.duringNextLanding
          this.duringNextLanding = null
          during()
        }
      },
      readConfig: async () => ({
        config: structuredClone(this.config),
        lastModifiedAt: this.lastModifiedAt,
        changedAt: this.changedAt,
        changedHere: this.changedHere,
      }),
      writeConfig: async (config) => {
        if (this.killAtNextLanding) {
          this.killAtNextLanding = false
          throw new Killed("The background was stopped")
        }
        this.config = configSchema.parse(structuredClone(config))
        this.lastModifiedAt = this.now()
        const stored = structuredClone(this.config)
        const after = this.afterNextLanding
        this.afterNextLanding = null
        after?.()
        return stored
      },
      keepRepairedConfig: async () => {},
      // As the browser's: a config the same as the newest backup is not kept again.
      backupConfig: async (config) => {
        if (this.backups.length > 0 && dequal(this.backups.at(-1), config)) return
        this.backups.push(structuredClone(config))
      },
    }
  }

  createEngine(context?: SyncFormatContext) {
    return new ConfigSyncEngine({
      storage: this.storage(),
      transport: {
        pull: async (input) => {
          const during = this.duringNextPull
          this.duringNextPull = null
          await during?.()
          return this.server().transport().pull(input)
        },
        push: async (input) => {
          const during = this.duringNextPush
          this.duringNextPush = null
          await during?.()
          return this.server().transport().push(input)
        },
      },
      now: this.now,
      clientVersion: this.clientVersion,
      context,
    })
  }

  /** A new background: memory gone, storage kept. */
  restart(context?: SyncFormatContext) {
    this.engine = this.createEngine(context)
  }

  server() {
    if (!this.account) throw new Error(`${this.name} is signed out`)
    return this.cloud.server(this.account.userId)
  }

  get state(): ConfigSyncState {
    return readConfigSyncState(structuredClone(this.storedState))
  }

  /** The user changes the config, and the background notes it. */
  async edit(change: (config: Config) => Config | void): Promise<void> {
    const previous = structuredClone(this.config)
    const draft = structuredClone(this.config)
    const result = change(draft) ?? draft
    this.config = configSchema.parse(result)
    this.cloud.clock.advance(1_000)
    this.lastModifiedAt = this.now()
    this.changedAt = this.lastModifiedAt
    this.changedHere = true
    await this.engine.track(previous, structuredClone(this.config))
  }

  /** A write nothing notes: a migration, or one made with the Beta off on an older build. */
  writeUnnoted(change: (config: Config) => Config | void, options: { touch?: boolean } = {}) {
    const draft = structuredClone(this.config)
    this.config = configSchema.parse(change(draft) ?? draft)
    if (options.touch) {
      this.cloud.clock.advance(1_000)
      this.lastModifiedAt = this.now()
      this.changedAt = this.lastModifiedAt
      this.changedHere = true
    }
  }

  /**
   * The user turns the cloud sync Beta on, on a build that kept sync in the
   * beta: a write of a setting sync does not keep, which moves the config's
   * last change and not `changedAt`. Then what nothing noted is counted, as
   * that build did, and as this one does at its first start after an update
   * from such a build: a record it took out comes back with the next sync
   * the cloud answers.
   */
  async turnBetaOn(): Promise<void> {
    this.cloud.clock.advance(1_000)
    this.lastModifiedAt = this.now()
    await this.engine.reconcile()
  }

  async sync(): Promise<ConfigSyncRunResult> {
    const account = this.account
    if (!account) throw new Error(`${this.name} is signed out`)
    this.cloud.clock.advance(1_000)
    // As the background tells: another account signed in since the sync began.
    return await this.engine.sync(
      account,
      undefined,
      async () => this.account !== null && this.account.userId !== account.userId,
    )
  }

  actions() {
    return this.config.selectionToolbar.customActions
  }

  actionNames() {
    return this.actions()
      .map((action) => action.name)
      .sort()
  }

  providerIds() {
    return this.config.providersConfig.map((provider) => provider.id).sort()
  }
}

/** Syncs each device in turn, twice round, so every change has reached every device. */
export async function settle(...devices: Device[]) {
  for (let round = 0; round < 2; round++) {
    for (const device of devices) {
      const result = await device.sync()
      if (result.status !== "synced") {
        throw new Error(`${device.name} failed to sync: ${JSON.stringify(result)}`)
      }
    }
  }
}

/** The synced part of a config: what must be the same on every device of an account. */
export function syncedView(config: Config) {
  return {
    actions: [...config.selectionToolbar.customActions]
      .map(({ sampleData: _sampleData, notebaseConnection, ...action }) => ({
        ...action,
        notebaseConnection: notebaseConnection && {
          ...notebaseConnection,
          connectedAccount: undefined,
        },
      }))
      .sort((a, b) => a.id.localeCompare(b.id)),
    builtInActions: config.selectionToolbar.builtInActions,
    providers: [...config.providersConfig]
      .map((provider) => {
        const { apiKey: _apiKey, headers: _headers, ...rest } = provider as Record<string, unknown>
        return rest
      })
      .sort((a, b) => String(a.id).localeCompare(String(b.id))),
  }
}
