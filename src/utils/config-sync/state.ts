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
  /** Each field the user changed since the base, with when (ms since epoch). */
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
  /** The server answered 401: wait for the sign-in to change. */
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
  /** The account the base came from and this device's changes go to; null before the first sync. */
  accountId: string | null
  datasetId: string | null
  knownRev: number | null
  base: Record<RecordKey, BaseEntry>
  pending: Record<RecordKey, PendingRecord>
  /**
   * Changes the cloud refused for a reason a retry cannot fix (`too_large`,
   * `limit`, one this build does not know): not pushed again until the record
   * changes again.
   */
  parked: Record<RecordKey, { reason: string; at: number }>
  /**
   * Records whose cloud data this build cannot store: kept in the base only,
   * left as they are in the config, and shown as needing an update.
   */
  unlandable: Record<RecordKey, true>
  /** API keys and headers of providers sync took away, by provider id, for when they come back. */
  keyStash: Record<string, ProviderKeys>
  /** Set from writing a new base until the config it lands in is written. */
  landing: boolean
  /** Records a pull would delete, held for the user to confirm. */
  massDelete: { keys: RecordKey[]; at: number } | null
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
    /** "pending" from the first sync until the user dismisses its notice in the popup or options page. */
    firstSync: "pending" | "shown" | null
    /** When this device took the settings of another account, until dismissed. */
    accountSwitchedAt: number | null
  }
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
    landing: false,
    massDelete: null,
    lastSyncAt: null,
    failures: 0,
    nextRetryAt: null,
    rateLimitedUntil: null,
    pushDueAt: null,
    stop: null,
    lastError: null,
    planCheckedAt: null,
    session: null,
    notices: { firstSync: null, accountSwitchedAt: null },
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
  landing: z.boolean().catch(false),
  massDelete: z
    .object({ keys: z.array(z.string()), at: z.number() })
    .nullable()
    .catch(null),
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
  notices: z
    .object({
      firstSync: z.enum(["pending", "shown"]).nullable().catch(null),
      accountSwitchedAt: nullableNumber,
    })
    .catch({ firstSync: null, accountSwitchedAt: null }),
})

export function readConfigSyncState(raw: unknown): ConfigSyncState {
  if (raw === null || raw === undefined) return createConfigSyncState()
  const parsed = configSyncStateSchema.safeParse(raw)
  return parsed.success ? parsed.data : createConfigSyncState()
}

export function isTombstone(entry: BaseEntry | undefined): entry is BaseTombstone {
  return entry?.deleted === true
}
