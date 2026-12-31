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

export function isSameDefinition(
  a: ActionDefinition | undefined,
  b: ActionDefinition | undefined,
): boolean {
  if (!a || !b) return a === b
  // As JSON has them. In Firefox a version reaches the panel in a page as objects of another
  // window than the settings', and `dequal` finds objects of two windows different.
  const plain = (action: ActionDefinition): unknown =>
    JSON.parse(JSON.stringify(DEFINITION_KEYS.map((key) => action[key])))
  return dequal(plain(a), plain(b))
}

/**
 * How a version stands now. It is worked out from the settings each time and
 * stored nowhere, so it is right in every window, and after a change made on
 * the options page or by sync.
 * - `saved`: the action is this version;
 * - `open`: it can be saved;
 * - `outdated`: the action was changed outside this chat since, and saving
 *   would undo that.
 */
export type ActionVersionState = "saved" | "open" | "outdated"

export function actionVersionState(
  selectionToolbar: Config["selectionToolbar"],
  version: ChatActionVersion,
  versionsInChat: readonly ChatActionVersion[],
): ActionVersionState {
  const { action, from, replaces } = version
  const current = findSelectionToolbarAction(selectionToolbar, action.id)
  if (isSameDefinition(current, action)) return "saved"
  // A new action, and a copy of Read Frog's own, are not in the settings until
  // they are saved, and are gone from them again once they are undone or deleted.
  if (!current) return !from || replaces ? "open" : "outdated"
  const known = [
    from,
    ...versionsInChat.filter((other) => other.action.id === action.id).map((other) => other.action),
  ]
  return known.some((other) => isSameDefinition(current, other)) ? "open" : "outdated"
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

/** The ids of the parts of `action` that `other` has too, in the order `action` has them. */
function sharedParts(action: ActionDefinition, other: ActionDefinition): string[] {
  const ids = new Set(other.outputSchema.map((field) => field.id))
  return action.outputSchema.map((field) => field.id).filter((id) => ids.has(id))
}

/**
 * What a version changes, read from the two actions themselves, never from what
 * the model says of it: a page can talk a model into a change, and the user is
 * to see it. A new action's words are all new.
 */
export function actionVersionChanges({ action, from }: ChatActionVersion): ActionVersionChange[] {
  const instructionsOf = ({ systemPrompt, prompt }: ActionDefinition) =>
    [systemPrompt, prompt].filter((text) => text.trim()).join("\n\n")
  if (!from) {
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
  compare("name", from.name, action.name)
  if (from.icon !== action.icon) changes.push({ kind: "changed", what: "icon" })
  compare("instructions", instructionsOf(from), instructionsOf(action))
  for (const field of action.outputSchema) {
    const old = from.outputSchema.find((candidate) => candidate.id === field.id)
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
  for (const old of from.outputSchema) {
    if (!action.outputSchema.some((field) => field.id === old.id)) {
      changes.push({ kind: "removed", what: "part", part: old.name, before: old.description })
    }
  }
  if (!dequal(sharedParts(from, action), sharedParts(action, from))) {
    const names = (parts: ActionDefinition["outputSchema"]) =>
      parts.map((field) => field.name).join(", ")
    changes.push({
      kind: "changed",
      what: "order",
      before: names(from.outputSchema),
      after: names(action.outputSchema),
    })
  }
  if (!isSameLook(from, action)) changes.push({ kind: "changed", what: "look" })
  return changes
}
