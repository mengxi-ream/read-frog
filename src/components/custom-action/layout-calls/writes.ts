import type { LayoutCall, LayoutCallResult } from "@read-frog/layout-engine/contract"
import type { SaveDestination } from "@/types/config/connected-apps"
import type { SelectionToolbarCustomAction } from "@/types/config/selection-toolbar"
import type {
  CUSTOM_ACTION_FUNCTIONS,
  CustomActionFunctionName,
} from "@/utils/layout-host/functions"
import { i18n } from "@/utils/i18n"
import { fieldArgs, textArg } from "@/utils/layout-calls/args"

// What each mutation of CUSTOM_ACTION_FUNCTIONS saves, read from its call: the
// arguments as args.ts takes them, and nothing of what it leaves out. The
// functions, the options page's preview and a group's count all read a call
// here. So a call that holds nothing to save is refused by a card and by the
// preview alike, for the same reason, and "save all" counts what it saves:
// not that call, and two calls that save the same note once.

type Fields = ReturnType<typeof fieldArgs>
type Failure = Extract<LayoutCallResult, { ok: false }>
type FindAction = (id: string) => SelectionToolbarCustomAction | null

/** Nothing of the call can be saved, and pressing again cannot help: its trigger says why. */
const refused = (error: string): Failure => ({ ok: false, error, refused: true })

/**
 * No value the call gives can be saved. An app's own words for what it did not
 * take are not said here: nothing was sent to it.
 */
const nothingToSave = () => refused(i18n.t("layoutCalls.invalidContent"))

const SAVE_DESTINATIONS: readonly string[] = ["notebase", "anki", "maimemo"]

const hasNone = (fields: Fields) => Object.keys(fields).length === 0

/**
 * What tells one note from another: where it goes and what it holds, however
 * the layout ordered its fields. What a call holds besides, a list that no
 * note keeps, tells no two notes apart.
 */
function noteKeyOf(place: readonly string[], fields: Fields): string {
  const ordered = Object.entries(fields).sort(([a], [b]) => (a < b ? -1 : 1))
  return JSON.stringify([place, ordered])
}

interface Write {
  ok: true
  /**
   * The same for the calls that save one note, which is then saved once.
   * Without one, every call is a note of its own.
   */
  key?: string
}

export interface NotebaseWrite extends Write {
  notebaseId: string
  cells: Fields
  key: string
}

export function notebaseWriteOf(call: LayoutCall): NotebaseWrite | Failure {
  const notebaseId = textArg(call.args.notebase)
  if (notebaseId === undefined) return refused(i18n.t("layoutCalls.notebaseMissing.title"))
  const cells = fieldArgs(call.args, ["notebase"])
  if (hasNone(cells)) return nothingToSave()
  return { ok: true, notebaseId, cells, key: noteKeyOf([call.name, notebaseId], cells) }
}

export interface AnkiWrite extends Write {
  deck: string
  type: string
  fields: Fields
}

/** No key: Anki is sent every note, and tells itself which ones a deck has (by their first field). */
export function ankiWriteOf(call: LayoutCall): AnkiWrite | Failure {
  const [deck, type] = [textArg(call.args.deck), textArg(call.args.type)]
  const fields = fieldArgs(call.args, ["deck", "type"])
  if (deck === undefined || type === undefined || hasNone(fields)) return nothingToSave()
  return { ok: true, deck, type, fields }
}

export interface MaimemoWrite extends Write {
  notepad: string
  word: string
  key: string
}

export function maimemoWriteOf(call: LayoutCall): MaimemoWrite | Failure {
  const [notepad, word] = [textArg(call.args.notepad), textArg(call.args.word)]
  if (notepad === undefined || word === undefined) return nothingToSave()
  return { ok: true, notepad, word, key: JSON.stringify([call.name, notepad, word]) }
}

export interface ActionWrite extends Write {
  action: SelectionToolbarCustomAction
  /** Where the layout says to save; the action's own place when it names none of the three. */
  to?: SaveDestination
  /** The action's fields the call gives a value a note may hold, by id. */
  fields: Fields
  key: string
}

/** `findAction`: the action a layout follows, by its id, when it can be followed. */
export function actionWriteOf(call: LayoutCall, findAction: FindAction): ActionWrite | Failure {
  const action = findAction(textArg(call.args.action) ?? "")
  if (!action) return { ok: false, error: i18n.t("layoutCalls.actionMissing") }
  // A layout names fields by id, which a rename or another interface language leaves alone.
  const given = action.outputSchema.filter(
    (field) => field.id !== "action" && field.id !== "to" && Object.hasOwn(call.args, field.id),
  )
  if (given.length === 0) return { ok: false, error: i18n.t("layoutCalls.noFields") }
  const kept = fieldArgs(call.args, ["action", "to"])
  const fields = Object.fromEntries(
    given.flatMap((field) => (Object.hasOwn(kept, field.id) ? [[field.id, kept[field.id]!]] : [])),
  )
  if (hasNone(fields)) return nothingToSave()
  const named = textArg(call.args.to)
  const to =
    named !== undefined && SAVE_DESTINATIONS.includes(named)
      ? (named as SaveDestination)
      : undefined
  return {
    ok: true,
    action,
    ...(to !== undefined && { to }),
    fields,
    key: noteKeyOf([call.name, action.id, to ?? ""], fields),
  }
}

type MutationName = {
  [
    Name in CustomActionFunctionName
  ]: (typeof CUSTOM_ACTION_FUNCTIONS)[Name]["kind"] extends "mutation" ? Name : never
}[CustomActionFunctionName]

/** One per declared mutation: leaving one out does not compile. */
const WRITES: Record<MutationName, (call: LayoutCall, findAction: FindAction) => Write | Failure> =
  {
    "notebase.add": notebaseWriteOf,
    "anki.add": ankiWriteOf,
    "maimemo.add": maimemoWriteOf,
    "action.save": actionWriteOf,
  }

const writeOf = (call: LayoutCall, findAction: FindAction) =>
  Object.hasOwn(WRITES, call.name) ? WRITES[call.name as MutationName](call, findAction) : null

/**
 * Why a write has nothing to save, when that is so whoever is signed in and
 * whatever the place holds: what a preview refuses as a card does. Null for a
 * call that may save.
 */
export function refusalOf(call: LayoutCall, findAction: FindAction): LayoutCallResult | null {
  const write = writeOf(call, findAction)
  return write && !write.ok && write.refused ? write : null
}

/**
 * How many notes a press of `calls` saves, for a group's "save all": none for
 * a call that holds nothing to save, and one for the calls that save the same
 * note. A call whose save may fail for another reason counts: its press says.
 */
export function countNotes(calls: readonly LayoutCall[], findAction: FindAction): number {
  const keys = new Set<string>()
  let unkeyed = 0
  for (const call of calls) {
    const write = writeOf(call, findAction)
    if (write?.ok && write.key !== undefined) keys.add(write.key)
    else if (!(write && !write.ok && write.refused)) unkeyed += 1
  }
  return keys.size + unkeyed
}
