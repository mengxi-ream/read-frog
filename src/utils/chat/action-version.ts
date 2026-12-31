import type { LanguageTag } from "@read-frog/definitions"
import type { Config } from "@/types/config/config"
import type { SelectionToolbarCustomAction } from "@/types/config/selection-toolbar"
import type { BuiltInActionId } from "@/utils/constants/custom-action"
import { dequal } from "dequal"
import { findSelectionToolbarAction } from "@/utils/custom-actions"
import { isSameLook } from "./action-look"

/**
 * What Chat can set of an AI action. The rest is the user's own: which AI runs
 * it, its key, whether it is on, and where it saves.
 */
const DEFINITION_KEYS = [
  "name",
  "icon",
  "systemPrompt",
  "prompt",
  "outputSchema",
  "layout",
] as const satisfies readonly (keyof SelectionToolbarCustomAction)[]

export type ActionDefinition = Pick<
  SelectionToolbarCustomAction,
  "id" | (typeof DEFINITION_KEYS)[number]
>

/**
 * A version of an AI action that Chat wrote and ran once (`draft_action`). It
 * is kept with the call that made it, and changes nothing until the user saves
 * it from its card.
 */
export interface ChatActionVersion {
  id: string
  /** The action as saving it writes it. */
  action: ActionDefinition
  /** The action it is a version of, as the settings had it. None for a new action. */
  from?: SelectionToolbarCustomAction
  /**
   * Read Frog's own action that this is the user's copy of. Its first version
   * is `from` that one, and takes its place when it is saved.
   */
  replaces?: BuiltInActionId
  /** The AI it ran on, which a new action is saved with. */
  providerId: string
  /** What the version answered, and for which text. */
  example: {
    selection: string
    targetCode: LanguageTag
    answer: Record<string, unknown>
  }
}

export function toActionDefinition(action: SelectionToolbarCustomAction): ActionDefinition {
  const { id, name, icon, systemPrompt, prompt, outputSchema, layout } = action
  return {
    id,
    name,
    icon,
    systemPrompt,
    prompt,
    outputSchema,
    ...(layout !== undefined && { layout }),
  }
}

/**
 * The definition as JSON has it, by the action. In Firefox a version reaches the
 * panel in a page as objects of another window than the settings', and `dequal`
 * finds objects of two windows different. Kept, as every word a chat streams
 * compares each of its versions with the others.
 */
const plainDefinitions = new WeakMap<ActionDefinition, unknown>()

function plainDefinition(action: ActionDefinition): unknown {
  if (!plainDefinitions.has(action)) {
    const values = DEFINITION_KEYS.map((key) => action[key])
    plainDefinitions.set(action, JSON.parse(JSON.stringify(values)))
  }
  return plainDefinitions.get(action)
}

export function isSameDefinition(
  a: ActionDefinition | undefined,
  b: ActionDefinition | undefined,
): boolean {
  return a && b ? dequal(plainDefinition(a), plainDefinition(b)) : a === b
}

/**
 * How a version stands now. It is worked out from the settings each time and
 * stored nowhere, so it is right in every window, and after a change made on
 * the options page or by sync.
 * - `saved`: the action is this version;
 * - `unchanged`: it is, and was before: the version took back what the chat had
 *   changed and the user never saved, so there is nothing to save or to undo;
 * - `open`: it can be saved;
 * - `outdated`: the action was changed outside this chat since, and saving
 *   would undo that.
 */
export type ActionVersionState = "saved" | "unchanged" | "open" | "outdated"

/**
 * The ways the action has been that saving the version may write over: those of
 * the chat with no change from outside it in between. A version made after such
 * a change has it in its `from`, which none before it knows.
 */
function definitionsKnownTo(
  version: ChatActionVersion,
  versionsInChat: readonly ChatActionVersion[],
): ActionDefinition[] {
  let known: ActionDefinition[] = []
  let reached = false
  for (const { id, action, from } of versionsInChat) {
    if (action.id !== version.action.id) continue
    if (from && !known.some((definition) => isSameDefinition(definition, from))) {
      if (reached) break
      known = [from]
    }
    known.push(action)
    if (id === version.id) reached = true
  }
  return known
}

export function actionVersionState(
  selectionToolbar: Config["selectionToolbar"],
  version: ChatActionVersion,
  versionsInChat: readonly ChatActionVersion[],
): ActionVersionState {
  const { action, from, replaces } = version
  const current = findSelectionToolbarAction(selectionToolbar, action.id)
  if (!current) {
    // A copy that is not saved stands where Read Frog's own action is.
    const original = replaces && findSelectionToolbarAction(selectionToolbar, replaces)
    if (original && isSameDefinition(original, action)) return "unchanged"
    // A copy and a new action are not in the settings until they are saved, and
    // are gone from them again once they are undone or deleted.
    const isNew = versionsInChat.some((other) => other.action.id === action.id && !other.from)
    return replaces || isNew ? "open" : "outdated"
  }
  if (isSameDefinition(current, action)) {
    return isSameDefinition(from, action) ? "unchanged" : "saved"
  }
  return definitionsKnownTo(version, versionsInChat).some((known) =>
    isSameDefinition(current, known),
  )
    ? "open"
    : "outdated"
}

/**
 * The action a version is compared with, to say what it changes. While it can
 * be saved, that is what saving it would find: the action as the settings have
 * it now, or Read Frog's own, which a copy takes the place of; none for a new
 * action. Else it is what the version was made from, which an undo puts back.
 */
export function actionVersionBase(
  selectionToolbar: Config["selectionToolbar"],
  { action, from, replaces }: ChatActionVersion,
  state: ActionVersionState,
): SelectionToolbarCustomAction | undefined {
  if (state !== "open") return from
  return (
    findSelectionToolbarAction(selectionToolbar, action.id) ??
    (replaces && findSelectionToolbarAction(selectionToolbar, replaces))
  )
}

/** One thing a version changes, with the lines it takes out and puts in. */
export interface ActionVersionChange {
  kind: "added" | "changed" | "removed"
  what: "name" | "icon" | "instructions" | "look" | "order" | "part"
  /** The part's name. */
  part?: string
  before?: string
  after?: string
}

/** The lines only one of the two texts has. */
function changedLines(
  before: string,
  after: string,
): Pick<ActionVersionChange, "before" | "after"> {
  const [old, now] = [before.split("\n"), after.split("\n")]
  return {
    before: old.filter((line) => !now.includes(line)).join("\n"),
    after: now.filter((line) => !old.includes(line)).join("\n"),
  }
}

/** The ids of the parts of `action` that `other` has too, a line each, in the order `action` has them. */
function sharedParts(action: ActionDefinition, other: ActionDefinition): string {
  const ids = new Set(other.outputSchema.map((field) => field.id))
  return action.outputSchema
    .map((field) => field.id)
    .filter((id) => ids.has(id))
    .join("\n")
}

/**
 * What a version changes of `base`, read from the two actions themselves, never
 * from what the model says of it: a page can talk a model into a change, and
 * the user is to see it. A new action, with no base, is all new.
 */
export function actionVersionChanges(
  action: ActionDefinition,
  base: ActionDefinition | undefined,
): ActionVersionChange[] {
  const instructionsOf = ({ systemPrompt, prompt }: ActionDefinition) =>
    [systemPrompt, prompt].filter((text) => text.trim()).join("\n\n")
  if (!base) {
    return [
      { kind: "added", what: "instructions", after: instructionsOf(action) },
      ...action.outputSchema.map((field) => ({
        kind: "added" as const,
        what: "part" as const,
        part: field.name,
        after: field.description,
      })),
    ]
  }
  const changes: ActionVersionChange[] = []
  const compare = (what: "name" | "instructions", before: string, after: string) => {
    if (before !== after) changes.push({ kind: "changed", what, ...changedLines(before, after) })
  }
  compare("name", base.name, action.name)
  if (base.icon !== action.icon) changes.push({ kind: "changed", what: "icon" })
  compare("instructions", instructionsOf(base), instructionsOf(action))
  for (const field of action.outputSchema) {
    const old = base.outputSchema.find((candidate) => candidate.id === field.id)
    if (!old) {
      changes.push({ kind: "added", what: "part", part: field.name, after: field.description })
    } else if (old.name !== field.name || old.description !== field.description) {
      changes.push({
        kind: "changed",
        what: "part",
        part: field.name,
        ...changedLines(`${old.name}\n${old.description}`, `${field.name}\n${field.description}`),
      })
    }
  }
  for (const old of base.outputSchema) {
    if (!action.outputSchema.some((field) => field.id === old.id)) {
      changes.push({ kind: "removed", what: "part", part: old.name, before: old.description })
    }
  }
  if (sharedParts(base, action) !== sharedParts(action, base)) {
    const names = (parts: ActionDefinition["outputSchema"]) =>
      parts.map((field) => field.name).join(", ")
    changes.push({
      kind: "changed",
      what: "order",
      before: names(base.outputSchema),
      after: names(action.outputSchema),
    })
  }
  if (!isSameLook(base, action)) changes.push({ kind: "changed", what: "look" })
  return changes
}
