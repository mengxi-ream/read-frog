import type { ChatCallPreview } from "@/utils/chat/types"
import { isMediaCellValue, mediaCellDescription } from "@read-frog/definitions"
import { toToolArguments } from "@/utils/chat/tool-input"
import { createLogger } from "@/utils/logging/logger"
import { backgroundOrpcClient } from "@/utils/orpc/background-client"
import { truncateText } from "@/utils/truncate-text"

const log = createLogger("background/chat/call-preview")

/** The most notes a preview lists: a call that acts on more says how many more. */
const LISTED_NOTES = 5
const VALUE_MAX_CHARS = 160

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

const clip = (text: string) => truncateText(text.replace(/\s+/g, " "), VALUE_MAX_CHARS)

/** The note as a line: its primary field, and the first other field that has something. */
function noteLine(cells: Cells, fields: readonly Field[]): { term: string; detail?: string } {
  const ordered = [...fields].sort((a, b) => a.position - b.position)
  const primary = ordered.find((field) => field.isPrimary) ?? ordered[0]
  const term = primary ? cellText(cells[primary.id]) : ""
  const detail = ordered
    .filter((field) => field !== primary)
    .map((field) => cellText(cells[field.id]))
    .find(Boolean)
  return { term: clip(term || "—"), ...(detail && { detail: clip(detail) }) }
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
      const was = clip(cellText(before[fieldId]))
      const now = clip(cellText(value))
      if (was === now) return []
      const field = fields.find((candidate) => candidate.id === fieldId)
      return [{ term, field: field?.name ?? fieldId, before: was, after: now }]
    })
  })
  return {
    notebase: name,
    changes,
    ...(rows.length > listed.length && { more: rows.length - listed.length }),
  }
}

/** The call's arguments, one a row: for a tool nothing here knows how to read. */
export function argumentsPreview(input: unknown): ChatCallPreview {
  return {
    args: Object.entries(toToolArguments(input)).map(([name, value]) => ({
      name,
      value: clip(typeof value === "string" ? value : (JSON.stringify(value) ?? "")),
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
      // A call on one card (suspend, bury, review, undo a review) acts on its note.
      if (typeof args.cardId !== "string") return null
      const card = await reader.card(args.cardId)
      return await notesPreview(reader, [card.notebaseRowId])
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
