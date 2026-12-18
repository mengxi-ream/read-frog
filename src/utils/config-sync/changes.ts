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
  configSyncChangeSchema,
  configSyncJsonBytes,
} from "@read-frog/api-contract"
import { dequal } from "dequal"
import { CONFIG_SYNC_FORMAT } from "./constants"
import {
  fixedRecordFields,
  parseRecordKey,
  RECORD_KINDS,
  readLocalRecords,
  recordKey,
  syncedValues,
} from "./format"
import { deviceMigrationNames, READ_CONVERSIONS, readRecordData } from "./read-conversions"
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
 * A record this build holds back: the cloud says it needs a newer format, or
 * what the cloud has of it does not fit this build's config. It stays as it
 * is here, but for a setting that says what it is meanwhile (`orElse` in
 * `settings.ts`), and nothing of it is pushed. While sync is on, the pages
 * leave it alone, as `locked.ts` says. Not so one of a kind they never hold
 * back (`RecordKind.alwaysEditable`): the user can change it, and what they
 * change in it goes up, unless the cloud marked it for a newer format
 * (`sendsChanges`).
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

/**
 * The keys of the locked records whose kind `shown` takes. One of a kind this
 * build does not know is always in.
 */
export function lockedRecordKeys(
  state: ConfigSyncState,
  shown: (recordKind: RecordKind) => boolean,
  context: SyncFormatContext = DEFAULT_FORMAT_CONTEXT,
): RecordKey[] {
  const keys = new Set([...Object.keys(state.base), ...Object.keys(state.unlandable)])
  return [...keys]
    .filter((key) => {
      if (!isLockedRecord(state, key, context)) return false
      const known = kindOf(context, key)
      return !known || shown(known.recordKind)
    })
    .sort()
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
  // A record with nothing left to push is parked for nothing.
  if (!state.pending[key]) delete state.parked[key]
}

function hasChanges(pending: PendingRecord | undefined): boolean {
  return !!pending && (Object.keys(pending.fields).length > 0 || pending.restoredAt !== undefined)
}

/**
 * When the base says a field last changed, in ms; none for a field it has no
 * time of. Of a record made again after its deletion landed here (its base is
 * the marker), every field's: the marker's `deletedAt`, as no field of the
 * deleted record has a later time. A change given a time no later than that
 * would lose to the time the cloud keeps for the field from before.
 */
function baseFieldTime(state: ConfigSyncState, key: RecordKey, field: string): number {
  const base = state.base[key]
  if (!base) return Number.NEGATIVE_INFINITY
  const time = Date.parse(isTombstone(base) ? base.deletedAt : (base.fieldTimes[field] ?? ""))
  return Number.isFinite(time) ? time : Number.NEGATIVE_INFINITY
}

/**
 * Notes that the user changed a field at `time`, the time its push gives. It
 * is made later than the base's time for the field: the change was made on
 * the value the user was shown (one the tracker saw, or one `reconcile`
 * found made after the cloud's last answer), and a clock running behind must
 * not lose it to that value. And later than a time noted before, which may
 * have gone out with no answer yet: the cloud keeps the first change it gets
 * for one time.
 */
function noteChange(state: ConfigSyncState, key: RecordKey, field: string, time: number) {
  const pending = pendingOf(state, key)
  pending.fields[field] = Math.max(
    time,
    (pending.fields[field] ?? Number.NEGATIVE_INFINITY) + 1,
    baseFieldTime(state, key, field) + 1,
  )
}

/**
 * What the cloud keeps of a record, as this build reads it: empty with no
 * base. Of a fixed record, only what differs from this build's defaults, as on
 * the device's side: a value a conversion makes the default is no value of the
 * user's.
 */
function baseValues(
  state: ConfigSyncState,
  key: RecordKey,
  context: SyncFormatContext,
  options?: { asMigrated?: boolean; deviceMigrations?: ReadonlySet<string> },
): Record<string, SyncJson> {
  const base = state.base[key]
  if (!base || isTombstone(base)) return {}
  const { kind, id } = parseRecordKey(key)
  const recordKind = kindOf(context, key)?.recordKind
  const data = readRecordData(
    {
      kind,
      id,
      data: base.data,
      fieldTimes: base.fieldTimes,
      defaults: recordKind?.isFixed(id) ? recordKind.defaultFields(id) : undefined,
    },
    context.conversions,
    options,
  )
  if (!recordKind?.isFixed(id)) return data
  return Object.fromEntries(
    Object.entries(data).filter(([field, value]) => !recordKind.isDefault(id, field, value)),
  )
}

function hasLiveBase(state: ConfigSyncState, key: RecordKey): boolean {
  const base = state.base[key]
  return !!base && !isTombstone(base)
}

/**
 * Whether the device's value of a field (in `values`, of a record holding
 * `fields`) is the cloud's (`target`). Against a record the cloud has, a field
 * one side lacks reads as what this build makes of a record without it, the
 * value landing that record would write: a field added with a default in the
 * schema is no difference. A fixed record compares as it is, as both sides
 * keep only what differs from the defaults; so does a record the cloud does
 * not have, which goes whole.
 */
function sameAsBase(
  recordKind: RecordKind,
  id: string,
  field: string,
  values: SyncFields,
  fields: SyncFields,
  target: Record<string, SyncJson>,
  hasBase: boolean,
): boolean {
  const here = Object.hasOwn(values, field)
  const there = Object.hasOwn(target, field)
  if (!hasBase || recordKind.isFixed(id) || here === there) {
    return dequal(values[field], target[field])
  }
  const missing = recordKind.missingValue?.(id, field, here ? target : fields)
  return dequal(here ? values[field] : missing, there ? target[field] : missing)
}

/** The records every device starts with, by kind, to this build (`ConfigSyncState.knownFixedIds`). */
function knownFixedIdSets(context: SyncFormatContext): Record<string, string[]> {
  return Object.fromEntries(context.kinds.map((kind) => [kind.kind, [...kind.fixedIds()]]))
}

/** The sets of fields each kind's records have to this build (see `ConfigSyncState.knownFields`). */
function knownFieldSets(context: SyncFormatContext): Record<string, Record<string, string[]>> {
  return Object.fromEntries(
    context.kinds.map((kind) => [
      kind.kind,
      Object.fromEntries(
        Object.entries(kind.fieldSets?.() ?? { "": kind.knownFields({}) }).map(([name, fields]) => [
          name,
          [...fields],
        ]),
      ),
    ]),
  )
}

/**
 * The kinds this build is the first on this device to sync: those the build
 * that last counted the changes did not have, until this one counts them
 * (`reconcile`). With no record of what that build knew (`knownFields` is
 * empty in a state from before there was one, and on a device that has
 * counted nothing yet), no kind is new.
 */
export function kindsNewHere(state: ConfigSyncState, context: SyncFormatContext): Set<string> {
  const counted = state.knownFields
  if (Object.keys(counted).length === 0) return new Set()
  return new Set(
    context.kinds.filter((kind) => !Object.hasOwn(counted, kind.kind)).map((kind) => kind.kind),
  )
}

/**
 * Takes up the kinds new to this build on this device (`kindsNewHere`), at
 * the start of every step: what the base holds of them goes, so the next pull
 * brings everything again. The build before kept their records in the base as
 * they came, with nothing in the config in step with them: counted against
 * that base, whatever the device holds would pass for a change made on the
 * cloud's value, or for a value older than it. With no base, each kind is
 * counted as on a device that never synced it (`reconcile`): what the user
 * set goes up with the date such changes get, the cloud keeps the later value
 * of each field, and that lands. With its base gone, a record taken out of
 * the config before that pull is no delete to the cloud (`trackConfigChange`
 * forgets one with no base): one the cloud has under the same id lands again.
 * The config is kept in the backups before that count
 * (`ConfigSyncEngine.readForChange`).
 */
export function takeUpNewKinds(state: ConfigSyncState, context: SyncFormatContext): void {
  const fresh = kindsNewHere(state, context)
  if (fresh.size === 0) return
  for (const key of Object.keys(state.base)) {
    if (!fresh.has(parseRecordKey(key).kind)) continue
    delete state.base[key]
    delete state.unlandable[key]
    delete state.parked[key]
    delete state.pending[key]
    state.knownRev = null
  }
}

/* ──────────────────────────────
  Noting what the user changed
  ────────────────────────────── */

/** The fields of a record a write changed, going from `old` to `current`. */
function fieldsChanged(
  recordKind: RecordKind,
  id: string,
  old: SyncFields,
  current: SyncFields,
): string[] {
  const oldValues = syncedValues(recordKind, id, old)
  const values = syncedValues(recordKind, id, current)
  const fields = new Set([...recordKind.knownFields(old), ...recordKind.knownFields(current)])
  return [...fields].filter((field) => !dequal(oldValues[field], values[field]))
}

/**
 * Whether what the user changes in a record held back (`isLockedRecord`)
 * still goes up: its kind is one the pages never hold back
 * (`RecordKind.alwaysEditable`), and it is held back only because the cloud's
 * copy did not fit here. The fields the user changed are noted and pushed
 * like any other, each with its time. The rest of what this build holds of
 * the record is older than the cloud's and no change of the user's: it stays
 * held back, counted for nothing, until the cloud's copy lands (after an
 * update, or once it holds nothing this build cannot store). One the cloud
 * marked for a newer format sends nothing: this build cannot tell what its
 * change would undo.
 */
function sendsChanges(
  state: ConfigSyncState,
  key: RecordKey,
  recordKind: RecordKind,
  context: SyncFormatContext,
): boolean {
  if (!recordKind.alwaysEditable || state.unlandable[key] !== true) return false
  const base = state.base[key]
  return !(base && !isTombstone(base) && base.minFormat > context.format)
}

/**
 * Whether the user changed a record held back, as a count can tell: it no
 * longer holds what its kind leaves of one it cannot store
 * (`RecordKind.heldBackFields`). It is then let go, and counted like any
 * other, whether the tracker noted the change or nothing did (one made with
 * the Beta off, or that Google Drive sync brought). A kind that leaves such a
 * record as the device had it tells of no change that way.
 */
function changedWhileHeldBack(
  state: ConfigSyncState,
  key: RecordKey,
  known: { recordKind: RecordKind; id: string },
  fields: SyncFields | undefined,
  context: SyncFormatContext,
): boolean {
  const { recordKind, id } = known
  if (!fields || !sendsChanges(state, key, recordKind, context)) return false
  const left = recordKind.heldBackFields?.(id)
  return left !== undefined && !dequal(fields, left)
}

/**
 * Notes what a write of the config changed in the synced records, as changed
 * at `now`. For a write the user made: not a migration, and not the sync's own
 * landing, which leave nothing to note.
 *
 * A field put back to what the cloud has (or, in a fixed record the cloud does
 * not have, to the default) is no longer a change. A record that leaves the
 * config is a delete when the cloud has it, or when every device starts with
 * it; one the user made and never pushed is just forgotten.
 *
 * Not so for a record a push on its way carries (`inFlight`): its answer,
 * applied after, would undo what the user does now. Anything done to it is a
 * change of its own, made now: a value put back, a delete of a record the
 * cloud is only now being given, a record back after its delete went.
 */
export function trackConfigChange(
  state: ConfigSyncState,
  previous: Config,
  next: Config,
  now: number,
  context: SyncFormatContext = DEFAULT_FORMAT_CONTEXT,
  inFlight: ReadonlySet<RecordKey> = new Set(),
): boolean {
  const before = readLocal(context, previous)
  const after = readLocal(context, next)
  let tracked = false
  for (const key of new Set([...before.keys(), ...after.keys()])) {
    const known = kindOf(context, key)
    if (!known) continue
    const { recordKind, kind, id } = known
    const old = before.get(key)
    const current = after.get(key)
    if (isLockedRecord(state, key, context)) {
      if (!sendsChanges(state, key, recordKind, context)) continue
      // Made here, or deleted: nothing of it is held back any more. Changed,
      // it stays held back but for the fields noted below.
      if (!old || !current) delete state.unlandable[key]
    }

    if (old && current) {
      const values = syncedValues(recordKind, id, current)
      const target = baseValues(state, key, context)
      const hasBase = hasLiveBase(state, key)
      let changed = false
      for (const field of fieldsChanged(recordKind, id, old, current)) {
        changed = true
        if (
          !inFlight.has(key) &&
          sameAsBase(recordKind, id, field, values, current, target, hasBase)
        ) {
          delete pendingOf(state, key).fields[field]
        } else {
          noteChange(state, key, field, now)
        }
      }
      if (changed) {
        tracked = true
        // Changed since the cloud refused it: worth another try.
        delete state.parked[key]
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
      const hasBase = hasLiveBase(state, key)
      for (const field of recordKind.knownFields(current)) {
        if (
          !inFlight.has(key) &&
          sameAsBase(recordKind, id, field, values, current, target, hasBase)
        ) {
          delete pending.fields[field]
        } else {
          noteChange(state, key, field, now)
        }
      }
      // A record every device starts with came back (a reset to the defaults,
      // an import): the cloud brings it back too, as it is here. Not on a
      // device that has not synced yet: it has nothing to bring back.
      if (recordKind.isFixed(id) && state.accountId !== null) pending.restoredAt = now
      delete state.parked[key]
      tidyPending(state, key)
      continue
    }

    if (old) {
      tracked = true
      delete state.parked[key]
      if (!recordKind.canRemove(id)) continue
      // Deleted on this device by the user: what sync kept of its keys goes too.
      if (kind === "provider") delete state.keyStash[id]
      const base = state.base[key]
      if ((base && !isTombstone(base)) || recordKind.isFixed(id) || inFlight.has(key)) {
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
 * nothing was noting, unless it counts only once seen changed (`notedOnly`),
 * or holds a value nobody may have chosen while the cloud has had no change
 * of it (`unchosen`, for a kind the cloud keeps whole, which also says when
 * a `notedOnly` field of such a kind does count):
 * it takes `changedAt`, when the user last changed a part sync keeps in step,
 * or Google Drive's copy what it brought (`LocalConfig.changedAt`). Not the
 * config's last change,
 * which turning Beta on moves: the change would pass for one made then, and
 * win over every later change from elsewhere. This is also how a device that
 * never synced counts what its user changed, so that the first merge keeps
 * the later of the two values of a field.
 * A field whose `changedAt` is no later than the cloud's time for it is no
 * such change: its value is older than the cloud's (from an older copy Google
 * Drive brought back, say), and the cloud's value lands again. The same goes
 * for a record the cloud deleted, which is deleted again; one every device
 * starts with that is back over the deletion and later than it goes back to
 * the cloud whole, as `trackConfigChange` sends it (`restoredAt`), unless this
 * build is the first to have it (`knownFixedIds`). A date on
 * this browser's clock must also be no later than when the base was last
 * taken from the cloud (`baseTakenAt`): a change made after that counts, even
 * on a clock behind the cloud's, as no answer comes while Beta is off. A date
 * Google Drive brought is on another browser's clock
 * (`LocalConfig.changedHere`), which that time says nothing of.
 * A field that has a time but is back to the cloud's value drops it, unless a
 * push on its way carries the record (`inFlight`, see `trackConfigChange`). A
 * record the user made that the cloud does not have counts as changed in full.
 *
 * Nothing is taken as deleted here: a record missing from the config (a
 * default provider an old install never had, say) is a delete only when the
 * delete was seen happening. One a change nothing noted took out comes back
 * from the cloud's copy once a sync the cloud answers goes through
 * (`missingRecords`).
 *
 * Returns the records to land again, so that the device takes the cloud's
 * values instead of pushing its own: those with a field that differs from the
 * cloud only by what a migration of this build made of a value the user chose
 * after it, or, at the first count on this build, by what a device migration
 * makes of the cloud's value (`deviceMigration`); that is new to this build (a
 * device of a newer build may have set it); or whose difference is older than
 * the cloud's value. And every record
 * this build could not take when it came (`unlandable`): one an update may
 * take now, which then unlocks. Nothing of such a record is counted
 * meanwhile (what the user was seen to change in it is noted already,
 * `sendsChanges`), unless it no longer holds what its kind left of it
 * (`changedWhileHeldBack`): the user changed it, and it counts like any other.
 */
export function reconcile(
  state: ConfigSyncState,
  { config, changedAt, changedHere }: { config: Config; changedAt: number; changedHere: boolean },
  context: SyncFormatContext = DEFAULT_FORMAT_CONTEXT,
  inFlight: ReadonlySet<RecordKey> = new Set(),
): RecordKey[] {
  const local = readLocal(context, config)
  const toLand: RecordKey[] = []
  const answeredAt = changedHere
    ? (state.baseTakenAt ?? Number.NEGATIVE_INFINITY)
    : Number.POSITIVE_INFINITY
  // Whether what nothing noted is no later than the cloud's change at `cloudTime`.
  const olderThanCloud = (cloudTime: number) => changedAt <= Math.min(cloudTime, answeredAt)
  // The fields each kind had to the build that counted last. A field new to
  // this one may hold a value a device of a newer build set, that the older
  // one here could not keep: the cloud's value lands, rather than this
  // device pushing its own (none, or a migration's default) over it. A kind
  // new to this build has no base by now (`takeUpNewKinds`), so no field of
  // it is new in that sense. With no record of the build before (a state
  // from before there was one), nothing is.
  const knownBefore = state.knownFields
  const countedBefore = Object.keys(knownBefore).length > 0
  // So too a record every device starts with that is new to this one: over
  // the cloud's deletion, the deletion lands, rather than this device
  // bringing it back.
  const fixedBefore = state.knownFixedIds
  // The device migrations this build counts first: what they made of a value is told now only.
  const deviceMigrations = new Set(
    deviceMigrationNames(context.conversions).filter(
      (name) => !state.knownDeviceMigrations.includes(name),
    ),
  )
  const fixedNewHere = (kind: string, id: string) =>
    Object.keys(fixedBefore).length > 0 && !fixedBefore[kind]?.includes(id)
  for (const key of new Set([...local.keys(), ...Object.keys(state.pending)])) {
    const known = kindOf(context, key)
    if (!known) {
      delete state.pending[key]
      continue
    }
    const { recordKind, id } = known
    const fields = local.get(key)
    if (isLockedRecord(state, key, context)) {
      if (!changedWhileHeldBack(state, key, known, fields, context)) {
        // What the user was seen to change in it stays noted, to go up.
        if (!sendsChanges(state, key, recordKind, context)) delete state.pending[key]
        continue
      }
      // Counted below like any other record. A change the tracker noted
      // keeps its time, and goes up. One nothing noted goes up when it is
      // later than the cloud's value; otherwise the cloud's value is tried
      // again.
      delete state.unlandable[key]
    }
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

    // A base that is a deletion has no values: a record here was made again,
    // or brought back, after the deletion landed. Later than the deletion, it
    // goes whole, with the marker as its base: one every device starts with
    // as restored, since its fields may all be the defaults. Otherwise, or
    // when this build is the first to have it (a migration put it in), it is
    // deleted again. (A deletion that came while the record had changes
    // dropped its base as it came.)
    const base = state.base[key]
    if (
      base &&
      isTombstone(base) &&
      recordKind.isFixed(id) &&
      recordKind.canRemove(id) &&
      !hasChanges(pending)
    ) {
      if (fixedNewHere(recordKind.kind, id) || olderThanCloud(baseFieldTime(state, key, ""))) {
        toLand.push(key)
      } else {
        pendingOf(state, key).restoredAt = changedAt
      }
    }
    const values = syncedValues(recordKind, id, fields)
    const target = baseValues(state, key, context)
    const migrated = baseValues(state, key, context, { asMigrated: true, deviceMigrations })
    const hasBase = hasLiveBase(state, key)
    const kindCountedBefore = Object.hasOwn(knownBefore, recordKind.kind)
    const setBefore =
      knownBefore[recordKind.kind]?.[recordKind.fieldSetOf?.({ ...target, ...fields }) ?? ""]
    const newHere = (field: string) => hasBase && countedBefore && !setBefore?.includes(field)
    for (const field of recordKind.knownFields({ ...target, ...fields })) {
      const differs = !sameAsBase(recordKind, id, field, values, fields, target, hasBase)
      const time = state.pending[key]?.fields[field]
      // What a migration of this build made of the cloud's value is no change
      // of the user's: the value the user chose comes back when it lands.
      const migratedHere = differs && dequal(values[field], migrated[field])
      if (differs && time === undefined) {
        // In a kind that tells what nobody chose, a field that goes up only
        // once seen changed counts the first time this device counts the kind
        // (`RecordKind.unchosen`).
        const firstCount = recordKind.unchosen !== undefined && !kindCountedBefore
        if (recordKind.notedOnly?.(id, field) && !firstCount) continue
        const inCloud = hasBase && Object.hasOwn((base as BaseRecord).fieldTimes, field)
        if (!inCloud && recordKind.unchosen?.(id, field, values[field])) continue
        const older = base !== undefined && olderThanCloud(baseFieldTime(state, key, field))
        if (migratedHere || newHere(field) || older) {
          if (!toLand.includes(key)) toLand.push(key)
        } else {
          noteChange(state, key, field, changedAt)
        }
      } else if (!differs && time !== undefined && !inFlight.has(key)) {
        delete state.pending[key]!.fields[field]
      }
    }
    tidyPending(state, key)
  }
  state.knownFields = knownFieldSets(context)
  state.knownFixedIds = knownFixedIdSets(context)
  state.knownDeviceMigrations = deviceMigrationNames(context.conversions)
  for (const key of Object.keys(state.unlandable)) {
    if (!toLand.includes(key)) toLand.push(key)
  }
  return toLand
}

/**
 * The records the cloud has that the config lacks, with no delete noted: a
 * change nothing noted took them out (one made with Beta off, an older copy
 * Google Drive brought), and that is no delete (see `reconcile`). The cloud's
 * copy lands again, as at the next pull that brings any change, but only once
 * a sync the cloud answers goes through: until then Google Drive sync carries
 * the config as it is. Only where such changes are counted: the tracker, one
 * event behind, may not have noted a delete the user just made.
 */
export function missingRecords(
  state: ConfigSyncState,
  config: Config,
  context: SyncFormatContext = DEFAULT_FORMAT_CONTEXT,
): RecordKey[] {
  const local = readLocal(context, config)
  return Object.keys(state.base).filter(
    (key) =>
      hasLiveBase(state, key) &&
      !local.has(key) &&
      kindOf(context, key) !== null &&
      state.pending[key]?.deletedAt === undefined,
  )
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
 * A change the cloud would refuse as it reads it (a value nested too deep, an
 * id too long, say) would fail the whole push it went in, and every push
 * after: it is parked instead, until the record changes again.
 */
function parkIfInvalid(
  state: ConfigSyncState,
  key: RecordKey,
  change: ConfigSyncChange,
  now: number,
) {
  if (configSyncChangeSchema.safeParse(change).success) return false
  state.parked[key] = { reason: "invalid", at: now }
  return true
}

/**
 * The changes to push, one per record: each noted field with its time, or the
 * delete. Locked records, but for what the user changed in one that still
 * sends it (`sendsChanges`), and records the cloud refused until they change
 * again are left out. A record too big for the cloud, or a change it would
 * not read, is not sent: it is parked as the cloud would have refused it.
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
    const { recordKind, kind, id } = known
    if (state.parked[key]) continue
    if (isLockedRecord(state, key, context) && !sendsChanges(state, key, recordKind, context)) {
      continue
    }
    const pending = state.pending[key]!
    const entry = state.base[key]
    const base = entry && !isTombstone(entry) ? entry : undefined
    // The record's rev in the base: of the record as the cloud last sent it,
    // or of the marker, for a record made again after its deletion landed
    // here, which the cloud then makes from this change alone.
    const baseRev = entry ? { baseRev: entry.rev } : {}

    if (pending.deletedAt !== undefined) {
      if (local.has(key) || !recordKind.canRemove(id)) continue
      const change: ConfigSyncChange = { op: "delete", kind, id, ...baseRev }
      if (parkIfInvalid(state, key, change, now)) continue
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
        ? [
            ...new Set([
              ...recordKind
                .knownFields(fields)
                .filter((field) => !recordKind.notedOnly?.(id, field)),
              ...Object.keys(pending.fields),
            ]),
          ]
        : Object.keys(pending.fields)
    const changes: Record<string, ConfigSyncFieldChange> = {}
    const fieldTimes: Record<string, number> = {}
    // A value marked for a format above this build's own is a mistake in the
    // marking, which would fail the whole push.
    let markedPastFormat = false
    for (const name of names) {
      // A field that goes with the whole record brought back takes its time
      // now, by the same rules, and keeps it: sent again, it is the same change.
      if (pending.fields[name] === undefined) noteChange(state, key, name, pending.restoredAt!)
      const time = pending.fields[name]!
      if (Object.hasOwn(values, name)) {
        const value = values[name]!
        // A value older formats would misread says which format reads it.
        const minFormat = recordKind.minFormatOf?.(name, value) ?? 1
        if (minFormat > context.format) markedPastFormat = true
        changes[name] = { value, editedAt: toIso(time), ...(minFormat > 1 && { minFormat }) }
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
    if (markedPastFormat) {
      state.parked[key] = { reason: "invalid", at: now }
      continue
    }

    if (
      Object.keys(changes).length > CONFIG_SYNC_MAX_FIELDS ||
      configSyncJsonBytes(values) > CONFIG_SYNC_RECORD_MAX_BYTES
    ) {
      state.parked[key] = { reason: "too_large", at: now }
      continue
    }
    const change: ConfigSyncChange = { op: "patch", kind, id, ...baseRev, fields: changes }
    if (parkIfInvalid(state, key, change, now)) continue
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
 * Drops a record's base. The fields the device has as the cloud had them (in
 * `base`, the one dropped unless another is named) keep the cloud's times, so
 * the record goes whole, as one the cloud does not have, with the times its
 * values were really changed at.
 */
function dropBase(
  state: ConfigSyncState,
  key: RecordKey,
  fields: SyncFields | undefined,
  context: SyncFormatContext,
  base: BaseEntry | undefined = state.base[key],
) {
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
 * A deletion that has just come, while the record has changes of the user's
 * the cloud has not seen: the user changed what they had, not knowing of it.
 * The base goes, so the record goes whole without one and merges into what
 * it held, as a device that had not heard of the deletion would push it: what
 * the user left as it was keeps the times of the base it had, and loses to a
 * later change made elsewhere before the deletion. (A record the user makes
 * again after its deletion landed here keeps the marker as its base instead.)
 */
function dropDeletionUnderChanges(
  state: ConfigSyncState,
  key: RecordKey,
  previous: BaseEntry | undefined,
  fields: SyncFields | undefined,
  context: SyncFormatContext,
) {
  const entry = state.base[key]
  if (isTombstone(entry) && !dequal(entry, previous) && hasChanges(state.pending[key])) {
    dropBase(state, key, fields, context, previous)
  }
}

/**
 * A change made elsewhere that has just come to a record the user deleted
 * here, before the delete went: the user deleted what they had, not knowing
 * of it. The delete loses, as the cloud would refuse it, and the record lands
 * again. Pushed with the new base's rev, it would delete the change unseen.
 */
function dropDeleteUnderChange(
  state: ConfigSyncState,
  key: RecordKey,
  previous: BaseEntry | undefined,
) {
  const entry = state.base[key]
  const pending = state.pending[key]
  if (
    pending?.deletedAt !== undefined &&
    entry &&
    !isTombstone(entry) &&
    entry.rev > (previous?.rev ?? 0)
  ) {
    delete pending.deletedAt
    tidyPending(state, key)
  }
}

/**
 * Deletes the user made while a landing was under way, of records it changes
 * (`landed` is what it made of `before`): made on values the cloud has since
 * changed, they lose as `dropDeleteUnderChange` has it, and the records land
 * again. A record deleted before the landing is left out of it, so the delete
 * of a record the landing changes is one just noted.
 */
export function dropDeletesUnderLanding(
  state: ConfigSyncState,
  before: Config,
  landed: Config,
  context: SyncFormatContext = DEFAULT_FORMAT_CONTEXT,
): void {
  const was = readLocal(context, before)
  const will = readLocal(context, landed)
  for (const [key, pending] of Object.entries(state.pending)) {
    if (pending.deletedAt === undefined || dequal(was.get(key), will.get(key))) continue
    delete pending.deletedAt
    tidyPending(state, key)
  }
}

/** Whether two configs hold the same records, as sync reads them. */
export function sameRecords(
  a: Config,
  b: Config,
  context: SyncFormatContext = DEFAULT_FORMAT_CONTEXT,
): boolean {
  return dequal(readLocal(context, a), readLocal(context, b))
}

/**
 * Landings written to the config one after another (a switch to another
 * account and its pull, say): every config they went through, and what the
 * last made of it.
 */
export interface WrittenLanding {
  /**
   * The configs a page may have read before the last landing, oldest first:
   * the one before the first, what each landing but the last made of it, and
   * a change of the user's between two.
   */
  before: readonly Config[]
  after: Config
  /** A switch to another account: the records it took away are the other account's. */
  switched: boolean
}

/**
 * What to write back over `written`, a page's write made on a config from
 * before the landings, which put back with the page's own change what they
 * had replaced. Each field the landings changed that the write has as one of
 * the configs before had it goes back to what the last landing made it; a
 * value of the write's own stays. A record the landings changed or made that
 * the write leaves out comes back, as a delete loses to a change it did not
 * see. One they took away goes again, unless the write changed it; after a
 * switch to another account, whatever the write did to it, as it is the
 * other account's.
 *
 * Empty unless the write shows it was made before the last landing: a field
 * back as a config before had it, a record taken away back, one made left
 * out. A record the landings changed and the write leaves out is no such
 * sign: the user may have deleted it, having seen the change.
 */
export function undoWriteOverLanding(
  written: Config,
  landing: WrittenLanding,
  context: SyncFormatContext = DEFAULT_FORMAT_CONTEXT,
): RecordWrites {
  const earlier = landing.before.map((config) => readLocal(context, config))
  const landed = readLocal(context, landing.after)
  const now = readLocal(context, written)
  const writes: RecordWrites = new Map()
  let madeBefore = false
  const keys = new Set([...landed.keys(), ...earlier.flatMap((records) => [...records.keys()])])
  for (const key of keys) {
    const known = kindOf(context, key)
    const landedRecord = landed.get(key)
    const was = earlier.map((records) => records.get(key))
    if (!known || was.every((record) => dequal(record, landedRecord))) continue
    const nowRecord = now.get(key)
    let fields: SyncFields | null | undefined
    if (!landedRecord) {
      if (nowRecord && (landing.switched || was.some((record) => dequal(record, nowRecord)))) {
        fields = null
        madeBefore = true
      }
    } else if (!nowRecord) {
      fields = landedRecord
      if (was.includes(undefined)) madeBefore = true
    } else {
      const wasRecords = was.filter((record): record is SyncFields => record !== undefined)
      const names = new Set([...Object.keys(landedRecord), ...wasRecords.flatMap(Object.keys)])
      for (const field of names) {
        if (dequal(nowRecord[field], landedRecord[field])) continue
        if (!wasRecords.some((record) => dequal(nowRecord[field], record[field]))) continue
        fields ??= { ...nowRecord }
        if (Object.hasOwn(landedRecord, field)) fields[field] = landedRecord[field]!
        else delete fields[field]
        madeBefore = true
      }
    }
    if (fields !== undefined) addWrite(writes, known.recordKind, known.id, fields)
  }
  return madeBefore ? writes : new Map()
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
    } else if (pending) {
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
    // A record patched here can come back deleted, when nothing in the patch
    // was later than what it held.
    dropDeletionUnderChanges(state, key, previousBase, local.get(key), context)
  }

  state.datasetId = response.datasetId
  const needsPull = state.knownRev === null || response.previousRev !== state.knownRev
  if (!needsPull) state.knownRev = response.rev
  return { landed, needsPull, again }
}

export type PullOutcome = "unchanged" | "changed" | "reset"

/**
 * Takes a pull: every record and deleted record becomes the base. A pull from
 * a dataset other than the base's, or at a lower revision than the device
 * knows, means the cloud lost the data the base came from.
 *
 * A record the base had that the pull has in neither list was lost by the
 * cloud, not deleted: a deletion leaves a marker for good. Its base goes, and
 * the record goes whole again, as one the cloud does not have; nothing is
 * deleted here. A delete the user made here and that has not gone yet goes
 * without a base, which leaves a marker in the cloud. A record locked for a
 * newer format keeps its base: this build cannot tell which of its fields
 * need that format, and pushed whole, it would be marked for an older one.
 */
export function applyPull(
  state: ConfigSyncState,
  config: Config,
  response: ConfigSyncPullOutput,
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
  const lost: RecordKey[] = []
  for (const [key, entry] of Object.entries(state.base)) {
    if (base[key] || isTombstone(entry)) continue
    if (entry.minFormat > context.format) {
      base[key] = entry
    } else {
      lost.push(key)
    }
  }
  for (const key of Object.keys(state.unlandable)) {
    // Looked at again when it lands.
    if (!dequal(base[key], state.base[key])) delete state.unlandable[key]
  }
  const previous = state.base
  state.base = base
  const local = readLocal(context, config)
  for (const key of lost) {
    dropBase(state, key, local.get(key), context, previous[key])
  }
  for (const key of Object.keys(base)) {
    dropDeletionUnderChanges(state, key, previous[key], local.get(key), context)
    dropDeleteUnderChange(state, key, previous[key])
  }
  state.datasetId = response.datasetId
  state.knownRev = response.rev
  return "changed"
}

/* ──────────────────────────────
  Landing
  ────────────────────────────── */

/**
 * Lands what the base says in the config, for the records named. A field the
 * user changed here that the cloud has not confirmed keeps its value (it goes
 * in the next push, and the cloud decides), unless the cloud already has a
 * change of the field no earlier: then the change has lost, and the cloud's
 * value lands. A record the cloud has that the config does not is added,
 * unless the user deleted it here. A record the cloud deleted is deleted,
 * unless the user changed it here: then it stays, and the next push brings it
 * back in the cloud (merged into what it held when the deletion came on top
 * of the changes, which dropped its base; made from the push alone when the
 * user made it again after the deletion landed).
 *
 * Landing again lands nothing new, so a landing cut short is simply landed
 * again. A record this build cannot store is held back (`isLockedRecord`).
 */
export function landRecords(
  state: ConfigSyncState,
  config: Config,
  keys: Iterable<RecordKey>,
  landingContext: LandingContext,
  context: SyncFormatContext = DEFAULT_FORMAT_CONTEXT,
): Config {
  const local = readLocal(context, config)
  const writes: RecordWrites = new Map()
  const write = (recordKind: RecordKind, id: string, fields: SyncFields | null) => {
    // What the base says of it goes in: held back no longer, unless its kind
    // refuses the write (`writeRecords`).
    delete state.unlandable[recordKey(recordKind.kind, id)]
    addWrite(writes, recordKind, id, fields)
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
      if (hasChanges(pending)) continue
      if (!recordKind.canRemove(id)) {
        const defaults = fixedRecordFields(recordKind, id, {}, current)
        if (!dequal(defaults, current)) write(recordKind, id, defaults)
        continue
      }
      write(recordKind, id, null)
      continue
    }

    if (base.minFormat > context.format) {
      // Needs a newer build: left as it is, and nothing of it goes out. Once
      // the build is updated, it lands (`reconcile`), before anything here
      // that differs from it counts as a change.
      delete state.pending[key]
      state.unlandable[key] = true
      continue
    }
    const data = readRecordData(
      {
        kind: known.kind,
        id,
        data: base.data,
        fieldTimes: base.fieldTimes,
        defaults: recordKind.isFixed(id) ? recordKind.defaultFields(id) : undefined,
      },
      context.conversions,
    )

    if (!current) {
      if (pending?.deletedAt !== undefined) continue
      // The cloud keeps of a fixed record only what differs from the defaults,
      // which may leave out what tells its fields (a default provider's type):
      // its fields are read with the defaults under it.
      const fields = recordKind.knownFields(
        recordKind.isFixed(id) ? { ...recordKind.defaultFields(id), ...data } : data,
      )
      const values: SyncFields = {}
      for (const field of fields) {
        if (Object.hasOwn(data, field)) values[field] = data[field]!
      }
      write(
        recordKind,
        id,
        recordKind.isFixed(id) ? fixedRecordFields(recordKind, id, values, undefined) : values,
      )
      continue
    }

    // A change no later than the cloud's time for its field has lost there
    // already, as the cloud keeps the change it has for a time: the cloud's
    // value lands. (A parked record would never push it to find out.) Not in
    // a record brought back whole that has not gone yet: a field it no longer
    // noted would take the time of the restore again at the push.
    if (pending && pending.restoredAt === undefined) {
      for (const [field, time] of Object.entries(pending.fields)) {
        if (time <= baseFieldTime(state, key, field)) delete pending.fields[field]
      }
      tidyPending(state, key)
    }
    const kept = state.pending[key]
    const localValues = syncedValues(recordKind, id, current)
    const values: SyncFields = {}
    for (const field of recordKind.knownFields({ ...current, ...data })) {
      if (kept?.fields[field] !== undefined) {
        if (Object.hasOwn(localValues, field)) values[field] = localValues[field]!
      } else if (Object.hasOwn(data, field)) {
        values[field] = data[field]!
      }
    }
    const fields = recordKind.isFixed(id)
      ? fixedRecordFields(recordKind, id, values, current, (field) =>
          Object.hasOwn(base.fieldTimes, field),
        )
      : values
    if (!dequal(fields, current)) {
      write(recordKind, id, fields)
      // The cloud changed a parked record: what is left of its changes is
      // looked at again at the next push, as when the user changes it here.
      delete state.parked[key]
    } else {
      // Nothing to write: the config already holds what this landing makes
      // of the record. That need not be the cloud's values: a field the user
      // changed that the cloud has not confirmed keeps its value, as above.
      // Either way nothing of the record is held back.
      delete state.unlandable[key]
    }
  }

  // A record that names a fixed one this config lacks (a setting on a default provider that
  // fresh installs no longer start with) brings it in at its defaults, as the devices that
  // have it hold it. Not one the cloud has a record of, which lands as that record says, nor
  // one deleted here.
  const named = new Set<RecordKey>()
  for (const [recordKind, records] of writes) {
    for (const [id, fields] of records) {
      for (const record of (fields && recordKind.names?.(id, fields)) || []) {
        named.add(recordKey(record.kind, record.id))
      }
    }
  }
  for (const key of named) {
    const known = kindOf(context, key)
    if (!known?.recordKind.isFixed(known.id) || local.has(key) || state.base[key]) continue
    if (state.pending[key]?.deletedAt !== undefined) continue
    if (writes.get(known.recordKind)?.has(known.id)) continue
    write(known.recordKind, known.id, fixedRecordFields(known.recordKind, known.id, {}, undefined))
  }

  return writeRecords(state, config, writes, landingContext, context)
}

/** Records to write into the config, by kind and id: their fields, or null to take them out. */
export type RecordWrites = Map<RecordKind, Map<string, SyncFields | null>>

function addWrite(
  writes: RecordWrites,
  recordKind: RecordKind,
  id: string,
  fields: SyncFields | null,
) {
  if (!writes.has(recordKind)) writes.set(recordKind, new Map())
  writes.get(recordKind)!.set(id, fields)
}

/**
 * Writes records into `config` as a landing does: the API keys of one taken
 * out are kept for when it comes back, and one this build cannot store is
 * held back (`isLockedRecord`). The kinds are written in the order the build
 * lists them (`RECORD_KINDS`), so a setting whose write checks what it names
 * (the prompt in use) finds a prompt of the same landing in the config. A
 * setting that names one not there yet is held back, and lands at a count
 * after the prompt came (`reconcile`).
 *
 * No record held back is let go here: a landing does that for what it writes
 * (`landRecords`), which is what the base says. What goes back over a page's
 * write (`ConfigSyncEngine.catchWriteOverLanding`) is what the landing left
 * of the record, a setting's `orElse` say: let go, it would be counted as a
 * change of the user's and go up over the cloud's value.
 */
export function writeRecords(
  state: ConfigSyncState,
  config: Config,
  writes: RecordWrites,
  landingContext: LandingContext,
  context: SyncFormatContext = DEFAULT_FORMAT_CONTEXT,
): Config {
  let landed = config
  for (const recordKind of context.kinds) {
    const records = writes.get(recordKind)
    if (!records) continue
    const result = recordKind.write(landed, records, landingContext)
    landed = result.config
    for (const id of result.rejected) {
      const key = recordKey(recordKind.kind, id)
      state.unlandable[key] = true
      if (!sendsChanges(state, key, recordKind, context)) delete state.pending[key]
    }
    for (const [id, stashed] of Object.entries(result.removedKeys)) {
      state.keyStash[id] = stashed
    }
    for (const id of result.restoredKeys) {
      delete state.keyStash[id]
    }
  }
  return landed
}

/** Every record the base has. */
export function baseKeys(state: ConfigSyncState): RecordKey[] {
  return Object.keys(state.base)
}

/**
 * Whether going from `previous` to `next` takes records out of the config
 * whole: an action or a provider gone. A built-in action put back to its
 * defaults is not taken out.
 */
export function removesRecords(
  previous: Config,
  next: Config,
  context: SyncFormatContext = DEFAULT_FORMAT_CONTEXT,
): boolean {
  const after = readLocal(context, next)
  return [...readLocal(context, previous).keys()].some((key) => !after.has(key))
}

/* ──────────────────────────────
  Accounts and resets
  ────────────────────────────── */

/**
 * This device last synced with another account: its synced settings make way
 * for this account's. Records the user made go (their API keys are kept for
 * if they come back), the ones every device starts with or that cannot leave
 * the config go back to their defaults (keeping their keys, and a value that
 * is a default already, of an older build too), and everything known of the
 * other account's cloud is forgotten. The caller keeps the config in the
 * backups first.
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
      const stays = recordKind.isFixed(id) || !recordKind.canRemove(id)
      records.set(id, stays ? fixedRecordFields(recordKind, id, {}, fields) : null)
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
  state.switching = true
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
  state.baseTakenAt = null
  state.restoreMissing = false
  state.landing = false
  state.switching = false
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
