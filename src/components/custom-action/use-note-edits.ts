import type { NoteEdits, NoteValues } from "@/utils/notebase/note-edit"
import { useCallback, useState } from "react"

interface NoteEditsState {
  note: NoteValues | null
  edits: NoteEdits | undefined
  open: boolean
}

/**
 * What the reader typed over `note` before saving it, and whether its editor
 * is open. Edits belong to the note they were typed over: another note (a new
 * run, another word) starts with none and the editor closed.
 */
export function useNoteEdits(note: NoteValues | null) {
  const [state, setState] = useState<NoteEditsState>({ note, edits: undefined, open: false })
  let current = state
  if (state.note !== note) {
    current = { note, edits: undefined, open: false }
    setState(current)
  }

  const setEdits = useCallback((edits: NoteEdits | undefined) => {
    setState((prev) => ({ ...prev, edits }))
  }, [])

  const setOpen = useCallback((open: boolean) => {
    setState((prev) => ({ ...prev, open }))
  }, [])

  return { edits: current.edits, open: current.open, setEdits, setOpen }
}
