import type { NotebaseRowCreateInput, NotebaseRowCreateManyInput } from "@read-frog/api-contract"
import { isORPCAlreadyExistsError } from "./errors"

type NoteData = NotebaseRowCreateInput["data"]

export interface NoteCreators {
  create: (input: NotebaseRowCreateInput) => Promise<unknown>
  createMany: (input: NotebaseRowCreateManyInput) => Promise<unknown>
}

export interface NotesOnceResult {
  /** How many of the notes are in the Notebase, counted from the first. */
  saved: number
  /** What kept the rest out, when not all are in. */
  error?: unknown
}

/**
 * Creates the notes of one save: one request, whether one note or several.
 *
 * A note may come with an id of its own, the same on every try of its save.
 * The server refuses an id it has, and with it the whole request: that note
 * went in on an earlier try whose answer never came, so it counts as created,
 * and the notes of a refused request go again one at a time, up to the first
 * that cannot go in. Any other refusal leaves all of them out.
 */
export async function createNotesOnce(
  creators: NoteCreators,
  notebaseId: string,
  notes: readonly NoteData[],
): Promise<NotesOnceResult> {
  const createEach = async (): Promise<NotesOnceResult> => {
    let saved = 0
    for (const data of notes) {
      try {
        await creators.create({ notebaseId, data })
      } catch (error) {
        if (!isORPCAlreadyExistsError(error)) return { saved, error }
      }
      saved += 1
    }
    return { saved }
  }

  if (notes.length === 1) return await createEach()
  try {
    await creators.createMany({ notebaseId, rows: [...notes] })
    return { saved: notes.length }
  } catch (error) {
    return isORPCAlreadyExistsError(error) ? await createEach() : { saved: 0, error }
  }
}
