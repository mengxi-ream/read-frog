import type {
  ConfigSyncDeletedRecord,
  ConfigSyncPullInput,
  ConfigSyncPullOutput,
  ConfigSyncPushInput,
  ConfigSyncPushOutput,
  ConfigSyncRecord,
  ConfigSyncRejection,
} from "@read-frog/api-contract"
import type { ConfigSyncTransport } from "../engine"
import {
  CONFIG_SYNC_MAX_FIELDS,
  CONFIG_SYNC_MAX_RECORDS,
  CONFIG_SYNC_RECORD_MAX_BYTES,
  configSyncJsonBytes,
  configSyncPullInputSchema,
  configSyncPushInputSchema,
} from "@read-frog/api-contract"
import { ConfigSyncRequestError } from "../errors"

// The server of the protocol (4.2 of the task, and the contract's comments),
// in memory: one account's dataset of one app. Its own bugs would hide the
// engine's, so it is written from the protocol, not from the engine.

interface StoredRecord {
  kind: string
  id: string
  data: Record<string, unknown>
  fieldTimes: Record<string, string>
  minFormat: number
  /** The format each field's value needs, where a push said it needs more than 1. */
  fieldMinFormats?: Record<string, number>
  rev: number
  deletedAt?: string
  /** A deleted record whose data passed the retention and was cleared. */
  purged?: boolean
}

function keyOf(kind: string, id: string) {
  return `${kind}/${id}`
}

let datasetCounter = 0

function newDatasetId(): string {
  datasetCounter += 1
  return `00000000-0000-4000-8000-${String(datasetCounter).padStart(12, "0")}`
}

export type FakeServerFailure =
  | "subscription"
  | "rate_limited"
  | "outdated"
  | "signed_out"
  | "failed"

export class FakeConfigSyncServer {
  datasetId = newDatasetId()
  rev = 0
  readonly records = new Map<string, StoredRecord>()
  readonly requests: Array<{ op: "pull" | "push"; input: unknown }> = []
  /** Records the dataset keeps at most, deleted markers included. */
  maxRecords = CONFIG_SYNC_MAX_RECORDS
  /** The next requests fail like this, one each. */
  readonly failures: FakeServerFailure[] = []
  /** A push the server takes but whose answer never reaches the device. */
  loseNextPushResponse = false

  constructor(private readonly now: () => number) {}

  get pushCount() {
    return this.requests.filter((request) => request.op === "push").length
  }

  get pullCount() {
    return this.requests.filter((request) => request.op === "pull").length
  }

  private fail() {
    const failure = this.failures.shift()
    if (!failure) return
    throw new ConfigSyncRequestError(
      failure,
      failure === "rate_limited" ? { resetAt: this.now() + 30_000 } : {},
    )
  }

  /** The cloud's data is reset: another dataset, from revision 0, with nothing in it. */
  resetDataset() {
    this.datasetId = newDatasetId()
    this.rev = 0
    this.records.clear()
  }

  /**
   * The cloud loses a record, or a deleted record's marker, as a restore of
   * its database to a time before it was written would. The dataset and its
   * revision stay: devices that push afterwards take the revision up again.
   */
  lose(kind: string, id: string) {
    this.records.delete(keyOf(kind, id))
  }

  /**
   * The cloud's database is restored to an earlier time: the same dataset,
   * back at revision `rev`. A record or marker written after it is gone (this
   * server keeps no older version of a record to put back).
   */
  restoreTo(rev: number) {
    for (const [key, record] of this.records) {
      if (record.rev > rev) this.records.delete(key)
    }
    this.rev = rev
  }

  /** A deleted record's data passes the retention. */
  purge(kind: string, id: string) {
    const record = this.records.get(keyOf(kind, id))
    if (record?.deletedAt) {
      record.purged = true
      record.data = {}
      record.fieldTimes = {}
    }
  }

  record(kind: string, id: string): StoredRecord | undefined {
    return this.records.get(keyOf(kind, id))
  }

  /** Puts a record in as a device of another build would. */
  seed(record: Omit<StoredRecord, "rev">) {
    this.rev += 1
    this.records.set(keyOf(record.kind, record.id), { ...structuredClone(record), rev: this.rev })
  }

  private toRecord(record: StoredRecord): ConfigSyncRecord {
    return structuredClone({
      kind: record.kind,
      id: record.id,
      data: record.data,
      fieldTimes: record.fieldTimes,
      minFormat: record.minFormat,
      rev: record.rev,
    }) as ConfigSyncRecord
  }

  private toDeleted(record: StoredRecord): ConfigSyncDeletedRecord {
    return { kind: record.kind, id: record.id, rev: record.rev, deletedAt: record.deletedAt! }
  }

  pull(rawInput: ConfigSyncPullInput): ConfigSyncPullOutput {
    const input = configSyncPullInputSchema.parse(rawInput)
    this.requests.push({ op: "pull", input: structuredClone(input) })
    this.fail()
    if (input.datasetId === this.datasetId && input.knownRev === this.rev) {
      return { unchanged: true, datasetId: this.datasetId, rev: this.rev }
    }
    const all = [...this.records.values()]
    return {
      unchanged: false,
      datasetId: this.datasetId,
      rev: this.rev,
      records: all.filter((record) => !record.deletedAt).map((record) => this.toRecord(record)),
      deleted: all.filter((record) => record.deletedAt).map((record) => this.toDeleted(record)),
    }
  }

  push(rawInput: ConfigSyncPushInput): ConfigSyncPushOutput {
    const input = configSyncPushInputSchema.parse(rawInput)
    this.requests.push({ op: "push", input: structuredClone(input) })
    this.fail()
    if (input.datasetId !== undefined && input.datasetId !== this.datasetId) {
      throw new ConfigSyncRequestError("dataset_changed")
    }
    const previousRev = this.rev
    const nextRev = this.rev + 1
    const now = this.now()
    let changed = false
    const rejected: ConfigSyncRejection[] = []
    const touched = new Set<string>()
    const reject = (kind: string, id: string, reason: ConfigSyncRejection["reason"]) =>
      rejected.push({ kind, id, reason })

    for (const change of input.changes) {
      const key = keyOf(change.kind, change.id)
      touched.add(key)
      const existing = this.records.get(key)

      if (change.op === "delete") {
        if (!existing) {
          if (this.records.size >= this.maxRecords) {
            reject(change.kind, change.id, "limit")
            continue
          }
          this.records.set(key, {
            kind: change.kind,
            id: change.id,
            data: {},
            fieldTimes: {},
            minFormat: 1,
            rev: nextRev,
            deletedAt: new Date(now).toISOString(),
          })
          changed = true
          continue
        }
        if (existing.deletedAt) continue
        if (input.format < existing.minFormat) {
          reject(change.kind, change.id, "locked")
          continue
        }
        if (existing.rev > (change.baseRev ?? 0)) {
          reject(change.kind, change.id, "modified")
          continue
        }
        existing.deletedAt = new Date(now).toISOString()
        existing.rev = nextRev
        changed = true
        continue
      }

      // A patch.
      if (!existing) {
        if (change.baseRev !== undefined) {
          reject(change.kind, change.id, "gone")
          continue
        }
        if (this.records.size >= this.maxRecords) {
          reject(change.kind, change.id, "limit")
          continue
        }
      } else {
        if (input.format < existing.minFormat) {
          reject(change.kind, change.id, "locked")
          continue
        }
        if (
          existing.deletedAt &&
          existing.purged &&
          change.baseRev !== undefined &&
          change.baseRev !== existing.rev
        ) {
          reject(change.kind, change.id, "gone")
          continue
        }
      }

      // A device that took the deletion, and whose user made the record
      // again, names the marker's rev: the record is made from the patch
      // alone. A field the deleted record held that the patch leaves out goes
      // back to no value, and keeps the time it had.
      const remade = !!existing?.deletedAt && change.baseRev === existing.rev
      const record: StoredRecord =
        existing && !remade
          ? structuredClone(existing)
          : {
              kind: change.kind,
              id: change.id,
              data: {},
              fieldTimes: { ...existing?.fieldTimes },
              minFormat: 1,
              fieldMinFormats: {},
              rev: nextRev,
            }
      const marks = { ...record.fieldMinFormats }
      let taken = false
      for (const [field, fieldChange] of Object.entries(change.fields)) {
        const editedAt = Math.min(Date.parse(fieldChange.editedAt), now)
        const current = record.fieldTimes[field]
        if (remade) {
          // Taken whatever its time; a later time the deleted record had stays.
          const time = current === undefined ? editedAt : Math.max(editedAt, Date.parse(current))
          record.fieldTimes[field] = new Date(time).toISOString()
        } else {
          // The later change wins; of two at one time, the one that came first.
          if (current !== undefined && !(editedAt > Date.parse(current))) continue
          record.fieldTimes[field] = new Date(editedAt).toISOString()
        }
        // The format a value needs goes by field: a value that says nothing,
        // or no value, takes the field's mark away.
        if ("unset" in fieldChange) {
          delete record.data[field]
          delete marks[field]
        } else {
          record.data[field] = structuredClone(fieldChange.value)
          if ((fieldChange.minFormat ?? 1) > 1) {
            marks[field] = fieldChange.minFormat!
          } else {
            delete marks[field]
          }
        }
        taken = true
      }
      record.fieldMinFormats = marks
      if (taken) record.minFormat = Math.max(1, ...Object.values(marks))
      if (record.deletedAt) {
        // From a device that had not taken the deletion: merged into what the
        // record held, and back only when something in the patch was later.
        if (!taken) continue
        delete record.deletedAt
        delete record.purged
      }
      if (
        configSyncJsonBytes(record.data) > CONFIG_SYNC_RECORD_MAX_BYTES ||
        Object.keys(record.fieldTimes).length > CONFIG_SYNC_MAX_FIELDS
      ) {
        reject(change.kind, change.id, "too_large")
        continue
      }
      if (existing && !taken) continue
      record.rev = nextRev
      this.records.set(key, record)
      changed = true
    }

    if (changed) this.rev = nextRev
    const records: ConfigSyncRecord[] = []
    const deleted: ConfigSyncDeletedRecord[] = []
    for (const key of touched) {
      const record = this.records.get(key)
      if (!record) continue
      if (record.deletedAt) {
        deleted.push(this.toDeleted(record))
      } else {
        records.push(this.toRecord(record))
      }
    }
    const response = {
      datasetId: this.datasetId,
      previousRev,
      rev: this.rev,
      records,
      deleted,
      rejected,
    }
    if (this.loseNextPushResponse) {
      this.loseNextPushResponse = false
      throw new ConfigSyncRequestError("failed")
    }
    return response
  }

  transport(): ConfigSyncTransport {
    return {
      pull: async (input) => this.pull(structuredClone(input)),
      push: async (input) => this.push(structuredClone(input)),
    }
  }
}
