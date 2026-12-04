import type { SyncJson } from "./format"

/**
 * How a value another device wrote in an older way is read now (rule 10:
 * upgrading never writes to the cloud). A config migration that changes how a
 * synced value is stored, or swaps a value the user had for another, registers
 * one here, so that what the cloud holds reads the way the migrated config
 * does. Both the records a pull brings and the base the device compares its
 * config with go through it first, so a value only the migration changed is
 * never taken for one the user changed, and never pushed.
 *
 * See `src/utils/config/migration-scripts/SYNC.md` for when a migration needs one.
 */
export interface ReadConversion {
  kind: string
  field: string
  /**
   * When the build with the migration was released (ms since epoch). A value
   * last changed before then is converted: it was there when the migration
   * ran. One changed later is the user's own choice, made knowing the new
   * values, and is kept. Leave it out to convert every value (a value written
   * the old way means the same whenever it was written).
   */
  releasedAt?: number
  /** The value as this build reads it; undefined for no value. */
  convert: (value: SyncJson) => SyncJson | undefined
}

/** Empty: the sync format starts here, so nothing is written in an older way yet. */
export const READ_CONVERSIONS: readonly ReadConversion[] = []

interface ConvertibleRecord {
  kind: string
  data: Record<string, SyncJson>
  fieldTimes: Record<string, string>
}

/**
 * The record's data as this build reads it. The record itself is left as it is.
 *
 * `asMigrated` converts every value, whenever it was changed: what this
 * build's migrations made of the value on a device that had it. A value the
 * user chose after a migration's release is still theirs, but a device whose
 * migration replaced it did not choose otherwise, so it takes the user's
 * value back rather than pushing its own.
 */
export function readRecordData(
  record: ConvertibleRecord,
  conversions: readonly ReadConversion[] = READ_CONVERSIONS,
  { asMigrated = false }: { asMigrated?: boolean } = {},
): Record<string, SyncJson> {
  let data = record.data
  for (const conversion of conversions) {
    if (conversion.kind !== record.kind || !Object.hasOwn(data, conversion.field)) continue
    if (conversion.releasedAt !== undefined && !asMigrated) {
      const changedAt = Date.parse(record.fieldTimes[conversion.field] ?? "")
      // A value with no time of its own counts as from before.
      if (Number.isFinite(changedAt) && changedAt >= conversion.releasedAt) continue
    }
    const converted = conversion.convert(data[conversion.field]!)
    data = { ...data }
    if (converted === undefined) {
      delete data[conversion.field]
    } else {
      data[conversion.field] = converted
    }
  }
  return data
}
