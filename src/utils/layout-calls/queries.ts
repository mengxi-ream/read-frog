import type { QueryClient } from "@tanstack/react-query"
import { orpc } from "@/utils/orpc/client"
import { queryClient } from "@/utils/tanstack-query"

// What the cards of one page ask of the reader's account, and which notes the
// page knows are saved. An answer is kept in the page's query cache under the
// account it was asked for: a card opened again on the same words, or asking
// again after a save, mostly gets the answers it had. Everything on the page
// that saves a note tells here: a layout's own trigger, an action's save
// button, the dialog that makes a Notebase, the words a page of readfrog.app
// sends to be saved. A card then asks again for what it asked of that
// Notebase, and a trigger whose save a dialog finished, or a failed batch
// still put in, can show it.

const NOTEBASE_STALE_MS = 5 * 60_000
/**
 * How long the levels are kept. Not every page learns of a change: the
 * background tells the top frame of a web page's tab
 * (difficultWordsThresholdChanged), and the side panel, the translation hub
 * and a frame inside a page each keep their own and hear nothing. A minute is
 * how long those may show the level as it was.
 */
const VOCAB_STALE_MS = 60_000
// The most note ids remembered: far more than a reader saves on one page.
const SAVED_NOTES_MAX = 1000

// A card asks by itself, and says nothing of an answer that failed (it keeps
// what it showed): the page's error toast is for what the reader asked for.
const QUIET = { suppressToast: true }

export interface NotebaseFindInput {
  notebaseId: string
  values: ReadonlyArray<string | number>
  columnId?: string
  showColumnId?: string
}

/** Where what `userId` asked of a Notebase is kept, and for how long. */
export const notebaseFindQuery = (userId: string, input: NotebaseFindInput) => ({
  queryKey: [
    ...orpc.notebaseRow.lookup.queryKey({ input: { ...input, values: [...input.values] } }),
    userId,
  ],
  staleTime: NOTEBASE_STALE_MS,
  meta: QUIET,
})

/** Where the levels of `userId` are kept, and for how long. */
export const vocabProfilesQuery = (userId: string) => ({
  queryKey: [...orpc.vocab.profiles.queryKey(), userId],
  staleTime: VOCAB_STALE_MS,
  meta: QUIET,
})

export interface LayoutQueries {
  /** The cache the answers are kept in, with `notebaseFindQuery` and `vocabProfilesQuery`. */
  client: QueryClient
  /**
   * Notes went into a Notebase: what was asked of it is asked again.
   * `noteIds`: their ids, when whoever saved gave them some (a layout's
   * trigger does, see `noteIdOf` in the functions).
   */
  noteSaved: (notebaseId: string, noteIds?: readonly string[]) => void
  /**
   * The reader set a level, or stopped or started learning a language: the
   * levels are asked for again.
   */
  levelsChanged: () => void
  /** Whether a save on this page put the note on the server. */
  isSaved: (noteId: string) => boolean
}

export function createLayoutQueries(client: QueryClient): LayoutQueries {
  const savedNoteIds = new Set<string>()

  return {
    client,
    noteSaved(notebaseId, noteIds = []) {
      // Removed, not marked stale: an answer asked for before the save and
      // still on its way would be kept as new when it comes, and be what the
      // card's next ask gets.
      client.removeQueries({ queryKey: orpc.notebaseRow.lookup.key({ input: { notebaseId } }) })
      for (const id of noteIds) savedNoteIds.add(id)
      for (const id of savedNoteIds) {
        if (savedNoteIds.size <= SAVED_NOTES_MAX) break
        savedNoteIds.delete(id)
      }
    },
    levelsChanged: () => client.removeQueries({ queryKey: orpc.vocab.profiles.key() }),
    isSaved: (noteId) => savedNoteIds.has(noteId),
  }
}

/** The one every card and every save on a page shares. */
export const layoutQueries = createLayoutQueries(queryClient)
