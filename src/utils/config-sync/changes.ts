import type {
  ConfigSyncChange,
  ConfigSyncDeletedRecord,
  ConfigSyncFieldChange,
  ConfigSyncPullOutput,
  ConfigSyncPushOutput,
  ConfigSyncRecord,
} from "@read-frog/api-contract"
import type { LandingContext, RecordKey, RecordKind, SyncFields, SyncJson } from "./format"
import type { ReadConversion } from "./read-conversions"
import type { BaseEntry, BaseRecord, ConfigSyncState, PendingRecord } from "./state"
import type { Config } from "@/types/config/config"
import {
  CONFIG_SYNC_MAX_CHANGES,
  CONFIG_SYNC_MAX_FIELDS,
  CONFIG_SYNC_PUSH_MAX_BYTES,
  CONFIG_SYNC_RECORD_MAX_BYTES,
  configSyncJsonBytes,
} from "@read-frog/api-contract"
import { dequal } from "dequal"
import { CONFIG_SYNC_FORMAT, CONFIG_SYNC_MASS_DELETE_THRESHOLD } from "./constants"
import {
  fixedRecordFields,
  parseRecordKey,
  RECORD_KINDS,
  readLocalRecords,
  recordKey,
  syncedValues,
} from "./format"
import { READ_CONVERSIONS, readRecordData } from "./read-conversions"
import { isTombstone } from "./state"

// The steps of a sync, each on a draft of the sync state: noting what the
// user changed, recounting it before a push, building the push, taking the
// cloud's answer, and landing what the cloud has in the config. None of them
// touches storage or the network; `engine.ts` does, in the order that keeps a
// sync cut off at any point safe.

/** What the steps need to know about this build. Tests swap them to play other builds. */
export interface SyncFormatContext {
  /** The sync format this build reads and writes. */
  format: number
  conversions: readonly ReadConversion[]
  kinds: readonly RecordKind[]
}

export const DEFAULT_FORMAT_CONTEXT: SyncFormatContext = {
  format: CONFIG_SYNC_FORMAT,
  conversions: READ_CONVERSIONS,
  kinds: RECORD_KINDS,
}

function kindOf(context: SyncFormatContext, key: RecordKey) {
  const { kind, id } = parseRecordKey(key)
  const recordKind = context.kinds.find((candidate) => candidate.kind === kind)
  return recordKind ? { recordKind, kind, id } : null
}

function readLocal(context: SyncFormatContext, config: Config): Map<RecordKey, SyncFields> {
  const records = new Map<RecordKey, SyncFields>()
  if (context.kinds === RECORD_KINDS) return readLocalRecords(config)
  for (const recordKind of context.kinds) {
    for (const [id, fields] of recordKind.read(config)) {
      records.set(recordKey(recordKind.kind, id), fields)
    }
  }
  return records
}

/**
 * A record this build must leave alone: the cloud says it needs a newer
 * format, or what the cloud has of it does not fit this build's config. It
 * stays as it is here, does not run, cannot be changed, and nothing of it is
 * pushed. It is shown as needing an update.
 */
export function isLockedRecord(
  state: ConfigSyncState,
  key: RecordKey,
  context: SyncFormatContext = DEFAULT_FORMAT_CONTEXT,
): boolean {
  const base = state.base[key]
  return (
    (!!base && !isTombstone(base) && base.minFormat > context.format) ||
    state.unlandable[key] === true
  )
}

function isHeld(state: ConfigSyncState, key: RecordKey): boolean {
  return !!state.massDelete?.keys.includes(key)
}

function release(state: ConfigSyncState, key: RecordKey) {
  if (!state.massDelete) return
  const keys = state.massDelete.keys.filter((held) => held !== key)
  state.massDelete = keys.length > 0 ? { ...state.massDelete, keys } : null
}

function pendingOf(state: ConfigSyncState, key: RecordKey): PendingRecord {
  state.pending[key] ??= { fields: {} }
  return state.pending[key]
}

function tidyPending(state: ConfigSyncState, key: RecordKey) {
  const pending = state.pending[key]
  if (
    pending &&
    Object.keys(pending.fields).length === 0 &&
    pending.deletedAt === undefined &&
    pending.restoredAt === undefined
  ) {
    delete state.pending[key]
  }
}

function hasChanges(pending: PendingRecord | undefined): boolean {
  return !!pending && (Object.keys(pending.fields).length > 0 || pending.restoredAt !== undefined)
}

/** What the cloud keeps of a record, as this build reads it: empty with no base. */
function baseValues(
  state: ConfigSyncState,
  key: RecordKey,
  context: SyncFormatContext,
  options?: { asMigrated?: boolean },
): Record<string, SyncJson> {
  const base = state.base[key]
  if (!base || isTombstone(base)) return {}
  return readRecordData(
    { kind: parseRecordKey(key).kind, data: base.data, fieldTimes: base.fieldTimes },
    context.conversions,
    options,
  )
}

/* ──────────────────────────────
  Noting what the user changed
  ────────────────────────────── */

/**
 * Notes what a write of the config changed in the synced records, as changed
 * at `now`. For a write the user made: not a migration, and not the sync's own
 * landing, which leave nothing to note.
 *
 * A field put back to what the cloud has (or, in a record the cloud does not
 * have, to the default) is no longer a change. A record that leaves the config
 * is a delete when the cloud has it, or when every device starts with it; one
 * the user made and never pushed is just forgotten.
 */
export function trackConfigChange(
  state: ConfigSyncState,
  previous: Config,
  next: Config,
  now: number,
  context: SyncFormatContext = DEFAULT_FORMAT_CONTEXT,
): boolean {
  const before = readLocal(context, previous)
  const after = readLocal(context, next)
  let tracked = false
  for (const key of new Set([...before.keys(), ...after.keys()])) {
    const known = kindOf(context, key)
    if (!known || isLockedRecord(state, key, context)) continue
    const { recordKind, kind, id } = known
    const old = before.get(key)
    const current = after.get(key)

    if (old && current) {
      const oldValues = syncedValues(recordKind, id, old)
      const values = syncedValues(recordKind, id, current)
      const target = baseValues(state, key, context)
      let changed = false
      const fields = new Set([...recordKind.knownFields(old), ...recordKind.knownFields(current)])
      for (const field of fields) {
        if (dequal(oldValues[field], values[field])) continue
        changed = true
        const pending = pendingOf(state, key)
        if (dequal(values[field], target[field])) {
          delete pending.fields[field]
        } else {
          pending.fields[field] = now
        }
      }
      if (changed) {
        tracked = true
        // Changed since the cloud refused it: worth another try.
        delete state.parked[key]
        // Changed while held from a mass delete: the user keeps it.
        release(state, key)
        tidyPending(state, key)
      }
      continue
    }

    if (current) {
      // Came into the config: made here, imported, brought back.
      tracked = true
      const pending = pendingOf(state, key)
      delete pending.deletedAt
      const values = syncedValues(recordKind, id, current)
      const target = baseValues(state, key, context)
      for (const field of recordKind.knownFields(current)) {
        if (dequal(values[field], target[field])) {
          delete pending.fields[field]
        } else {
          pending.fields[field] = now
        }
      }
      // A record every device starts with came back (a reset to the defaults,
      // an import): the cloud brings it back too, as it is here. Not on a
      // device that has not synced yet: it has nothing to bring back.
      if (recordKind.isFixed(id) && state.accountId !== null) pending.restoredAt = now
      delete state.parked[key]
      release(state, key)
      tidyPending(state, key)
      continue
    }

    if (old) {
      tracked = true
      release(state, key)
      delete state.parked[key]
      if (!recordKind.canRemove(id)) continue
      // Deleted on this device by the user: what sync kept of its keys goes too.
      if (kind === "provider") delete state.keyStash[id]
      const base = state.base[key]
      if ((base && !isTombstone(base)) || recordKind.isFixed(id)) {
        state.pending[key] = { fields: {}, deletedAt: now }
      } else {
        delete state.pending[key]
      }
    }
  }
  return tracked
}

/* ──────────────────────────────
  Recounting before a push
  ────────────────────────────── */

/**
 * Brings the noted changes in line with the config as it is, before a push.
 * A field that differs from the cloud's (or, with no base, a fixed record's
 * field that differs from the default) and has no time was changed when
 * nothing was noting: it takes the config's last change, `lastModifiedAt`.
 * This is also how a device that never synced counts what its user changed.
 * A field that has a time but is back to the cloud's value drops it. A record
 * the user made that the cloud does not have counts as changed in full.
 *
 * Nothing is taken as deleted here: a record missing from the config (a
 * default provider an old install never had, say) is a delete only when the
 * delete was seen happening.
 *
 * Returns the records whose config differs from the cloud only by what a
 * migration of this build made of a value the user chose after it: they land
 * again, so the device takes the user's value back instead of pushing its own.
 */
export function reconcile(
  state: ConfigSyncState,
  config: Config,
  lastModifiedAt: number,
  context: SyncFormatContext = DEFAULT_FORMAT_CONTEXT,
): RecordKey[] {
  const local = readLocal(context, config)
  const toLand: RecordKey[] = []
  for (const key of new Set([...local.keys(), ...Object.keys(state.pending)])) {
    const known = kindOf(context, key)
    if (!known) {
      delete state.pending[key]
      continue
    }
    if (isLockedRecord(state, key, context)) {
      delete state.pending[key]
      continue
    }
    if (isHeld(state, key)) continue
    const { recordKind, id } = known
    const fields = local.get(key)
    const pending = state.pending[key]

    if (!fields) {
      if (pending) {
        pending.fields = {}
        delete pending.restoredAt
        tidyPending(state, key)
      }
      continue
    }
    if (pending?.deletedAt !== undefined) {
      delete pending.deletedAt
      tidyPending(state, key)
    }

    const base = state.base[key]
    if (isTombstone(base)) {
      // Deleted in the cloud. Landing deletes it here unless the user changed
      // it here, in which case it goes whole and the cloud brings it back.
      if (!hasChanges(state.pending[key])) continue
      delete state.base[key]
    }

    const values = syncedValues(recordKind, id, fields)
    const target = baseValues(state, key, context)
    const migrated = baseValues(state, key, context, { asMigrated: true })
    for (const field of recordKind.knownFields({ ...target, ...fields })) {
      const differs = !dequal(values[field], target[field])
      const time = state.pending[key]?.fields[field]
      // What a migration of this build made of the cloud's value is no change
      // of the user's: the value the user chose comes back when it lands.
      const migratedHere = differs && dequal(values[field], migrated[field])
      if (differs && time === undefined) {
        if (migratedHere) {
          if (!toLand.includes(key)) toLand.push(key)
        } else {
          pendingOf(state, key).fields[field] = lastModifiedAt
        }
      } else if (!differs && time !== undefined) {
        delete state.pending[key]!.fields[field]
      }
    }
    tidyPending(state, key)
  }
  return toLand
}

/* ──────────────────────────────
  Building a push
  ────────────────────────────── */

export interface PreparedChange {
  key: RecordKey
  change: ConfigSyncChange
  /** The time of each field the change carries, to tell its confirmation from a later change. */
  fieldTimes: Record<string, number>
  deletedAt?: number
  restoredAt?: number
  /** The change as JSON in UTF-8 bytes, which the push limits count. */
  bytes: number
}

function toIso(time: number): string {
  return new Date(time).toISOString()
}

/**
 * The changes to push, one per record: each noted field with its time, or the
 * delete. Locked records, ones the cloud refused until they change again, and
 * ones held from a mass delete are left out. A record too big for the cloud
 * is not sent: it is parked as the cloud would have refused it.
 */
export function preparePushChanges(
  state: ConfigSyncState,
  config: Config,
  now: number,
  context: SyncFormatContext = DEFAULT_FORMAT_CONTEXT,
): PreparedChange[] {
  const local = readLocal(context, config)
  const prepared: PreparedChange[] = []
  for (const key of Object.keys(state.pending).sort()) {
    const known = kindOf(context, key)
    if (!known) continue
    if (isLockedRecord(state, key, context) || state.parked[key] || isHeld(state, key)) continue
    const { recordKind, kind, id } = known
    const pending = state.pending[key]!
    const entry = state.base[key]
    const base = entry && !isTombstone(entry) ? entry : undefined
    const baseRev = base ? { baseRev: base.rev } : {}

    if (pending.deletedAt !== undefined) {
      if (local.has(key) || !recordKind.canRemove(id)) continue
      const change: ConfigSyncChange = { op: "delete", kind, id, ...baseRev }
      prepared.push({
        key,
        change,
        fieldTimes: {},
        deletedAt: pending.deletedAt,
        bytes: configSyncJsonBytes(change),
      })
      continue
    }

    const fields = local.get(key)
    if (!fields) continue
    const values = syncedValues(recordKind, id, fields)
    const names =
      pending.restoredAt !== undefined
        ? [...new Set([...recordKind.knownFields(fields), ...Object.keys(pending.fields)])]
        : Object.keys(pending.fields)
    const changes: Record<string, ConfigSyncFieldChange> = {}
    const fieldTimes: Record<string, number> = {}
    for (const name of names) {
      const time = pending.fields[name] ?? pending.restoredAt!
      if (Object.hasOwn(values, name)) {
        changes[name] = { value: values[name]!, editedAt: toIso(time) }
      } else if (base || recordKind.isFixed(id)) {
        changes[name] = { unset: true, editedAt: toIso(time) }
      } else {
        // No value, in a record the cloud does not have: nothing to say.
        delete pending.fields[name]
        continue
      }
      fieldTimes[name] = time
    }
    tidyPending(state, key)
    if (Object.keys(changes).length === 0) continue

    if (
      Object.keys(changes).length > CONFIG_SYNC_MAX_FIELDS ||
      configSyncJsonBytes(values) > CONFIG_SYNC_RECORD_MAX_BYTES
    ) {
      state.parked[key] = { reason: "too_large", at: now }
      continue
    }
    const change: ConfigSyncChange = { op: "patch", kind, id, ...baseRev, fields: changes }
    prepared.push({
      key,
      change,
      fieldTimes,
      restoredAt: pending.restoredAt,
      bytes: configSyncJsonBytes(change),
    })
  }
  return prepared
}

/** Splits changes into pushes the cloud takes: at most so many changes, and so many bytes, each. */
export function splitIntoPushes(changes: readonly PreparedChange[]): PreparedChange[][] {
  const pushes: PreparedChange[][] = []
  let current: PreparedChange[] = []
  // `[` and `]`, and a comma between two changes.
  let bytes = 2
  for (const change of changes) {
    const added = change.bytes + (current.length > 0 ? 1 : 0)
    if (
      current.length > 0 &&
      (current.length >= CONFIG_SYNC_MAX_CHANGES || bytes + added > CONFIG_SYNC_PUSH_MAX_BYTES)
    ) {
      pushes.push(current)
      current = []
      bytes = 2
    }
    current.push(change)
    bytes += change.bytes + (current.length > 1 ? 1 : 0)
  }
  if (current.length > 0) pushes.push(current)
  return pushes
}

/* ──────────────────────────────
  Taking the cloud's answer
  ────────────────────────────── */

function toBaseRecord(record: ConfigSyncRecord): BaseRecord {
  return {
    data: record.data,
    fieldTimes: record.fieldTimes,
    minFormat: record.minFormat,
    rev: record.rev,
  }
}

function toTombstone(record: Pick<ConfigSyncDeletedRecord, "rev" | "deletedAt">): BaseEntry {
  return { deleted: true, rev: record.rev, deletedAt: record.deletedAt }
}

/**
 * Drops a record's base. The fields the device has as the cloud had them keep
 * the cloud's times, so the record goes whole, as one the cloud does not have,
 * with the times its values were really changed at.
 */
function dropBase(
  state: ConfigSyncState,
  key: RecordKey,
  fields: SyncFields | undefined,
  context: SyncFormatContext,
) {
  const base = state.base[key]
  delete state.base[key]
  delete state.unlandable[key]
  const known = kindOf(context, key)
  if (!base || isTombstone(base) || !fields || !known) return
  const values = syncedValues(known.recordKind, known.id, fields)
  const target = baseValues({ ...state, base: { [key]: base } }, key, context)
  for (const field of known.recordKind.knownFields({ ...target, ...fields })) {
    const changedAt = Date.parse(base.fieldTimes[field] ?? "")
    if (
      state.pending[key]?.fields[field] === undefined &&
      Number.isFinite(changedAt) &&
      dequal(values[field], target[field])
    ) {
      pendingOf(state, key).fields[field] = changedAt
    }
  }
}

/**
 * The cloud's data was reset: every base is of data it lost. They all go;
 * the changes and their times stay, nothing is deleted, and the records go
 * again as ones the cloud does not have.
 */
export function resetDataset(
  state: ConfigSyncState,
  config: Config,
  context: SyncFormatContext = DEFAULT_FORMAT_CONTEXT,
): void {
  const local = readLocal(context, config)
  for (const key of Object.keys(state.base)) {
    dropBase(state, key, local.get(key), context)
  }
  state.base = {}
  state.unlandable = {}
  state.massDelete = null
  state.datasetId = null
  state.knownRev = null
}

export interface PushOutcome {
  /** Records whose base changed: their config entries need landing. */
  landed: RecordKey[]
  /** Another device changed something since the last pull. */
  needsPull: boolean
  /** A change the cloud could not take as sent and that goes again (`gone`). */
  again: boolean
}

/** Takes the cloud's answer to a push: new bases, and the changes it confirmed or refused. */
export function applyPushResponse(
  state: ConfigSyncState,
  config: Config,
  sent: readonly PreparedChange[],
  response: ConfigSyncPushOutput,
  now: number,
  context: SyncFormatContext = DEFAULT_FORMAT_CONTEXT,
): PushOutcome {
  const local = readLocal(context, config)
  const records = new Map(
    response.records.map((record) => [recordKey(record.kind, record.id), record]),
  )
  const deleted = new Map(
    response.deleted.map((record) => [recordKey(record.kind, record.id), record]),
  )
  const rejected = new Map(
    response.rejected.map((rejection) => [recordKey(rejection.kind, rejection.id), rejection]),
  )
  const landed: RecordKey[] = []
  let again = false

  for (const change of sent) {
    const { key } = change
    const previousBase = state.base[key]
    const record = records.get(key)
    const marker = deleted.get(key)
    if (record) {
      state.base[key] = toBaseRecord(record)
    } else if (marker) {
      state.base[key] = toTombstone(marker)
    } else {
      delete state.base[key]
    }
    delete state.unlandable[key]
    landed.push(key)

    const rejection = rejected.get(key)
    const pending = state.pending[key]
    if (rejection) {
      switch (rejection.reason) {
        case "gone":
          // The base the change was made on is gone from the cloud: the record
          // goes again, whole, as one the cloud does not have, with the times
          // its values were changed at.
          if (previousBase) {
            state.base[key] = previousBase
          } else {
            delete state.base[key]
          }
          dropBase(state, key, local.get(key), context)
          again = true
          break
        case "modified":
          // Changed elsewhere since this device saw it: the delete loses and the
          // record comes back here.
          if (pending) delete pending.deletedAt
          tidyPending(state, key)
          break
        case "locked":
          delete state.pending[key]
          break
        default:
          // `too_large`, `limit`, or a reason this build does not know: not
          // again until the record changes.
          state.parked[key] = { reason: rejection.reason, at: now }
      }
      continue
    }

    if (!pending) continue
    for (const [field, time] of Object.entries(change.fieldTimes)) {
      // Confirmed: the cloud took it, or kept a later change from elsewhere.
      // A change made here since the push was built stays.
      if (pending.fields[field] === time) delete pending.fields[field]
    }
    if (change.deletedAt !== undefined && pending.deletedAt === change.deletedAt) {
      delete pending.deletedAt
    }
    if (change.restoredAt !== undefined && pending.restoredAt === change.restoredAt) {
      delete pending.restoredAt
    }
    tidyPending(state, key)
  }

  state.datasetId = response.datasetId
  const needsPull = state.knownRev === null || response.previousRev !== state.knownRev
  if (!needsPull) state.knownRev = response.rev
  return { landed, needsPull, again }
}

export type PullOutcome = "unchanged" | "changed" | "reset"

/**
 * Takes a pull: every record and deleted record becomes the base. A record the
 * base had that the pull has in neither list was deleted. A pull from a
 * dataset other than the base's, or at a lower revision than the device
 * knows, means the cloud lost the data the base came from.
 */
export function applyPull(
  state: ConfigSyncState,
  config: Config,
  response: ConfigSyncPullOutput,
  now: number,
  context: SyncFormatContext = DEFAULT_FORMAT_CONTEXT,
): PullOutcome {
  if (response.unchanged) {
    state.datasetId = response.datasetId
    state.knownRev = response.rev
    return "unchanged"
  }
  if (
    state.datasetId !== null &&
    (response.datasetId !== state.datasetId ||
      (state.knownRev !== null && response.rev < state.knownRev))
  ) {
    resetDataset(state, config, context)
    return "reset"
  }

  const base: Record<RecordKey, BaseEntry> = {}
  for (const record of response.records) {
    base[recordKey(record.kind, record.id)] = toBaseRecord(record)
  }
  for (const record of response.deleted) {
    base[recordKey(record.kind, record.id)] = toTombstone(record)
  }
  for (const [key, entry] of Object.entries(state.base)) {
    if (!base[key] && !isTombstone(entry)) {
      base[key] = toTombstone({ rev: response.rev, deletedAt: toIso(now) })
    }
  }
  for (const key of Object.keys(state.unlandable)) {
    // Looked at again when it lands.
    if (!dequal(base[key], state.base[key])) delete state.unlandable[key]
  }
  state.base = base
  state.datasetId = response.datasetId
  state.knownRev = response.rev
  return "changed"
}

/* ──────────────────────────────
  Landing
  ────────────────────────────── */

export interface LandingOptions {
  /** Hold a mass delete for the user to confirm, rather than deleting. */
  guardMassDelete: boolean
  now: number
}

/**
 * Lands what the base says in the config, for the records named. A field the
 * user changed here that the cloud has not confirmed keeps its value (it goes
 * in the next push, and the cloud decides). A record the cloud has that the
 * config does not is added, unless the user deleted it here. A record the
 * cloud deleted is deleted, unless the user changed it here: then it stays,
 * its base goes, and the next push brings it back in the cloud.
 *
 * Landing again lands nothing new, so a landing cut short is simply landed
 * again. A record this build cannot store is left as it was and locked.
 */
export function landRecords(
  state: ConfigSyncState,
  config: Config,
  keys: Iterable<RecordKey>,
  landingContext: LandingContext,
  options: LandingOptions,
  context: SyncFormatContext = DEFAULT_FORMAT_CONTEXT,
): Config {
  const local = readLocal(context, config)
  const writes = new Map<RecordKind, Map<string, SyncFields | null>>()
  const deletions: RecordKey[] = []
  const write = (recordKind: RecordKind, id: string, fields: SyncFields | null) => {
    if (!writes.has(recordKind)) writes.set(recordKind, new Map())
    writes.get(recordKind)!.set(id, fields)
  }

  for (const key of new Set(keys)) {
    const known = kindOf(context, key)
    const base = state.base[key]
    if (!known || !base) continue
    const { recordKind, id } = known
    const current = local.get(key)
    const pending = state.pending[key]

    if (isTombstone(base)) {
      if (!current) {
        if (pending) {
          delete pending.deletedAt
          tidyPending(state, key)
        }
        continue
      }
      if (hasChanges(pending)) {
        delete state.base[key]
        continue
      }
      if (isHeld(state, key)) continue
      if (!recordKind.canRemove(id)) {
        const defaults = fixedRecordFields(recordKind, id, {}, current)
        if (!dequal(defaults, current)) write(recordKind, id, defaults)
        continue
      }
      deletions.push(key)
      continue
    }

    if (base.minFormat > context.format) {
      // Needs a newer build: left as it is, and nothing of it goes out.
      delete state.pending[key]
      continue
    }
    const data = readRecordData(
      { kind: known.kind, data: base.data, fieldTimes: base.fieldTimes },
      context.conversions,
    )

    if (!current) {
      if (pending?.deletedAt !== undefined) continue
      const values: SyncFields = {}
      for (const field of recordKind.knownFields(data)) {
        if (Object.hasOwn(data, field)) values[field] = data[field]!
      }
      write(
        recordKind,
        id,
        recordKind.isFixed(id) ? fixedRecordFields(recordKind, id, values, undefined) : values,
      )
      continue
    }

    const localValues = syncedValues(recordKind, id, current)
    const values: SyncFields = {}
    for (const field of recordKind.knownFields({ ...current, ...data })) {
      if (pending?.fields[field] !== undefined) {
        if (Object.hasOwn(localValues, field)) values[field] = localValues[field]!
      } else if (Object.hasOwn(data, field)) {
        values[field] = data[field]!
      }
    }
    const fields = recordKind.isFixed(id)
      ? fixedRecordFields(recordKind, id, values, current)
      : values
    if (!dequal(fields, current)) write(recordKind, id, fields)
  }

  if (options.guardMassDelete && deletions.length >= CONFIG_SYNC_MASS_DELETE_THRESHOLD) {
    state.massDelete = {
      keys: [...new Set([...(state.massDelete?.keys ?? []), ...deletions])],
      at: state.massDelete?.at ?? options.now,
    }
  } else {
    for (const key of deletions) {
      const known = kindOf(context, key)!
      write(known.recordKind, known.id, null)
    }
  }

  let landed = config
  for (const [recordKind, records] of writes) {
    const result = recordKind.write(landed, records, landingContext)
    landed = result.config
    for (const id of result.rejected) {
      state.unlandable[recordKey(recordKind.kind, id)] = true
    }
    for (const [id, stashed] of Object.entries(result.removedKeys)) {
      state.keyStash[id] = stashed
    }
    for (const id of result.restoredKeys) {
      delete state.keyStash[id]
    }
    for (const [id, fields] of records) {
      const key = recordKey(recordKind.kind, id)
      if (fields === null || !result.rejected.includes(id)) delete state.unlandable[key]
      if (result.rejected.includes(id)) delete state.pending[key]
    }
  }
  return landed
}

/** Every record the base has. */
export function baseKeys(state: ConfigSyncState): RecordKey[] {
  return Object.keys(state.base)
}

/* ──────────────────────────────
  Accounts, resets, mass deletes
  ────────────────────────────── */

/**
 * This device last synced with another account: its synced settings make way
 * for this account's. Records the user made go (their API keys are kept for
 * if they come back), the ones every device starts with go back to their
 * defaults (keeping their keys), and everything known of the other account's
 * cloud is forgotten. The caller keeps the config in the backups first.
 */
export function switchAccount(
  state: ConfigSyncState,
  config: Config,
  accountId: string,
  landingContext: LandingContext,
  now: number,
  context: SyncFormatContext = DEFAULT_FORMAT_CONTEXT,
): Config {
  let next = config
  for (const recordKind of context.kinds) {
    const local = recordKind.read(next)
    const records = new Map<string, SyncFields | null>()
    for (const [id, fields] of local) {
      records.set(id, recordKind.isFixed(id) ? fixedRecordFields(recordKind, id, {}, fields) : null)
    }
    for (const id of recordKind.fixedIds()) {
      if (!local.has(id)) records.set(id, fixedRecordFields(recordKind, id, {}, undefined))
    }
    const result = recordKind.write(next, records, landingContext)
    next = result.config
    for (const [id, keys] of Object.entries(result.removedKeys)) {
      state.keyStash[id] = keys
    }
    for (const id of result.restoredKeys) {
      delete state.keyStash[id]
    }
  }
  forgetCloud(state)
  state.accountId = accountId
  state.notices.accountSwitchedAt = now
  return next
}

function forgetCloud(state: ConfigSyncState) {
  state.datasetId = null
  state.knownRev = null
  state.base = {}
  state.pending = {}
  state.parked = {}
  state.unlandable = {}
  state.massDelete = null
  state.landing = false
}

/**
 * The recovery reset: this device starts over as if just installed. It
 * forgets the cloud and the account, so it connects again like one that never
 * synced, and pushes no delete. The switch and the kept API keys stay.
 */
export function resetForReinstall(state: ConfigSyncState): void {
  forgetCloud(state)
  state.accountId = null
  state.session = null
  state.stop = null
  state.failures = 0
  state.nextRetryAt = null
  state.pushDueAt = null
  state.lastError = null
  state.notices.accountSwitchedAt = null
}

/** The user confirmed a held mass delete: the records go here too. The caller backs up first. */
export function confirmMassDelete(
  state: ConfigSyncState,
  config: Config,
  landingContext: LandingContext,
  now: number,
  context: SyncFormatContext = DEFAULT_FORMAT_CONTEXT,
): Config {
  const keys = state.massDelete?.keys ?? []
  state.massDelete = null
  return landRecords(state, config, keys, landingContext, { guardMassDelete: false, now }, context)
}

/**
 * The user keeps the records a pull would delete: they count as changed just
 * now, so they go whole and the cloud brings them back.
 */
export function keepMassDeleted(
  state: ConfigSyncState,
  config: Config,
  now: number,
  context: SyncFormatContext = DEFAULT_FORMAT_CONTEXT,
): void {
  const local = readLocal(context, config)
  for (const key of state.massDelete?.keys ?? []) {
    const known = kindOf(context, key)
    const fields = local.get(key)
    if (!known || !fields) continue
    if (isTombstone(state.base[key])) delete state.base[key]
    const values = syncedValues(known.recordKind, known.id, fields)
    const pending = pendingOf(state, key)
    for (const field of Object.keys(values)) pending.fields[field] = now
    if (known.recordKind.isFixed(known.id)) pending.restoredAt = now
    tidyPending(state, key)
  }
  state.massDelete = null
}
