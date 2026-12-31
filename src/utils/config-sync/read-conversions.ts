import type { SyncJson } from "./format"
import { REPLACEMENTS as V149_REPLACEMENTS } from "@/utils/config/migration-scripts/v148-to-v149"
import { spreadReasoningLevel } from "@/utils/config/migration-scripts/v152-to-v153"
import { REPLACEMENTS as V158_REPLACEMENTS } from "@/utils/config/migration-scripts/v157-to-v158"
import { REPLACEMENTS as V160_REPLACEMENTS } from "@/utils/config/migration-scripts/v159-to-v160"
import { moveProviderId, moveProviderIdList } from "@/utils/config/migration-scripts/v160-to-v161"
import { REPLACEMENTS as V165_REPLACEMENTS } from "@/utils/config/migration-scripts/v164-to-v165"
import {
  TENSDAQ_MODELS,
  toCustomModel,
  toTensdaqBaseURL,
} from "@/utils/config/migration-scripts/v165-to-v166"
import { isPhoneOrTablet } from "@/utils/config/migration-scripts/v167-to-v168"

/**
 * How a value another device wrote in an older way is read now, as upgrading
 * never writes to the cloud. A config migration that changes how a
 * synced value is stored, or swaps a value the user had for another, registers
 * one here, so that what the cloud holds reads the way the migrated config
 * does. Both the records a pull brings and the base the device compares its
 * config with go through it first, so a value only the migration changed is
 * never taken for one the user changed, and never pushed. A device
 * migration's conversion (`deviceMigration`) is the exception: it applies only
 * at the first count of the changes after the update.
 *
 * See `src/utils/config/migration-scripts/SYNC.md` for when a migration needs one.
 */
export interface ReadConversion {
  kind: string
  field: string
  /**
   * When the migration was written (ms since epoch): a moment already past,
   * never a planned release date (SYNC.md). A value last changed before then
   * is converted: it was there when the migration ran. One changed later is
   * the user's own choice, made knowing the new values, and is kept. Leave it
   * out to convert every value (a value written the old way means the same
   * whenever it was written).
   */
  releasedAt?: number
  /**
   * For a migration that moved a value by something only the device knows (SYNC.md, rule 3): its
   * name, unique among the conversions. Such a conversion never applies as the value is read. It
   * tells what this device's migration made of the cloud's value only in the first count of the
   * changes on a build that has it (`ConfigSyncState.knownDeviceMigrations`), so the device takes
   * the cloud's value back rather than sending its own. A value that differs later is the user's.
   */
  deviceMigration?: string
  /**
   * The value as this build reads it; undefined for no value. `record` is the
   * record as the cloud has it, every field as written, with this build's
   * defaults under it for a fixed record (`ConvertedRecord`): a conversion may
   * go by its id, by a provider's type, which no user changes but a migration
   * may have (SYNC.md, "Changing a provider's type"), and by the old value;
   * not by another field that can change.
   */
  convert: (value: SyncJson, record: ConvertedRecord) => SyncJson | undefined
}

/**
 * A record as a conversion sees it: as the cloud has it. Of a fixed record
 * (a built-in action, a default provider), the cloud keeps
 * only what differs from the defaults, which leaves out what tells its fields
 * (a default provider's type): `data` has this build's defaults under the
 * cloud's values.
 */
export interface ConvertedRecord {
  id: string
  data: Readonly<Record<string, SyncJson>>
  fieldTimes: Readonly<Record<string, string>>
}

/**
 * A conversion added here stays for good, however old its migration: a
 * value written the old way stays in the cloud until someone changes that
 * field or the record goes up whole, which may be never, and every device
 * that reads it needs the conversion. Like a migration, each one names its
 * values itself, so a later change of a default cannot change what it reads.
 */
export const READ_CONVERSIONS: readonly ReadConversion[] = [
  // v144-to-v145: a fallback voice on an English-only old default.
  {
    kind: "setting",
    field: "value",
    releasedAt: Date.parse("2026-12-08T00:00:00.000Z"),
    convert: (value, record) =>
      record.id === "tts.defaultVoice" &&
      (value === "en-US-GuyNeural" || value === "en-US-DavisNeural")
        ? "en-US-AndrewMultilingualNeural"
        : value,
  },
  // v147-to-v148: IF API no longer serves GPT-6 Luna. No releasedAt: a model
  // the provider no longer serves moves whenever it was written.
  {
    kind: "provider",
    field: "model",
    convert: (value, record) => {
      if (record.data.provider !== "ifapi" || !isJsonObject(value)) return value
      const typed = value.customModel
      if (
        value.isCustomModel === true &&
        typeof typed === "string" &&
        typed.trim().toLowerCase() === "gpt-6-luna"
      ) {
        return { ...value, model: "claude-haiku-5-5", isCustomModel: false, customModel: null }
      }
      return value.model === "gpt-6-luna" ? { ...value, model: "claude-haiku-5-5" } : value
    },
  },
  // v148-to-v149: the models dropped from the lists that release, by the migration's own
  // frozen table. No releasedAt: a model the provider shut down moves whenever it was written.
  {
    kind: "provider",
    field: "model",
    convert: (value, record) => moveOffRemovedModel(value, record, V149_REPLACEMENTS),
  },
  // v152-to-v153: a Built-in AI model's one reasoning level became one per use of
  // the model. No releasedAt: a level an older build writes means that level for
  // every use whenever it was written.
  {
    kind: "builtin_ai_model",
    field: "reasoning",
    convert: (value) => (typeof value === "string" ? spreadReasoningLevel(value) : value),
  },
  // v154-to-v155: "panel" became "translate" where the side panel's beta was off, a switch each
  // device keeps to itself. A "panel" in the cloud is a pick the user made, and a device whose
  // migration replaced it takes it back.
  {
    kind: "setting",
    field: "value",
    deviceMigration: "v155-frog-click",
    convert: (value, record) =>
      record.id === "floatingButton.clickAction" && value === "panel" ? "translate" : value,
  },
  // v157-to-v158: Together AI's Qwen3.7 Max and OpenRouter's free Grok 4 Fast, which those
  // providers no longer serve, by the migration's own frozen table. No releasedAt, as for v149.
  // It comes after v149's, which moves Together's Qwen3.5 397B to Qwen3.7 Max.
  {
    kind: "provider",
    field: "model",
    convert: (value, record) => moveOffRemovedModel(value, record, V158_REPLACEMENTS),
  },
  // v159-to-v160: the models OpenAI, Bedrock and OpenRouter shut down in January 2027, and four
  // Hugging Face no longer serves, by the migration's own frozen table. No releasedAt, as for v149.
  {
    kind: "provider",
    field: "model",
    convert: (value, record) => moveOffRemovedModel(value, record, V160_REPLACEMENTS),
  },
  // v160-to-v161: Built-in AI's Claude Sonnet 5.5 became Claude Sonnet 5.6, in every setting that
  // names a provider, the Translation Hub's list, and the actions. No releasedAt: the server runs
  // the old id as Sonnet 5.6, so it means the same model whenever it was written.
  {
    kind: "setting",
    field: "value",
    convert: (value, record) =>
      record.id === "translationHub.selectedProviderIds" && Array.isArray(value)
        ? moveProviderIdList(value)
        : moveProviderId(value),
  },
  { kind: "ai_action", field: "providerId", convert: moveProviderId },
  { kind: "builtin_action", field: "providerId", convert: moveProviderId },
  // v162-to-v163: "Translate a picture" came to the Toolkit off the column above the frog. A list
  // from before doesn't name it, which would read as pinned.
  {
    kind: "setting",
    field: "value",
    releasedAt: Date.parse("2026-12-31T00:00:00.000Z"),
    convert: (value, record) =>
      record.id === "floatingButton.unpinned" &&
      Array.isArray(value) &&
      !value.includes("imageTranslation")
        ? [...value, "imageTranslation"]
        : value,
  },
  // v164-to-v165: Anthropic's Claude Opus 4.5 and Alibaba's Qwen3.5 Plus, shut down in January
  // 2027, by the migration's own frozen table. No releasedAt, as for v149.
  {
    kind: "provider",
    field: "model",
    convert: (value, record) => moveOffRemovedModel(value, record, V165_REPLACEMENTS),
  },
  // v165-to-v166: a Tensdaq provider became a Custom Chat Complete one. No releasedAt: this build
  // has no Tensdaq type to read one as, whenever it was written.
  {
    kind: "provider",
    field: "provider",
    convert: (value) => (value === "tensdaq" ? "openai-compatible" : value),
  },
  {
    kind: "provider",
    field: "model",
    convert: (value, record) => (isTensdaqModel(value, record) ? toCustomModel(value) : value),
  },
  {
    kind: "provider",
    field: "baseURL",
    convert: (value, record) =>
      record.data.provider === "tensdaq" ? toTensdaqBaseURL(value) : value,
  },
  // v167-to-v168: "panel" became "translate" on phones and tablets, whose frog had translated.
  // Elsewhere the migration left it, and a "translate" that differs from it is the user's.
  {
    kind: "setting",
    field: "value",
    deviceMigration: "v168-phone-frog-click",
    convert: (value, record) =>
      record.id === "floatingButton.clickAction" && value === "panel" && isPhoneOrTablet()
        ? "translate"
        : value,
  },
]

// The cloud merges field by field, so a model of Tensdaq's can be under the new type too: an
// updated device sent the record whole, and one not updated then changed its model.
function isTensdaqModel(value: SyncJson, record: ConvertedRecord): boolean {
  const type = record.data.provider
  if (type === "tensdaq") return true
  return (
    type === "openai-compatible" &&
    isJsonObject(value) &&
    typeof value.model === "string" &&
    TENSDAQ_MODELS.includes(value.model)
  )
}

// A provider's model read the way a migration that moves it off removed models rewrites it:
// a typed custom model that names one goes back onto the list, and a listed one is replaced.
function moveOffRemovedModel(
  value: SyncJson,
  record: ConvertedRecord,
  replacements: Readonly<Record<string, Readonly<Record<string, string>>>>,
): SyncJson {
  const type = record.data.provider
  if (typeof type !== "string" || !Object.hasOwn(replacements, type) || !isJsonObject(value)) {
    return value
  }
  const moves = replacements[type]!
  const typed = value.customModel
  if (value.isCustomModel === true && typeof typed === "string") {
    const id = typed.trim().toLowerCase()
    const removed = Object.keys(moves).find((model) => model.toLowerCase() === id)
    if (removed !== undefined) {
      return { ...value, model: moves[removed]!, isCustomModel: false, customModel: null }
    }
  }
  const listed = value.model
  return typeof listed === "string" && Object.hasOwn(moves, listed)
    ? { ...value, model: moves[listed]! }
    : value
}

function isJsonObject(value: SyncJson): value is { [key: string]: SyncJson } {
  return value !== null && typeof value === "object" && !Array.isArray(value)
}

interface ConvertibleRecord extends ConvertedRecord {
  kind: string
  /**
   * Of a fixed record: this build's defaults, which a
   * conversion sees under the cloud's values. Only the values the cloud has
   * are converted.
   */
  defaults?: Readonly<Record<string, SyncJson>>
}

/**
 * The record's data as this build reads it. The record itself is left as it is.
 *
 * `asMigrated` converts every value, whenever it was changed: what this
 * build's migrations made of the value on a device that had it. A value the
 * user chose after a migration's release is still theirs, but a device whose
 * migration replaced it did not choose otherwise, so it takes the user's
 * value back rather than pushing its own. Of the conversions with a
 * `deviceMigration`, only those named in `deviceMigrations` apply, and only
 * then.
 */
export function readRecordData(
  record: ConvertibleRecord,
  conversions: readonly ReadConversion[] = READ_CONVERSIONS,
  {
    asMigrated = false,
    deviceMigrations,
  }: { asMigrated?: boolean; deviceMigrations?: ReadonlySet<string> } = {},
): Record<string, SyncJson> {
  let data: Record<string, SyncJson> = record.data
  const seen = record.defaults ? { ...record.defaults, ...record.data } : record.data
  for (const conversion of conversions) {
    if (conversion.kind !== record.kind || !Object.hasOwn(data, conversion.field)) continue
    if (
      conversion.deviceMigration !== undefined &&
      !(asMigrated && deviceMigrations?.has(conversion.deviceMigration))
    ) {
      continue
    }
    if (conversion.releasedAt !== undefined && !asMigrated) {
      const changedAt = Date.parse(record.fieldTimes[conversion.field] ?? "")
      // A value with no time of its own counts as from before.
      if (Number.isFinite(changedAt) && changedAt >= conversion.releasedAt) continue
    }
    const converted = conversion.convert(data[conversion.field]!, {
      id: record.id,
      data: seen,
      fieldTimes: record.fieldTimes,
    })
    data = { ...data }
    if (converted === undefined) {
      delete data[conversion.field]
    } else {
      data[conversion.field] = converted
    }
  }
  return data
}

/** The names of the conversions' device migrations (`ReadConversion.deviceMigration`). */
export function deviceMigrationNames(conversions: readonly ReadConversion[]): string[] {
  return conversions.flatMap((conversion) => conversion.deviceMigration ?? [])
}
