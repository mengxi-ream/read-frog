import type { NotebaseCreateInput, NotebaseGetSchemaOutput } from "@read-frog/api-contract"
import type { NoteOriginInput, NoteSaveSurface } from "@read-frog/definitions"
import type { z } from "zod"
import type { SurfaceByFeature } from "@/types/analytics"
import type { Config } from "@/types/config/config"
import type {
  SelectionToolbarCustomAction,
  SelectionToolbarCustomActionNotebaseAccount,
  SelectionToolbarCustomActionNotebaseConnection,
  SelectionToolbarCustomActionOutputField,
} from "@/types/config/selection-toolbar"
import {
  NOTE_SAVE_SURFACES,
  NOTEBASE_COLUMN_TYPE_INFO,
  noteOriginInputSchema,
} from "@read-frog/definitions"
import { z as zod } from "zod"
import { storage } from "#imports"
import { env } from "@/env"
import { ANALYTICS_SURFACE } from "@/types/analytics"
import { selectionToolbarCustomActionNotebaseConnectionSchema } from "@/types/config/selection-toolbar"
import { getRandomUUID } from "@/utils/crypto-polyfill"
import { findSelectionToolbarAction, replaceSelectionToolbarAction } from "@/utils/custom-actions"
import { guideDictionaryNotebaseTrackingSchema } from "@/utils/guide/dictionary-notebase"
import { createNotesOnce } from "./create-notes"
import { isORPCNotFoundError } from "./errors"
import { buildNotebaseRowCells } from "./mapping"

export const NOTEBASE_PENDING_SAVE_STORAGE_KEY = "notebasePendingSave"
export const NOTEBASE_PENDING_SAVE_TTL_MS = 10 * 60 * 1000

const pendingNotebaseSaveColumnSchema = zod.object({
  localFieldId: zod.string().nonempty(),
  localFieldName: zod.string().min(1),
  localFieldType: zod.enum(["string", "number"]),
  notebaseColumnId: zod.uuid(),
  notebaseColumnName: zod.string().min(1),
})

const pendingNotebaseSaveBaseSchema = zod.object({
  id: zod.uuid(),
  createdAt: zod.number(),
  expiresAt: zod.number(),
  actionId: zod.string().nonempty(),
  actionName: zod.string().min(1),
  outputSchemaFingerprint: zod.string(),
  guideDictionaryNotebaseTracking: guideDictionaryNotebaseTrackingSchema.optional(),
  /** The UI the user saved from; optional so saves pending across an update still parse. */
  saveSource: zod.enum(NOTE_SAVE_SURFACES).optional(),
  analyticsSurface: zod
    .enum([
      ANALYTICS_SURFACE.SELECTION_TOOLBAR,
      ANALYTICS_SURFACE.VIDEO_SUBTITLES,
      ANALYTICS_SURFACE.TRANSLATION_HUB,
      ANALYTICS_SURFACE.SIDE_PANEL,
      ANALYTICS_SURFACE.WEBSITE,
    ])
    .optional(),
  /**
   * Where the notes came from, read when the save started, for every note it
   * creates. One that no longer parses is dropped rather than losing the save.
   */
  origin: noteOriginInputSchema.optional().catch(undefined),
})

const pendingNotebaseSaveRowSchema = zod.object({
  id: zod.uuid(),
  cells: zod.record(zod.string(), zod.unknown()),
})

const currentPendingCreateNotebaseSaveSchema = pendingNotebaseSaveBaseSchema.extend({
  kind: zod.literal("create_notebase"),
  notebaseId: zod.uuid(),
  columns: zod.array(pendingNotebaseSaveColumnSchema).min(1),
  rows: zod.array(pendingNotebaseSaveRowSchema).min(1),
})

// Pending saves persisted before the multi-row upgrade carried a single
// `rowId` + `cells`. The TTL is only 10 minutes, but an in-flight save must
// survive the extension update, so upgrade the legacy shape on read.
const legacyPendingCreateNotebaseSaveSchema = pendingNotebaseSaveBaseSchema
  .extend({
    kind: zod.literal("create_notebase"),
    notebaseId: zod.uuid(),
    columns: zod.array(pendingNotebaseSaveColumnSchema).min(1),
    rowId: zod.uuid(),
    cells: zod.record(zod.string(), zod.unknown()),
  })
  .transform(({ rowId, cells, ...rest }) => ({
    ...rest,
    rows: [{ id: rowId, cells }],
  }))

export const pendingCreateNotebaseSaveSchema = zod.union([
  currentPendingCreateNotebaseSaveSchema,
  legacyPendingCreateNotebaseSaveSchema,
])

const currentPendingConnectedNotebaseSaveSchema = pendingNotebaseSaveBaseSchema.extend({
  kind: zod.literal("save_to_connected_notebase"),
  connectionSnapshot: selectionToolbarCustomActionNotebaseConnectionSchema,
  results: zod.array(zod.record(zod.string(), zod.unknown())).min(1),
  // The notes' ids, one per result, when whoever saves gave them some: a
  // save tried again under the same ids is not made twice. Dropped rather
  // than refused when they do not read, as the save is still good without.
  rowIds: zod.array(zod.uuid()).optional().catch(undefined),
  // The Notebase asked for instead, once the linked one turned out not to be
  // this account's: every further try asks for the same one, so that one whose
  // answer got lost is found there, not made again.
  replacement: zod
    .object({
      notebaseId: zod.uuid(),
      columns: zod.array(pendingNotebaseSaveColumnSchema).min(1),
    })
    .optional()
    .catch(undefined),
})

const legacyPendingConnectedNotebaseSaveSchema = pendingNotebaseSaveBaseSchema
  .extend({
    kind: zod.literal("save_to_connected_notebase"),
    connectionSnapshot: selectionToolbarCustomActionNotebaseConnectionSchema,
    result: zod.record(zod.string(), zod.unknown()),
  })
  .transform(({ result, ...rest }) => ({
    ...rest,
    results: [result],
    rowIds: undefined,
    replacement: undefined,
  }))

export const pendingConnectedNotebaseSaveSchema = zod.union([
  currentPendingConnectedNotebaseSaveSchema,
  legacyPendingConnectedNotebaseSaveSchema,
])

export const pendingNotebaseSaveSchema = zod.union([
  pendingCreateNotebaseSaveSchema,
  pendingConnectedNotebaseSaveSchema,
])

export type PendingNotebaseSave = z.infer<typeof pendingNotebaseSaveSchema>
export type PendingCreateNotebaseSave = z.infer<typeof pendingCreateNotebaseSaveSchema>
export type PendingConnectedNotebaseSave = z.infer<typeof pendingConnectedNotebaseSaveSchema>

interface PendingNotebaseSaveOptions {
  guideDictionaryNotebaseTracking?: PendingNotebaseSave["guideDictionaryNotebaseTracking"]
  saveSource?: NoteSaveSurface
  analyticsSurface?: SurfaceByFeature["note_save"]
  origin?: NoteOriginInput
  /** The ids of the notes, where they have some already. One per result. */
  rowIds?: readonly string[]
  /**
   * The Notebase and columns an earlier try for the same action asked for,
   * whose outcome is not known: asked for again, so that a Notebase the
   * server did make is found there (`recoverCreatedNotebase`). A note
   * without an id of its own takes the id of one of that try's `rows` that
   * says the same, so it is found there too, not put in a second time.
   */
  again?: Pick<PendingCreateNotebaseSave, "notebaseId" | "columns"> &
    Partial<Pick<PendingCreateNotebaseSave, "rows">>
}

export type PendingNotebaseSaveActionStatus =
  | "valid"
  | "missing_action"
  | "already_connected"
  | "missing_connection"
  | "connection_changed"
  | "schema_changed"

interface PendingNotebaseSaveActionValidation {
  status: PendingNotebaseSaveActionStatus
  action?: SelectionToolbarCustomAction
}

export function getOutputSchemaFingerprint(
  outputSchema: SelectionToolbarCustomActionOutputField[],
) {
  return JSON.stringify(
    outputSchema.map((field) => ({
      id: field.id,
      name: field.name,
      type: field.type,
    })),
  )
}

export function createPendingNotebaseSave(
  action: SelectionToolbarCustomAction,
  results: Array<Record<string, unknown>>,
  now = Date.now(),
  options?: PendingNotebaseSaveOptions,
): PendingCreateNotebaseSave {
  const fresh = action.outputSchema.map((field) => ({
    localFieldId: field.id,
    localFieldName: field.name,
    localFieldType: field.type,
    notebaseColumnId: getRandomUUID(),
    notebaseColumnName: field.name,
  }))
  // The earlier try's Notebase, while the action's fields are what they were for it.
  const fieldsOf = (columns: typeof fresh) =>
    JSON.stringify(columns.map(({ notebaseColumnId: _id, ...field }) => field))
  const again =
    options?.again && fieldsOf(options.again.columns) === fieldsOf(fresh) ? options.again : null
  const columns = again?.columns ?? fresh
  const earlierIds = new Map<string, string[]>()
  for (const row of again?.rows ?? []) {
    const said = JSON.stringify(row.cells)
    earlierIds.set(said, [...(earlierIds.get(said) ?? []), row.id])
  }
  const rows = results.map((result, index) => {
    const cells = Object.fromEntries(
      columns.map((column) => [column.notebaseColumnId, result[column.localFieldName] ?? null]),
    )
    const id =
      options?.rowIds?.[index] ?? earlierIds.get(JSON.stringify(cells))?.shift() ?? getRandomUUID()
    return { id, cells }
  })

  return {
    kind: "create_notebase",
    id: getRandomUUID(),
    createdAt: now,
    expiresAt: now + NOTEBASE_PENDING_SAVE_TTL_MS,
    actionId: action.id,
    actionName: action.name.trim() || action.name,
    outputSchemaFingerprint: getOutputSchemaFingerprint(action.outputSchema),
    ...(options?.guideDictionaryNotebaseTracking
      ? { guideDictionaryNotebaseTracking: options.guideDictionaryNotebaseTracking }
      : {}),
    ...(options?.saveSource ? { saveSource: options.saveSource } : {}),
    ...(options?.analyticsSurface ? { analyticsSurface: options.analyticsSurface } : {}),
    ...(options?.origin ? { origin: options.origin } : {}),
    notebaseId: again?.notebaseId ?? getRandomUUID(),
    columns,
    rows,
  }
}

export function createPendingConnectedNotebaseSave(
  action: SelectionToolbarCustomAction,
  connection: SelectionToolbarCustomActionNotebaseConnection,
  results: Array<Record<string, unknown>>,
  now = Date.now(),
  options?: PendingNotebaseSaveOptions,
): PendingConnectedNotebaseSave {
  return {
    kind: "save_to_connected_notebase",
    id: getRandomUUID(),
    createdAt: now,
    expiresAt: now + NOTEBASE_PENDING_SAVE_TTL_MS,
    actionId: action.id,
    actionName: action.name.trim() || action.name,
    outputSchemaFingerprint: getOutputSchemaFingerprint(action.outputSchema),
    ...(options?.guideDictionaryNotebaseTracking
      ? { guideDictionaryNotebaseTracking: options.guideDictionaryNotebaseTracking }
      : {}),
    ...(options?.saveSource ? { saveSource: options.saveSource } : {}),
    ...(options?.analyticsSurface ? { analyticsSurface: options.analyticsSurface } : {}),
    ...(options?.origin ? { origin: options.origin } : {}),
    connectionSnapshot: connection,
    results,
    ...(options?.rowIds ? { rowIds: [...options.rowIds] } : {}),
  }
}

/** The notes of a pending create, as they are sent. */
function notesOfPending(pending: PendingCreateNotebaseSave) {
  const originField = pending.origin ? { origin: pending.origin } : {}
  return pending.rows.map((row) => ({ ...row, ...originField }))
}

export function buildNotebaseCreateInputFromPending(
  pending: PendingCreateNotebaseSave,
): NotebaseCreateInput {
  const rows = notesOfPending(pending)
  const [firstRow] = rows

  return {
    id: pending.notebaseId,
    name: pending.actionName,
    options: {
      initialColumns: pending.columns.map((column) => ({
        id: column.notebaseColumnId,
        name: column.notebaseColumnName,
        config:
          column.localFieldType === "number"
            ? NOTEBASE_COLUMN_TYPE_INFO.number.defaultConfig
            : NOTEBASE_COLUMN_TYPE_INFO.string.defaultConfig,
      })),
      // Keep the single-row shape while only one row is saved so the request
      // stays compatible with backends that predate `initialRows`.
      ...(rows.length === 1 && firstRow ? { initialRow: firstRow } : { initialRows: rows }),
    },
  }
}

export function getNotebaseDetailUrl(notebaseId: string) {
  return new URL(`/notebase/${encodeURIComponent(notebaseId)}`, env.WXT_WEBSITE_URL).toString()
}

export function buildNotebaseConnectionFromPending(
  pending: PendingCreateNotebaseSave,
  connectedAccount: SelectionToolbarCustomActionNotebaseAccount,
): SelectionToolbarCustomActionNotebaseConnection {
  return {
    notebaseId: pending.notebaseId,
    notebaseNameSnapshot: pending.actionName,
    connectedAccount,
    mappings: pending.columns.map((column) => ({
      id: getRandomUUID(),
      localFieldId: column.localFieldId,
      notebaseColumnId: column.notebaseColumnId,
      notebaseColumnNameSnapshot: column.notebaseColumnName,
    })),
  }
}

export function isPendingNotebaseSaveExpired(pending: PendingNotebaseSave, now = Date.now()) {
  return pending.expiresAt <= now
}

export async function getPendingNotebaseSave() {
  const value = await storage.getItem<unknown>(`local:${NOTEBASE_PENDING_SAVE_STORAGE_KEY}`)
  const parsed = pendingNotebaseSaveSchema.safeParse(value)
  return parsed.success ? parsed.data : null
}

export async function setPendingNotebaseSave(pending: PendingNotebaseSave) {
  await storage.setItem(`local:${NOTEBASE_PENDING_SAVE_STORAGE_KEY}`, pending)
}

export async function clearPendingNotebaseSave() {
  await storage.removeItem(`local:${NOTEBASE_PENDING_SAVE_STORAGE_KEY}`)
}

function findPendingSaveAction(config: Config, pending: PendingNotebaseSave) {
  return findSelectionToolbarAction(config.selectionToolbar, pending.actionId) ?? null
}

function doesPendingActionSchemaMatch(
  action: SelectionToolbarCustomAction,
  pending: Pick<PendingNotebaseSave, "outputSchemaFingerprint">,
) {
  return getOutputSchemaFingerprint(action.outputSchema) === pending.outputSchemaFingerprint
}

export function validateStillCanSavePendingCreateNotebaseSave(
  config: Config,
  pending: PendingCreateNotebaseSave,
): PendingNotebaseSaveActionValidation {
  const action = findPendingSaveAction(config, pending)
  if (!action) {
    return { status: "missing_action" }
  }

  if (action.notebaseConnection) {
    return { status: "already_connected", action }
  }

  if (!doesPendingActionSchemaMatch(action, pending)) {
    return { status: "schema_changed", action }
  }

  return { status: "valid", action }
}

export function validateStillCanSavePendingConnectedNotebaseSave(
  config: Config,
  pending: PendingConnectedNotebaseSave,
): PendingNotebaseSaveActionValidation {
  const action = findPendingSaveAction(config, pending)
  if (!action) {
    return { status: "missing_action" }
  }

  if (!doesPendingActionSchemaMatch(action, pending)) {
    return { status: "schema_changed", action }
  }

  if (!action.notebaseConnection) {
    return { status: "missing_connection", action }
  }

  if (!doesConnectionMatchPendingSnapshot(action.notebaseConnection, pending.connectionSnapshot)) {
    return { status: "connection_changed", action }
  }

  return { status: "valid", action }
}

function doesConnectionMatchPendingSnapshot(
  connection: SelectionToolbarCustomActionNotebaseConnection,
  snapshot: SelectionToolbarCustomActionNotebaseConnection,
) {
  if (connection.notebaseId !== snapshot.notebaseId) {
    return false
  }

  if (connection.mappings.length !== snapshot.mappings.length) {
    return false
  }

  return connection.mappings.every((mapping, index) => {
    const snapshotMapping = snapshot.mappings[index]
    return (
      !!snapshotMapping &&
      mapping.localFieldId === snapshotMapping.localFieldId &&
      mapping.notebaseColumnId === snapshotMapping.notebaseColumnId
    )
  })
}

export function applyCreatedNotebaseConnectionToConfig(
  config: Config,
  pending: PendingCreateNotebaseSave,
  options: {
    connectedAccount: SelectionToolbarCustomActionNotebaseAccount
    replaceExistingConnection?: boolean
  },
): {
  status: PendingNotebaseSaveActionStatus
  config?: Config
} {
  const action = findPendingSaveAction(config, pending)
  if (!action) {
    return { status: "missing_action" }
  }

  if (!options.replaceExistingConnection && action.notebaseConnection) {
    return { status: "already_connected" }
  }

  if (!doesPendingActionSchemaMatch(action, pending)) {
    return { status: "schema_changed" }
  }

  return {
    status: "valid",
    config: {
      ...config,
      selectionToolbar: replaceSelectionToolbarAction(config.selectionToolbar, {
        ...action,
        notebaseConnection: buildNotebaseConnectionFromPending(pending, options.connectedAccount),
      }),
    },
  }
}

export function buildConnectedPendingRows(
  action: SelectionToolbarCustomAction,
  pending: PendingConnectedNotebaseSave,
  schema: NotebaseGetSchemaOutput,
) {
  return pending.results.map((result) =>
    buildNotebaseRowCells(
      {
        ...action,
        notebaseConnection: pending.connectionSnapshot,
      },
      schema,
      result,
    ),
  )
}

export function doesSchemaMatchPendingColumns(
  schema: NotebaseGetSchemaOutput,
  pending: PendingCreateNotebaseSave,
) {
  if (schema.notebaseColumns.length !== pending.columns.length) {
    return false
  }

  return pending.columns.every((pendingColumn, index) => {
    const column = schema.notebaseColumns[index]
    if (!column) {
      return false
    }

    if (
      column.id !== pendingColumn.notebaseColumnId ||
      column.name !== pendingColumn.notebaseColumnName ||
      column.position !== index ||
      column.isPrimary !== (index === 0)
    ) {
      return false
    }

    if (pendingColumn.localFieldType === "string") {
      return column.config.type === "string"
    }

    return (
      column.config.type === "number" &&
      column.config.decimal === 0 &&
      column.config.format === "number"
    )
  })
}

export interface CreatedNotebaseRecovery {
  /**
   * "found": it is there, with the columns asked for. "gone": the server
   * knows no such Notebase of this account, or one with other columns, so
   * asking for it again cannot help. "unknown": the server could not be asked.
   */
  notebase: "found" | "gone" | "unknown"
  /** With "found": how many of the pending notes are in it, counted from the first. */
  saved: number
  /** With "found": what kept the rest of the notes out. */
  error?: unknown
}

/**
 * After a create the server did not refuse outright: whether the Notebase is
 * there all the same, made by a try whose answer never came. When it is, the
 * pending notes go in under their ids, which leaves the ones it holds as they
 * are: the Notebase may have been made for an earlier save of the action, with
 * other notes.
 */
export async function recoverCreatedNotebase(
  api: {
    getSchema: (id: string) => Promise<NotebaseGetSchemaOutput>
    notes: Parameters<typeof createNotesOnce>[0]
  },
  pending: PendingCreateNotebaseSave,
): Promise<CreatedNotebaseRecovery> {
  let schema: NotebaseGetSchemaOutput
  try {
    schema = await api.getSchema(pending.notebaseId)
  } catch (error) {
    return { notebase: isORPCNotFoundError(error) ? "gone" : "unknown", saved: 0 }
  }
  if (!doesSchemaMatchPendingColumns(schema, pending)) return { notebase: "gone", saved: 0 }

  const { saved, error } = await createNotesOnce(
    api.notes,
    pending.notebaseId,
    notesOfPending(pending),
  )
  return { notebase: "found", saved, ...(error !== undefined && { error }) }
}

/** The save context a pending save reports, both as a request header and in analytics. */
export function getPendingNotebaseSaveContext(pending: PendingNotebaseSave): {
  surface: NoteSaveSurface
  isGuide: boolean
} {
  return {
    surface: pending.saveSource ?? "custom_action",
    isGuide: pending.guideDictionaryNotebaseTracking !== undefined,
  }
}

export function getPendingNoteSaveAnalyticsSurface(
  pending: PendingNotebaseSave,
): SurfaceByFeature["note_save"] {
  return pending.analyticsSurface ?? ANALYTICS_SURFACE.SELECTION_TOOLBAR
}
