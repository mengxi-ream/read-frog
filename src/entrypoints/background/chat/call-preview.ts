import type { ChatCallPreview } from "@/utils/chat/types"
import { isMediaCellValue, mediaCellDescription } from "@read-frog/definitions"
import { dequal } from "dequal"
import { toToolArguments } from "@/utils/chat/tool-input"
import { createLogger } from "@/utils/logging/logger"
import { backgroundOrpcClient } from "@/utils/orpc/background-client"
import { sliceTextFrom, truncateText } from "@/utils/truncate-text"

const log = createLogger("background/chat/call-preview")

/** The most notes a preview lists: a call that acts on more says how many more. */
const LISTED_NOTES = 5
const VALUE_MAX_CHARS = 160
/** How much of a value a change shows before the place it first changes, when that is far in. */
const LEAD_CHARS = 40
const ELLIPSIS = "…"

interface Field {
  id: string
  name: string
  isPrimary: boolean
  position: number
}

interface Notebook {
  name: string
  fields: Field[]
}

type Cells = Record<string, unknown>

/** A cell as the notebook shows it in a line: its text, a cloze's answer in place of its markup. */
export function cellText(value: unknown): string {
  if (value === null || value === undefined) return ""
  if (typeof value === "string") {
    return value.replace(/\{\{c\d+::(.*?)(?:::.*?)?\}\}/gs, "$1").trim()
  }
  if (typeof value === "number" || typeof value === "boolean") return String(value)
  if (Array.isArray(value)) return value.map(cellText).filter(Boolean).join(", ")
  if (isMediaCellValue(value)) return mediaCellDescription(value)
  return JSON.stringify(value)
}

const oneLine = (text: string) => text.replace(/\s+/g, " ").trim()

/** What a row shows of the text, from `from` on: an ellipsis stands for what it leaves out. */
function clip(text: string, from = 0): string {
  const rest = sliceTextFrom(text, from)
  const shown = truncateText(rest, VALUE_MAX_CHARS)
  return `${from > 0 ? ELLIPSIS : ""}${shown}${shown.length < rest.length ? ELLIPSIS : ""}`
}

/** The note as a line: its primary field, and the first other field that has something. */
function noteLine(cells: Cells, fields: readonly Field[]): { term: string; detail?: string } {
  const ordered = [...fields].sort((a, b) => a.position - b.position)
  const primary = ordered.find((field) => field.isPrimary) ?? ordered[0]
  const term = primary ? oneLine(cellText(cells[primary.id])) : ""
  const detail = ordered
    .filter((field) => field !== primary)
    .map((field) => oneLine(cellText(cells[field.id])))
    .find(Boolean)
  return { term: clip(term || "—"), ...(detail && { detail: clip(detail) }) }
}

const isEmptyCell = (value: unknown) =>
  value === null ||
  value === undefined ||
  value === "" ||
  (Array.isArray(value) && value.length === 0)

/** Whether the call changes the cell: by what it holds, not by how a line shows it. */
function changesCell(before: unknown, after: unknown): boolean {
  return !(isEmptyCell(before) && isEmptyCell(after)) && !dequal(before, after)
}

/**
 * Ways to show a cell, each telling more of it than the one before: as the
 * notebook shows it, as it is written (a cloze with its number and hint, a
 * picture with its file and the parts of it that are clozes), and as JSON,
 * which shows where its lines break.
 */
function cellViews(value: unknown): string[] {
  const written =
    typeof value === "string" ? value : isEmptyCell(value) ? "" : (JSON.stringify(value) ?? "")
  return [oneLine(cellText(value)), oneLine(written), JSON.stringify(value) ?? ""]
}

/**
 * A cell's value before and after a change, in the first way of showing it
 * that tells them apart, and from a little before where they first differ
 * when that is past what a row shows. Its row is there even where the card
 * draws both the same, as two spaces for one: the field changes.
 *
 * Where the notebook's way leaves out part of either value, a cloze's markup
 * or a picture's file, the change is shown as written, so that a change to
 * that part shows when the text changes too: it changes which cards the note
 * has.
 */
function shownChange(before: unknown, after: unknown): { before: string; after: string } {
  const was = cellViews(before)
  const now = cellViews(after)
  const leavesOut = (views: string[]) => views[0] !== views[1]
  const first = leavesOut(was) || leavesOut(now) ? 1 : 0
  const view = Math.max(
    first,
    was.findIndex((text, index) => index >= first && text !== now[index]),
  )
  const [a, b] = [was[view]!, now[view]!]
  let same = 0
  while (same < a.length && same < b.length && a[same] === b[same]) same++
  const from = same + LEAD_CHARS > VALUE_MAX_CHARS ? same - LEAD_CHARS : 0
  return { before: clip(a, from), after: clip(b, from) }
}

function stringsIn(value: unknown): string[] {
  return Array.isArray(value)
    ? value.filter((item): item is string => typeof item === "string")
    : []
}

/** Reads what a preview shows, each notebook once. */
function createReader(signal: AbortSignal | undefined) {
  const notebooks = new Map<string, Promise<Notebook>>()
  const notebook = async (id: string): Promise<Notebook> => {
    let read = notebooks.get(id)
    if (!read) {
      read = backgroundOrpcClient.notebase
        .getSchema({ id }, { signal })
        .then(({ name, notebaseColumns }) => ({ name, fields: notebaseColumns }))
      notebooks.set(id, read)
    }
    return await read
  }
  const note = async (id: string) => await backgroundOrpcClient.notebaseRow.get({ id }, { signal })
  const card = async (id: string) => await backgroundOrpcClient.card.get({ id }, { signal })
  return { notebook, note, card }
}

type Reader = ReturnType<typeof createReader>

/** The notebook's name, where every note listed is in that one. */
async function notebookName(reader: Reader, ids: readonly string[]) {
  const unique = [...new Set(ids)]
  return unique.length === 1 ? { notebase: (await reader.notebook(unique[0]!)).name } : {}
}

async function notesPreview(reader: Reader, ids: readonly string[]): Promise<ChatCallPreview> {
  const rows = await Promise.all(ids.slice(0, LISTED_NOTES).map(reader.note))
  const notes = await Promise.all(
    rows.map(async (row) => noteLine(row.cells, (await reader.notebook(row.notebaseId)).fields)),
  )
  return {
    ...(await notebookName(
      reader,
      rows.map((row) => row.notebaseId),
    )),
    notes,
    ...(ids.length > rows.length && { more: ids.length - rows.length }),
  }
}

async function newNotesPreview(
  reader: Reader,
  notebaseId: string,
  rows: readonly Cells[],
): Promise<ChatCallPreview> {
  const { name, fields } = await reader.notebook(notebaseId)
  const listed = rows.slice(0, LISTED_NOTES)
  return {
    notebase: name,
    notes: listed.map((cells) => noteLine(cells, fields)),
    ...(rows.length > listed.length && { more: rows.length - listed.length }),
  }
}

async function changesPreview(
  reader: Reader,
  notebaseId: string,
  rows: readonly { id: string; cells: Cells }[],
): Promise<ChatCallPreview> {
  const { name, fields } = await reader.notebook(notebaseId)
  const listed = rows.slice(0, LISTED_NOTES)
  const current = await Promise.all(listed.map(async (row) => await reader.note(row.id)))
  const changes = listed.flatMap((row, index) => {
    const before = current[index]!.cells
    const { term } = noteLine(before, fields)
    return Object.entries(row.cells).flatMap(([fieldId, value]) => {
      if (!changesCell(before[fieldId], value)) return []
      const field = fields.find((candidate) => candidate.id === fieldId)
      return [{ term, field: field?.name ?? fieldId, ...shownChange(before[fieldId], value) }]
    })
  })
  return {
    notebase: name,
    // A call that would leave every field as it is still names its notes.
    ...(changes.length > 0
      ? { changes }
      : { notes: current.map((note) => noteLine(note.cells, fields)) }),
    ...(rows.length > listed.length && { more: rows.length - listed.length }),
  }
}

/** The call's arguments, one a row: for a tool nothing here knows how to read. */
export function argumentsPreview(input: unknown): ChatCallPreview {
  return {
    args: Object.entries(toToolArguments(input)).map(([name, value]) => ({
      name,
      value: clip(oneLine(typeof value === "string" ? value : (JSON.stringify(value) ?? ""))),
    })),
  }
}

function cellsIn(value: unknown): Cells {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Cells)
    : {}
}

async function previewKnownCall(
  reader: Reader,
  name: string,
  args: Record<string, unknown>,
): Promise<ChatCallPreview | null> {
  switch (name) {
    case "delete_notes":
      return await notesPreview(reader, stringsIn(args.ids))
    case "create_notes":
      if (typeof args.notebaseId !== "string" || !Array.isArray(args.rows)) return null
      return await newNotesPreview(
        reader,
        args.notebaseId,
        args.rows.map((row) => cellsIn(cellsIn(row).cells)),
      )
    case "update_notes":
      if (typeof args.notebaseId !== "string" || !Array.isArray(args.rows)) return null
      return await changesPreview(
        reader,
        args.notebaseId,
        args.rows.flatMap((row) => {
          const { id, data } = cellsIn(row)
          return typeof id === "string" ? [{ id, cells: cellsIn(cellsIn(data).cells) }] : []
        }),
      )
    default: {
      // A call on one card (suspend, bury, review, undo a review) acts on its
      // note, and says how in its other arguments, such as a review's rating.
      const { cardId, ...others } = args
      if (typeof cardId !== "string") return null
      const card = await reader.card(cardId)
      const preview = await notesPreview(reader, [card.notebaseRowId])
      return Object.keys(others).length > 0 ? { ...preview, ...argumentsPreview(others) } : preview
    }
  }
}

/**
 * What the user is shown of a call that waits for them: the notes it acts on
 * as their notebook shows them, read with the user's session, or, for a tool
 * nothing here knows how to read, its arguments. Also its arguments when the
 * notes cannot be read: the card is never left without what the call says.
 */
export async function previewCall(
  name: string,
  input: unknown,
  signal: AbortSignal | undefined,
): Promise<ChatCallPreview> {
  try {
    const preview = await previewKnownCall(createReader(signal), name, toToolArguments(input))
    if (preview) return preview
  } catch (error) {
    if (!signal?.aborted) log.warn("Could not read what a call acts on", { tool: name, error })
  }
  return argumentsPreview(input)
}
