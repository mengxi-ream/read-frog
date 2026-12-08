import type { Dispatch, SetStateAction } from "react"
import { useState } from "react"

/**
 * The draft of a text that an editor saves on request, starting as the saved
 * text. The saved text can change under the editor, as when another device's
 * change of it lands. The draft follows it then, unless it holds unsaved
 * edits: left behind, it would show the text from before, and a save would
 * write that back as a new change.
 */
export function useSavedTextDraft(saved: string): [string, Dispatch<SetStateAction<string>>] {
  const [draft, setDraft] = useState(saved)
  const [followed, setFollowed] = useState(saved)

  if (followed !== saved) {
    setFollowed(saved)
    if (draft === followed) setDraft(saved)
  }

  return [draft, setDraft]
}
