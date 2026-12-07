import type { ConfigSyncAccount } from "@/utils/config-sync/engine"
import type { ConfigSyncPlan } from "@/utils/config-sync/scheduler"
import type { ConfigSyncRequestOutcome } from "@/utils/config-sync/service"
import { dequal } from "dequal"
import { browser, storage } from "#imports"
import { digestSessionCookies, readApiSessionCookies } from "@/utils/auth/api-session"
import { backgroundAuthClient } from "@/utils/auth/background-auth-client"
import {
  backUpConfig,
  CONFIG_SYNC_LOCKED_ITEM,
  createBrowserConfigSyncStorage,
  hasStoredConfigSyncState,
  writeConfigAsOwnWrite,
  writeConfigFromDrive,
} from "@/utils/config-sync/browser-storage"
import { ConfigSyncEngine } from "@/utils/config-sync/engine"
import { ConfigSyncService } from "@/utils/config-sync/service"
import { createOrpcConfigSyncTransport } from "@/utils/config-sync/transport"
import { readStoredConfig } from "@/utils/config/storage"
import { EXTENSION_VERSION } from "@/utils/constants/app"
import { CONFIG_STORAGE_KEY } from "@/utils/constants/config"
import { createLogger } from "@/utils/logging/logger"
import { onMessage } from "@/utils/message"
import { createNotebaseConnectedAccountSnapshot } from "@/utils/notebase/connection"
import { backgroundOrpcClient } from "@/utils/orpc/background-client"

const log = createLogger("background/config-sync")

let service: ConfigSyncService | null = null
let ready: Promise<unknown> = Promise.resolve()

async function readBetaEnabled(): Promise<boolean> {
  const stored = await readStoredConfig()
  return stored?.config.betaExperience.cloudSync === true
}

async function fetchAccount(): Promise<ConfigSyncAccount | null> {
  // Throws when the server can't be reached: the sync is tried again later.
  const { data: session, error } = await backgroundAuthClient.getSession()
  if (error) throw new Error(`Could not read the session: ${error.status}`)
  if (!session?.user) return null
  return {
    userId: session.user.id,
    account: createNotebaseConnectedAccountSnapshot(session.user) ?? null,
  }
}

async function readPlan(): Promise<ConfigSyncPlan | null> {
  const status = await backgroundOrpcClient.billing.status()
  return status.plan
}

function createService(): ConfigSyncService {
  const now = () => Date.now()
  const engine = new ConfigSyncEngine({
    storage: createBrowserConfigSyncStorage(),
    transport: createOrpcConfigSyncTransport(backgroundOrpcClient),
    now,
    clientVersion: EXTENSION_VERSION,
  })
  return new ConfigSyncService({
    engine,
    now,
    clientVersion: EXTENSION_VERSION,
    readBetaEnabled,
    probeSession: async () => {
      const cookies = await readApiSessionCookies()
      if (cookies === null) return { mayBeSignedIn: true, digest: null }
      if (cookies.length === 0) return { mayBeSignedIn: false, digest: null }
      return { mayBeSignedIn: true, digest: await digestSessionCookies(cookies) }
    },
    fetchAccount,
    readPlan,
    alarms: {
      get: (name) => browser.alarms.get(name),
      create: (name, info) => browser.alarms.create(name, info),
      clear: (name) => browser.alarms.clear(name),
    },
    // Written only when it changes: a background starting with Beta off
    // clears the list, and starts often.
    writeLocked: async (keys) => {
      const stored = (await storage.getItem<string[]>(CONFIG_SYNC_LOCKED_ITEM)) ?? []
      if (dequal(stored, keys)) return
      await storage.setItem(CONFIG_SYNC_LOCKED_ITEM, keys)
    },
  })
}

/** Runs `task` once the config is ready, logging what fails. */
function whenReady<T>(what: string, task: (service: ConfigSyncService) => Promise<T>): Promise<T> {
  return ready.then(async () => {
    try {
      return await task(service!)
    } catch (error) {
      log.error(`Cloud sync: ${what} failed`, { error })
      throw error
    }
  })
}

function logOutcome(trigger: string, outcome: ConfigSyncRequestOutcome) {
  if (outcome.status === "failed") log.warn("Cloud sync failed", { trigger, kind: outcome.kind })
  else log.debug("Cloud sync", { trigger, ...outcome })
}

function requestSync(
  trigger: "startup" | "open" | "manual",
  plan?: ConfigSyncPlan | null,
): Promise<ConfigSyncRequestOutcome> {
  return whenReady(`a sync (${trigger})`, async (current) => {
    const outcome = await current.request(trigger, plan)
    logOutcome(trigger, outcome)
    return outcome
  })
}

/**
 * Cloud sync of the config. Every listener is registered here, synchronously;
 * nothing runs before the config is initialized (`backgroundReady`), so no
 * sync ever lands on a config a migration is about to replace.
 */
export function setupConfigSync(backgroundReady: () => Promise<unknown>): void {
  service = createService()
  ready = backgroundReady().then(async () => {
    try {
      await service!.start()
    } catch (error) {
      log.error("Cloud sync could not start", { error })
    }
  })

  // The change tracker: every write of the config, from any page, with the
  // value it replaced. In order: each waits for the same promise.
  storage.watch<unknown>(`local:${CONFIG_STORAGE_KEY}`, (newValue, oldValue) => {
    void whenReady("noting a change", (current) =>
      current.onConfigChanged(newValue, oldValue),
    ).catch(() => {})
  })

  browser.alarms.onAlarm.addListener((alarm) => {
    void whenReady("an alarm", (current) => current.onAlarm(alarm.name)).catch(() => {})
  })

  browser.runtime.onStartup.addListener(() => {
    void requestSync("startup").catch(() => {})
  })

  onMessage("configSyncOpened", (message) => {
    void requestSync("open", message.data.plan).catch(() => {})
  })
  onMessage("configSyncNow", (message) => requestSync("manual", message.data.plan))
  onMessage("configSyncSetEnabled", (message) =>
    whenReady("the switch", (current) =>
      current.setEnabled(message.data.enabled, message.data.plan),
    ),
  )
  onMessage("configSyncDismissNotice", (message) =>
    whenReady("dismissing a notice", (current) => current.dismissNotice(message.data.notice)),
  )
  onMessage("writeConfigFromGoogleDrive", (message) =>
    whenReady("writing what Google Drive brought", () =>
      writeConfigFromDrive(message.data.config, message.data.meta),
    ),
  )
  onMessage("resetConfigForReinstall", (message) =>
    whenReady("the recovery reset", async (current) => {
      // A browser that never had Beta on has nothing of sync to start over.
      if (!(await hasStoredConfigSyncState())) {
        const stored = await readStoredConfig()
        if (stored) await backUpConfig(stored.config)
        await writeConfigAsOwnWrite(message.data.config)
        return
      }
      await current.resetForReinstall(message.data.config)
    }),
  )
}

/** The extension was updated: one sync, as at a browser start. */
export function syncConfigAfterUpdate(): void {
  void requestSync("startup").catch(() => {})
}

/**
 * The session cookies changed. A new sign-in syncs at once; a refresh of the
 * same session, which sets the same cookie again, does nothing.
 */
export function noteConfigSyncSessionChange(): void {
  if (!service) return
  void whenReady("noting a sign-in", (current) => current.onSessionChanged()).catch(() => {})
}
