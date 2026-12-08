import type { Dispatch, SetStateAction } from "react"
import { useState } from "react"

/**
 * The draft of a text that an editor saves on request, starting as the saved
 * text. The saved text can change under the editor, as when another device's
 * change of it lands. The draft follows it then, unless it holds unsaved
 * edits: left behind, it would show the text from before, and a save would
 * write that back as a new change.
 *
 * A save shows in the saved text at once, and is taken back when its storage
 * write fails (`writeConfigAtom`). The draft does not follow the saved text
 * back to what it was before the draft's own save: what the user typed stays,
 * to be saved again. A change from elsewhere to that very text, coming next
 * after the save, cannot be told from that, and leaves the draft as unsaved
 * edits too.
 */
export function useSavedTextDraft(saved: string): [string, Dispatch<SetStateAction<string>>] {
  const [draft, setDraft] = useState(saved)
  const [followed, setFollowed] = useState(saved)
  const [beforeOwnSave, setBeforeOwnSave] = useState<string>()

  if (followed !== saved) {
    setFollowed(saved)
    if (draft === saved) {
      setBeforeOwnSave(followed)
    } else {
      setBeforeOwnSave(undefined)
      if (draft === followed && saved !== beforeOwnSave) setDraft(saved)
    }
  }

  return [draft, setDraft]
}
