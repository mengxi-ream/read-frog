import type { NoteOriginInput } from "@read-frog/definitions"
import type { ExtensionORPCClient, ExtensionORPCClientContext } from "@/utils/orpc/client-context"
import {
  NOTEBASE_ROW_LOOKUP_MAX_VALUE_LENGTH,
  NOTEBASE_ROW_LOOKUP_MAX_VALUES,
} from "@read-frog/api-contract"
import {
  isORPCNoteLimitExceededError,
  isORPCPublicAppError,
  isORPCValidationError,
} from "@/utils/notebase/errors"
import { shownValue } from "./args"

// A layout's own reads and writes of a Notebase it names by id (the
// `notebase.find` and `notebase.add` functions), without an action's link to
// one: no mapping, no dialog. A column of any kind can be asked about, and a
// cell comes back as the Notebase holds it: what a layout is shown of that is
// decided here (`shownValue`).

type RowClient = Pick<ExtensionORPCClient["notebaseRow"], "lookup" | "create" | "createMany">

export interface NotebaseFound {
  value: string | number
  show?: string | number
}

/** The notes of a Notebase that hold one of `values` in a column. Rejects when the server does. */
export async function findNotebaseValues(
  client: RowClient,
  input: {
    notebaseId: string
    columnId?: string
    values: ReadonlyArray<string | number>
    showColumnId?: string
  },
): Promise<NotebaseFound[]> {
  // The server refuses a request for one text over its limit, and with it the
  // other values: no note holds a text that long, so it is not asked for.
  const values = input.values.filter(
    (value) => typeof value !== "string" || value.length <= NOTEBASE_ROW_LOOKUP_MAX_VALUE_LENGTH,
  )
  const found: NotebaseFound[] = []
  for (let start = 0; start < values.length; start += NOTEBASE_ROW_LOOKUP_MAX_VALUES) {
    const { items } = await client.lookup({
      notebaseId: input.notebaseId,
      values: values.slice(start, start + NOTEBASE_ROW_LOOKUP_MAX_VALUES),
      ...(input.columnId && { columnId: input.columnId }),
      ...(input.showColumnId && { showColumnId: input.showColumnId }),
    })
    for (const item of items) {
      // The values asked for are texts and numbers, and come back as they were.
      if (typeof item.value === "boolean") continue
      const show = shownValue(item.show)
      found.push({ value: item.value, ...(show !== undefined && { show }) })
    }
  }
  return found
}

export interface NotebaseRowWrite {
  /**
   * The note's id, the same on every try: the server then tells a note that
   * is there already (a save whose answer got lost) from a new one.
   */
  id: string
  cells: Record<string, unknown>
  origin?: NoteOriginInput
}

export type NotebaseRowWriteResult = { ok: true } | { ok: false; error: unknown }

const isAlreadyThere = (error: unknown) => isORPCPublicAppError(error, "RESOURCE_ALREADY_EXISTS")

/**
 * Creates the rows, at most the contract's NOTEBASE_ROW_CREATE_MANY_MAX_ROWS
 * of them, and says what became of each. Several go in one request, which the
 * server takes or refuses as a whole. When it refuses for what one row is
 * (there already, a cell its column cannot take) or for room (the free plan's
 * note limit), they go again one at a time, so the rows it can take are saved;
 * at the note limit the rest are not sent. Any other failure would only repeat.
 */
export async function createNotebaseRows(
  client: RowClient,
  notebaseId: string,
  rows: readonly NotebaseRowWrite[],
  context: ExtensionORPCClientContext,
): Promise<NotebaseRowWriteResult[]> {
  const createEach = async () => {
    const results: NotebaseRowWriteResult[] = []
    for (const data of rows) {
      try {
        await client.create({ notebaseId, data }, { context })
        results.push({ ok: true })
      } catch (error) {
        if (isAlreadyThere(error)) {
          results.push({ ok: true })
        } else if (isORPCNoteLimitExceededError(error)) {
          return [...results, ...rows.slice(results.length).map(() => ({ ok: false, error }))]
        } else {
          results.push({ ok: false, error })
        }
      }
    }
    return results
  }

  if (rows.length === 1) return await createEach()
  try {
    await client.createMany({ notebaseId, rows: [...rows] }, { context })
    return rows.map(() => ({ ok: true }))
  } catch (error) {
    if (
      isAlreadyThere(error) ||
      isORPCValidationError(error) ||
      isORPCNoteLimitExceededError(error)
    ) {
      return await createEach()
    }
    return rows.map(() => ({ ok: false, error }))
  }
}
