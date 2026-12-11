import type { NoteEdits, NoteValues } from "@/utils/notebase/note-edit"
import { useCallback, useState } from "react"

interface NoteEditsState {
  notes: readonly NoteValues[] | null
  edits: ReadonlyArray<NoteEdits | undefined>
  editingIndex: number | null
}

/**
 * What the reader typed over `notes` before saving them, by note index, and
 * which note's editor is open. Edits belong to the notes they were typed over:
 * other notes (a new run, another suggestion) start with none and no editor
 * open, so pass the same array while the notes stay the same.
 */
export function useNoteEdits(notes: readonly NoteValues[] | null) {
  const [state, setState] = useState<NoteEditsState>({ notes, edits: [], editingIndex: null })
  let current = state
  if (state.notes !== notes) {
    current = { notes, edits: [], editingIndex: null }
    setState(current)
  }

  const setEdits = useCallback((index: number, edits: NoteEdits | undefined) => {
    setState((prev) => {
      const next = [...prev.edits]
      next[index] = edits
      return { ...prev, edits: next }
    })
  }, [])

  const setEditingIndex = useCallback((editingIndex: number | null) => {
    setState((prev) => ({ ...prev, editingIndex }))
  }, [])

  return {
    edits: current.edits,
    editingIndex: current.editingIndex,
    setEdits,
    setEditingIndex,
  }
}
