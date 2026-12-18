import type { ProviderKeys, RecordKey, SyncJson } from "./format"
import type { SelectionToolbarCustomActionNotebaseAccount } from "@/types/config/selection-toolbar"
import { z } from "zod"

/** A record as the cloud last confirmed it, exactly as it came: the device's base. */
export interface BaseRecord {
  deleted?: undefined
  data: Record<string, SyncJson>
  fieldTimes: Record<string, string>
  minFormat: number
  rev: number
}

/** A record the cloud has as deleted. */
export interface BaseTombstone {
  deleted: true
  rev: number
  deletedAt: string
}

export type BaseEntry = BaseRecord | BaseTombstone

/** What the user changed in a record on this device that the cloud has not confirmed yet. */
export interface PendingRecord {
  /**
   * Each field the user changed since the base, with the time its push gives
   * (ms since epoch): when the user changed it, or just past the base's time
   * for the field, or past the time noted before, whichever is latest.
   */
  fields: Record<string, number>
  /** When the user deleted the record. */
  deletedAt?: number
  /**
   * When a fixed record came back on this device (a reset to the defaults, an
   * import): every field of it goes, so the cloud brings it back too.
   */
  restoredAt?: number
}

export type ConfigSyncStopReason =
  /**
   * The server answered 401: wait for the sign-in to change, or for the user
   * to ask for a sync and be found signed in after all.
   */
  | "signed_out"
  /** The plan does not include sync: wait for a recheck. */
  | "subscription"
  /** The server stopped syncing with this version: wait for an update. */
  | "outdated"

export interface ConfigSyncStop {
  reason: ConfigSyncStopReason
  at: number
  /** For `outdated`: the version the server refused. */
  clientVersion?: string
}

export interface ConfigSyncSession {
  /** A digest of the session cookies the API sees, or null when they cannot be read. */
  digest: string | null
  userId: string
  account: SelectionToolbarCustomActionNotebaseAccount | null
}

export interface ConfigSyncState {
  /** The switch in the options page: on unless the user turned it off. Kept through every reset. */
  enabled: boolean
  /** The account the base came from and this device's changes go to; null until the cloud first answers. */
  accountId: string | null
  datasetId: string | null
  knownRev: number | null
  base: Record<RecordKey, BaseEntry>
  pending: Record<RecordKey, PendingRecord>
  /**
   * Changes the cloud refused for a reason a retry cannot fix (`too_large`,
   * `limit`, one this build does not know), or would refuse as it reads them
   * (`invalid`, found before the push): not pushed again until the record
   * changes again.
   */
  parked: Record<RecordKey, { reason: string; at: number }>
  /**
   * Records this build cannot land: their cloud data needs a newer format, or
   * does not store here. Kept in the base only, and held back: `isLockedRecord`
   * says what that leaves of them in the config and in the pages.
   */
  unlandable: Record<RecordKey, true>
  /** API keys and headers of providers sync took away, by provider id, for when they come back. */
  keyStash: Record<string, ProviderKeys>
  /**
   * When an answer of the cloud last left the base its current data, on this
   * device's clock. A change made here, nothing noting it, that is later is
   * one made on what the cloud gave (no answer came while nothing noted it:
   * the Beta off, on a build that kept cloud sync in the beta), however far
   * the clock is behind the cloud's. Null before any answer.
   */
  baseTakenAt: number | null
  /**
   * Set when changes nothing noted took records out: they come back from the
   * cloud's copy once a sync the cloud answers goes through
   * (`ConfigSyncEngine.sync`).
   */
  restoreMissing: boolean
  /** Set from writing a new base until the config it lands in is written. */
  landing: boolean
  /**
   * Set while the landing is a switch to another account (`switchAccount`):
   * the base and the account are the new account's already, and the config
   * may still hold the old account's records. A landing cut short then does
   * the switch again, or those records would go up as the new account's.
   */
  switching: boolean
  lastSyncAt: number | null
  failures: number
  nextRetryAt: number | null
  rateLimitedUntil: number | null
  /** When a change the user made is due to be pushed. */
  pushDueAt: number | null
  stop: ConfigSyncStop | null
  lastError: { code: string; at: number } | null
  /** When the plan was last looked at while stopped for it. */
  planCheckedAt: number | null
  session: ConfigSyncSession | null
  notices: {
    /** When this device took the settings of another account, until dismissed. */
    accountSwitchedAt: number | null
  }
  /**
   * The fields each kind's records had to the build that last counted the
   * changes (by kind, then by the name of a set of fields: a provider's
   * type, or ""). In a kind that build had, a field the build counting now
   * knows and that one did not may hold, in the base, a value this device
   * could not keep: it lands from the cloud rather than counting as a change.
   * A kind that build did not have is new to this one (`kindsNewHere`): its
   * base goes, and what the device holds of it counts as on a device that
   * never synced it (`takeUpNewKinds`). Empty in a state from before, where
   * no field and no kind is new. Kept through resets: it is of the build, not
   * of the cloud.
   */
  knownFields: Record<string, Record<string, string[]>>
  /**
   * The records every device starts with, by kind, to the build that last
   * counted the changes. One the build counting now adds (a default provider
   * a migration put in) is no record the user brought back: the cloud's
   * deletion of it lands. Empty in a state from before; kept through resets,
   * like `knownFields`.
   */
  knownFixedIds: Record<string, string[]>
  /**
   * The device migrations (`ReadConversion.deviceMigration`) of the build that
   * last counted the changes. One the build counting now adds is told at that
   * count only: a value its migration made of the cloud's lands, and after it
   * a value that differs is the user's. Empty in a state from before; kept
   * through resets, like `knownFields`.
   */
  knownDeviceMigrations: string[]
  /**
   * Whether the build that last started the background notes every change the
   * user makes. The builds that kept cloud sync in the beta noted one only
   * with the Beta on, and dropped this when they wrote the state: on the
   * first start after an update from one, what nothing noted there is
   * counted, as when the Beta went on (`ConfigSyncService.start`). Kept
   * through resets, like `knownFields`.
   */
  notesEveryChange: boolean
}

export function createConfigSyncState(): ConfigSyncState {
  return {
    enabled: true,
    accountId: null,
    datasetId: null,
    knownRev: null,
    base: {},
    pending: {},
    parked: {},
    unlandable: {},
    keyStash: {},
    baseTakenAt: null,
    restoreMissing: false,
    landing: false,
    switching: false,
    lastSyncAt: null,
    failures: 0,
    nextRetryAt: null,
    rateLimitedUntil: null,
    pushDueAt: null,
    stop: null,
    lastError: null,
    planCheckedAt: null,
    session: null,
    notices: { accountSwitchedAt: null },
    knownFields: {},
    knownFixedIds: {},
    knownDeviceMigrations: [],
    notesEveryChange: false,
  }
}

const jsonSchema = z.json() as z.ZodType<SyncJson>
const nullableNumber = z.number().nullable().catch(null)

const baseEntrySchema = z.union([
  z.object({
    deleted: z.literal(true),
    rev: z.number(),
    deletedAt: z.string(),
  }),
  z.object({
    data: z.record(z.string(), jsonSchema),
    fieldTimes: z.record(z.string(), z.string()),
    minFormat: z.number(),
    rev: z.number(),
  }),
])

const pendingRecordSchema = z.object({
  fields: z.record(z.string(), z.number()),
  deletedAt: z.number().optional(),
  restoredAt: z.number().optional(),
})

const accountSchema = z.object({
  id: z.string(),
  name: z.string(),
  email: z.string(),
  image: z.string().nullable().optional(),
})

/**
 * Reads a stored state. Each part that does not read is started afresh on its
 * own: losing the base costs a merge without one (nothing is deleted), losing
 * the changes costs a recount of them from the config.
 */
export const configSyncStateSchema: z.ZodType<ConfigSyncState> = z.object({
  enabled: z.boolean().catch(true),
  accountId: z.string().nullable().catch(null),
  datasetId: z.string().nullable().catch(null),
  knownRev: nullableNumber,
  base: z.record(z.string(), baseEntrySchema).catch({}),
  pending: z.record(z.string(), pendingRecordSchema).catch({}),
  parked: z.record(z.string(), z.object({ reason: z.string(), at: z.number() })).catch({}),
  unlandable: z.record(z.string(), z.literal(true)).catch({}),
  keyStash: z
    .record(
      z.string(),
      z.object({
        apiKey: z.string().optional(),
        headers: z.record(z.string(), z.unknown()).optional(),
      }),
    )
    .catch({}),
  baseTakenAt: nullableNumber,
  restoreMissing: z.boolean().catch(false),
  landing: z.boolean().catch(false),
  switching: z.boolean().catch(false),
  lastSyncAt: nullableNumber,
  failures: z.number().catch(0),
  nextRetryAt: nullableNumber,
  rateLimitedUntil: nullableNumber,
  pushDueAt: nullableNumber,
  stop: z
    .object({
      reason: z.enum(["signed_out", "subscription", "outdated"]),
      at: z.number(),
      clientVersion: z.string().optional(),
    })
    .nullable()
    .catch(null),
  lastError: z.object({ code: z.string(), at: z.number() }).nullable().catch(null),
  planCheckedAt: nullableNumber,
  session: z
    .object({
      digest: z.string().nullable(),
      userId: z.string(),
      account: accountSchema.nullable(),
    })
    .nullable()
    .catch(null),
  notices: z.object({ accountSwitchedAt: nullableNumber }).catch({ accountSwitchedAt: null }),
  knownFields: z.record(z.string(), z.record(z.string(), z.array(z.string()))).catch({}),
  knownFixedIds: z.record(z.string(), z.array(z.string())).catch({}),
  knownDeviceMigrations: z.array(z.string()).catch([]),
  notesEveryChange: z.boolean().catch(false),
})

export function readConfigSyncState(raw: unknown): ConfigSyncState {
  if (raw === null || raw === undefined) return createConfigSyncState()
  const parsed = configSyncStateSchema.safeParse(raw)
  return parsed.success ? parsed.data : createConfigSyncState()
}

/**
 * Whether cloud sync is on in this browser: the switch on, signed in, not
 * stopped, and answered by the cloud at least once (`bindOnAnswer`): a
 * browser whose first sync got no answer (the network, a rate limit, another
 * account signing in) has nothing of its records in the cloud yet.
 */
export function isConfigSyncActiveIn(state: ConfigSyncState): boolean {
  return state.enabled && state.accountId !== null && state.session !== null && state.stop === null
}

export function isTombstone(entry: BaseEntry | undefined): entry is BaseTombstone {
  return entry?.deleted === true
}
