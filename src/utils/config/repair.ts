import type { core } from "zod"
import type { Config } from "@/types/config/config"
import { configSchema } from "@/types/config/config"
import { DEFAULT_CONFIG } from "@/utils/constants/config"
import { DEFAULT_PROVIDER_CONFIG, DEFAULT_PROVIDER_CONFIG_LIST } from "@/utils/constants/providers"

/**
 * Reading a stored config that fails the schema.
 *
 * The config is one storage value, but it holds many settings and the user's
 * own records (providers with their API keys, AI actions). One bad part must
 * not cost the rest, so a part that fails its check is repaired on its own:
 *
 * - A setting falls back to its default; one with no default is removed.
 * - A record (a provider, an AI action) is dropped whole when a part of it
 *   cannot be fixed the same way. A provider's own parts fall back to the
 *   defaults of its kind first, so a setting this version does not know (a
 *   model a newer version added, say) does not cost its API key.
 * - An element of any other list is dropped.
 * - A key a strict object does not know is removed.
 *
 * A part repaired once and still failing at the next check is repaired one
 * level up, until the config parses. Callers that write the result back keep
 * the original first (see `backUpConfigBeforeRepairWrite`).
 */

export type ConfigPath = (string | number)[]

export type ConfigRepairKind = "default" | "removed" | "dropped"

export interface ConfigRepair {
  /** Dotted, as the config nests: `providersConfig.2.model`. */
  path: string
  /** Fell back to its default, was removed, or its whole record was dropped. */
  kind: ConfigRepairKind
  /** The record's id, for a repair inside a provider or an AI action. */
  recordId?: string
  message: string
}

export interface ConfigParseResult {
  config: Config
  /** Empty when the config was valid as stored. */
  repairs: ConfigRepair[]
}

interface RecordCollection {
  path: readonly string[]
  /** The parts that make a record what it is: one that fails drops the record. */
  identity: readonly string[]
  /**
   * The values a record's parts fall back to. A part that fails with none to
   * fall back to is removed when it can be left out; otherwise the record is
   * dropped.
   */
  getTemplate?: (record: Record<string, unknown>) => unknown
}

const RECORD_COLLECTIONS: readonly RecordCollection[] = [
  { path: ["providersConfig"], identity: ["id", "provider"], getTemplate: getProviderTemplate },
  { path: ["selectionToolbar", "customActions"], identity: ["id"] },
]

// Enough for every part of a config to fail on its own and then once more one
// level up; a config that still fails after this many rounds is beyond repair
// part by part.
const MAX_REPAIR_ROUNDS = 64

function getProviderTemplate(record: Record<string, unknown>): unknown {
  const type = record.provider
  const byId = DEFAULT_PROVIDER_CONFIG_LIST.find(
    (provider) => provider.id === record.id && provider.provider === type,
  )
  if (byId) {
    return byId
  }
  return typeof type === "string" && Object.hasOwn(DEFAULT_PROVIDER_CONFIG, type)
    ? DEFAULT_PROVIDER_CONFIG[type as keyof typeof DEFAULT_PROVIDER_CONFIG]
    : undefined
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}

function toConfigPath(path: readonly PropertyKey[]): ConfigPath {
  return path.filter((segment): segment is string | number => typeof segment !== "symbol")
}

function formatPath(path: ConfigPath): string {
  return path.join(".")
}

function pathKey(path: ConfigPath): string {
  return JSON.stringify(path)
}

function getAt(root: unknown, path: ConfigPath): unknown {
  let current = root
  for (const segment of path) {
    if (Array.isArray(current) && typeof segment === "number") {
      current = current[segment]
    } else if (isPlainObject(current) && typeof segment === "string") {
      current = current[segment]
    } else {
      return undefined
    }
  }
  return current
}

function hasPath(root: unknown, path: ConfigPath): boolean {
  let current = root
  for (const segment of path) {
    if (Array.isArray(current) && typeof segment === "number") {
      if (segment >= current.length) return false
      current = current[segment]
    } else if (isPlainObject(current) && typeof segment === "string") {
      if (!Object.hasOwn(current, segment)) return false
      current = current[segment]
    } else {
      return false
    }
  }
  return true
}

function setAt(root: Record<string, unknown>, path: ConfigPath, value: unknown): boolean {
  let current: unknown = root
  for (const [index, segment] of path.entries()) {
    const isLast = index === path.length - 1
    if (Array.isArray(current) && typeof segment === "number") {
      if (isLast) {
        current[segment] = value
        return true
      }
      current = current[segment]
    } else if (isPlainObject(current) && typeof segment === "string") {
      if (isLast) {
        current[segment] = value
        return true
      }
      if (!isPlainObject(current[segment]) && !Array.isArray(current[segment])) {
        current[segment] = {}
      }
      current = current[segment]
    } else {
      return false
    }
  }
  return false
}

function locateRecord(path: ConfigPath) {
  for (const collection of RECORD_COLLECTIONS) {
    const depth = collection.path.length
    const index = path[depth]
    if (
      path.length > depth &&
      typeof index === "number" &&
      collection.path.every((segment, i) => path[i] === segment)
    ) {
      return {
        collection,
        index,
        recordPath: [...collection.path, index] as ConfigPath,
        rest: path.slice(depth + 1),
      }
    }
  }
  return null
}

/** Where the last array index on `path` is, or -1. */
function lastArrayIndexPosition(path: ConfigPath): number {
  for (let position = path.length - 1; position >= 0; position--) {
    if (typeof path[position] === "number") return position
  }
  return -1
}

/**
 * What a setting's repairs are kept track of by: the deepest element of a list
 * on its path that is an object, which stays the same while indexes move as
 * the rounds drop elements before it, with the path from there; or, with none,
 * the config, with the whole path.
 */
function settingOwner(
  draft: Record<string, unknown>,
  path: ConfigPath,
): { owner: object; rest: ConfigPath } {
  let owner: object = draft
  let start = 0
  let current: unknown = draft
  for (const [position, segment] of path.entries()) {
    current = getAt(current, [segment])
    if (typeof current !== "object" || current === null) break
    if (typeof segment === "number") {
      owner = current
      start = position + 1
    }
  }
  return { owner, rest: path.slice(start) }
}

/** What the rounds of one `parseConfig` share. */
interface RepairState {
  draft: Record<string, unknown>
  repairs: ConfigRepair[]
  /** Settings already repaired once, by owner (`settingOwner`): the paths from there. */
  attemptedSettings: WeakMap<object, Set<string>>
  /** Per record (by object, which stays the same while indexes move): parts already repaired once. */
  attemptedRecordParts: WeakMap<object, Set<string>>
  /** Per record: the repairs made inside it, which go with it if it is dropped. */
  recordRepairs: WeakMap<object, ConfigRepair[]>
}

class RepairRound {
  /** Array elements to drop once every issue of the round has been read. */
  private readonly removals = new Map<string, { arrayPath: ConfigPath; indexes: Set<number> }>()
  /**
   * What this round repaired, by path (indexes move only in `finish`): a part
   * set to its default or removed, a record or a list element dropped. Another
   * issue of the round at or under one was about the value before, which is
   * gone: the next round's check finds what still fails.
   */
  private readonly repaired = new Set<string>()
  changed = false

  constructor(private readonly state: RepairState) {}

  private get draft() {
    return this.state.draft
  }

  private get repairs() {
    return this.state.repairs
  }

  repair(issue: core.$ZodIssue) {
    const path = toConfigPath(issue.path)
    if (path.length === 0 || this.isRepaired(path)) {
      return
    }

    if (issue.code === "unrecognized_keys") {
      this.removeUnknownKeys(path, issue.keys, issue.message)
      return
    }

    const record = locateRecord(path)
    if (record) {
      this.repairInRecord(path, record, issue.message)
      return
    }

    this.repairSetting(path, issue.message)
  }

  /** Whether `path`, or a part it is in, was repaired this round. */
  private isRepaired(path: ConfigPath): boolean {
    for (let length = 1; length <= path.length; length++) {
      if (this.repaired.has(pathKey(path.slice(0, length)))) return true
    }
    return false
  }

  finish() {
    // A list inside an element of another goes first: its path holds the
    // element's index from before the outer list drops any.
    const removals = [...this.removals.values()].sort(
      (a, b) => b.arrayPath.length - a.arrayPath.length,
    )
    for (const { arrayPath, indexes } of removals) {
      const array = getAt(this.draft, arrayPath)
      if (!Array.isArray(array)) continue
      for (const index of [...indexes].sort((a, b) => b - a)) {
        array.splice(index, 1)
      }
      this.changed = true
    }
  }

  private removeUnknownKeys(path: ConfigPath, keys: readonly string[], message: string) {
    const target = getAt(this.draft, path)
    if (!isPlainObject(target)) return
    const location = locateRecord(path)
    const record = location ? getAt(this.draft, location.recordPath) : undefined
    for (const key of keys) {
      if (!Object.hasOwn(target, key)) continue
      delete target[key]
      this.changed = true
      this.repaired.add(pathKey([...path, key]))
      const repair: ConfigRepair = {
        path: formatPath([...path, key]),
        kind: "removed",
        message,
        ...recordIdOf(record),
      }
      this.repairs.push(repair)
      if (isPlainObject(record)) this.noteRecordRepair(record, repair)
    }
  }

  private repairInRecord(
    path: ConfigPath,
    location: NonNullable<ReturnType<typeof locateRecord>>,
    message: string,
  ) {
    const { collection, recordPath, rest } = location
    const record = getAt(this.draft, recordPath)
    // A record is known by its identity parts, so one with a bad one, or that
    // is not a record at all, cannot be fixed part by part.
    const [first] = rest
    if (
      !isPlainObject(record) ||
      first === undefined ||
      (typeof first === "string" && collection.identity.includes(first))
    ) {
      this.dropRecord(location, record, message)
      return
    }

    // Nor can a part that was already repaired once.
    const attempted = this.state.attemptedRecordParts.get(record) ?? new Set<string>()
    this.state.attemptedRecordParts.set(record, attempted)
    const partKey = pathKey(rest)
    if (attempted.has(partKey)) {
      this.dropRecord(location, record, message)
      return
    }
    attempted.add(partKey)

    const recordId = recordIdOf(record).recordId
    // The template's lists are its own, not this record's: below an index, a
    // part can only be removed.
    const template = collection.getTemplate?.(record)
    const reachesIntoList = rest.some((segment) => typeof segment === "number")
    if (template !== undefined && !reachesIntoList && hasPath(template, rest)) {
      setAt(record, rest, structuredClone(getAt(template, rest)))
      this.changed = true
      this.repaired.add(pathKey(path))
      this.addRecordRepair(record, { path: formatPath(path), kind: "default", message, recordId })
      return
    }

    if (this.removeAt(path)) {
      this.addRecordRepair(record, { path: formatPath(path), kind: "removed", message, recordId })
      return
    }
    this.dropRecord(location, record, message)
  }

  private addRecordRepair(record: object, repair: ConfigRepair) {
    this.repairs.push(repair)
    this.noteRecordRepair(record, repair)
  }

  private noteRecordRepair(record: object, repair: ConfigRepair) {
    const made = this.state.recordRepairs.get(record) ?? []
    made.push(repair)
    this.state.recordRepairs.set(record, made)
  }

  private dropRecord(
    { collection, index, recordPath }: NonNullable<ReturnType<typeof locateRecord>>,
    record: unknown,
    message: string,
  ) {
    this.removeElement([...collection.path], index)
    // The repairs made inside it go with it: the record is what was repaired.
    if (isPlainObject(record)) {
      for (const repair of this.state.recordRepairs.get(record) ?? []) {
        const position = this.repairs.indexOf(repair)
        if (position !== -1) this.repairs.splice(position, 1)
      }
      this.state.recordRepairs.delete(record)
    }
    this.repairs.push({
      path: formatPath(recordPath),
      kind: "dropped",
      message,
      ...recordIdOf(record),
    })
  }

  private repairSetting(path: ConfigPath, message: string) {
    // A part repaired once that still fails is repaired one level up, and so
    // is one that cannot be repaired where it is.
    let target = path
    while (target.length > 0) {
      if (this.firstSettingAttempt(target) && this.repairSettingAt(target, message)) return
      if (target.length === 1) return
      target = target.slice(0, -1)
    }
  }

  /** Whether `target` has not been repaired before, which from now on it has. */
  private firstSettingAttempt(target: ConfigPath): boolean {
    const { owner, rest } = settingOwner(this.draft, target)
    const attempted = this.state.attemptedSettings.get(owner) ?? new Set<string>()
    this.state.attemptedSettings.set(owner, attempted)
    const key = pathKey(rest)
    if (attempted.has(key)) return false
    attempted.add(key)
    return true
  }

  private repairSettingAt(target: ConfigPath, message: string): boolean {
    const listPosition = lastArrayIndexPosition(target)
    if (listPosition === -1 && hasPath(DEFAULT_CONFIG, target)) {
      setAt(this.draft, target, structuredClone(getAt(DEFAULT_CONFIG, target)))
      this.changed = true
      this.repaired.add(pathKey(target))
      this.repairs.push({ path: formatPath(target), kind: "default", message })
      return true
    }

    // In a list, the defaults' elements are no guide to this one's: a part of
    // an element is removed, and the element itself once that is not enough.
    if (this.removeAt(target)) {
      this.repairs.push({
        path: formatPath(target),
        kind: listPosition === target.length - 1 ? "dropped" : "removed",
        message,
      })
      return true
    }
    return false
  }

  private removeAt(path: ConfigPath): boolean {
    const parentPath = path.slice(0, -1)
    const last = path.at(-1)
    const parent = getAt(this.draft, parentPath)
    if (Array.isArray(parent) && typeof last === "number" && last < parent.length) {
      this.removeElement(parentPath, last)
      return true
    }
    if (isPlainObject(parent) && typeof last === "string" && Object.hasOwn(parent, last)) {
      delete parent[last]
      this.changed = true
      this.repaired.add(pathKey(path))
      return true
    }
    return false
  }

  private removeElement(arrayPath: ConfigPath, index: number) {
    this.repaired.add(pathKey([...arrayPath, index]))
    const key = pathKey(arrayPath)
    const entry = this.removals.get(key) ?? { arrayPath, indexes: new Set<number>() }
    entry.indexes.add(index)
    this.removals.set(key, entry)
  }
}

function recordIdOf(record: unknown): { recordId?: string } {
  return isPlainObject(record) && typeof record.id === "string" ? { recordId: record.id } : {}
}

/**
 * What a value lacks of a config, by the repairs `parseConfig` made of it:
 * all of it (`""`) when it is not an object, or each top-level part the
 * schema needs that it does not have. A value that lacks any is not a config
 * but a piece of one (an empty file, a snippet): read as one, the parts it
 * lacks are the defaults, and replace what the user has in them. A part it
 * has that fails is a broken part, and is repaired.
 */
export function partsMissing(raw: unknown, repairs: readonly ConfigRepair[]): string[] {
  return repairs
    .filter(
      (repair) =>
        repair.kind === "default" &&
        (repair.path === "" ||
          (!repair.path.includes(".") && isPlainObject(raw) && !Object.hasOwn(raw, repair.path))),
    )
    .map((repair) => repair.path)
}

/**
 * The stored config as every reader gets it: parsed, with each part that fails
 * its check repaired (see above). Never throws, and never trades a config for
 * the defaults because of a part: only a value that is not a config at all
 * (not an object) reads as the defaults.
 */
export function parseConfig(raw: unknown): ConfigParseResult {
  const strict = configSchema.safeParse(raw)
  if (strict.success) {
    return { config: strict.data, repairs: [] }
  }

  const repairs: ConfigRepair[] = []
  if (!isPlainObject(raw)) {
    repairs.push({ path: "", kind: "default", message: "The config is not an object" })
    return { config: configSchema.parse(structuredClone(DEFAULT_CONFIG)), repairs }
  }

  const draft = structuredClone(raw)
  const state: RepairState = {
    draft,
    repairs,
    attemptedSettings: new WeakMap(),
    attemptedRecordParts: new WeakMap(),
    recordRepairs: new WeakMap(),
  }
  let issues = strict.error.issues

  for (let round = 0; round < MAX_REPAIR_ROUNDS; round++) {
    const repairRound = new RepairRound(state)
    for (const issue of issues) {
      repairRound.repair(issue)
    }
    repairRound.finish()

    const result = configSchema.safeParse(draft)
    if (result.success) {
      return { config: result.data, repairs }
    }
    if (!repairRound.changed) {
      break
    }
    issues = result.error.issues
  }

  // Not reached by any config seen so far: the rounds above end in a parse.
  // Should one fail, the sections still failing fall back to their defaults,
  // which keeps every other section, the user's records included.
  const remaining = configSchema.safeParse(draft)
  if (!remaining.success) {
    const sections = new Set(
      remaining.error.issues
        .map((issue) => issue.path[0])
        .filter((section): section is string => typeof section === "string"),
    )
    for (const section of sections) {
      draft[section] = structuredClone(DEFAULT_CONFIG[section as keyof Config])
      repairs.push({ path: section, kind: "default", message: "Could not repair in parts" })
    }
  }
  const last = configSchema.safeParse(draft)
  if (last.success) {
    return { config: last.data, repairs }
  }
  repairs.push({ path: "", kind: "default", message: last.error.message })
  return { config: configSchema.parse(structuredClone(DEFAULT_CONFIG)), repairs }
}

/** One line per repair, for the log. */
export function describeConfigRepairs(repairs: readonly ConfigRepair[]): string[] {
  return repairs.map((repair) => {
    const record = repair.recordId ? ` (record "${repair.recordId}")` : ""
    return `${repair.kind} ${repair.path || "<config>"}${record}: ${repair.message}`
  })
}
