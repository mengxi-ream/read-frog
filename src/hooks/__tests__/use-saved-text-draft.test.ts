// @vitest-environment jsdom
import { act, renderHook } from "@testing-library/react"
import { describe, expect, it } from "vitest"
import { useSavedTextDraft } from "../use-saved-text-draft"

function draftOf(saved: string) {
  const hook = renderHook((props: { saved: string }) => useSavedTextDraft(props.saved), {
    initialProps: { saved },
  })
  return {
    text: () => hook.result.current[0],
    edit: (text: string) => act(() => hook.result.current[1](text)),
    /** The saved text is now `next`: the editor's own save went through, or a change came from elsewhere. */
    savedIs: (next: string) => hook.rerender({ saved: next }),
  }
}

describe("useSavedTextDraft", () => {
  it("follows the saved text while it has no unsaved edits", () => {
    const draft = draftOf("old")

    draft.savedIs("from elsewhere")

    expect(draft.text()).toBe("from elsewhere")
  })

  it("keeps unsaved edits when the saved text changes", () => {
    const draft = draftOf("old")

    draft.edit("mine")
    draft.savedIs("from elsewhere")

    expect(draft.text()).toBe("mine")
  })

  it("follows again once its edits are saved", () => {
    const draft = draftOf("old")

    draft.edit("mine")
    draft.savedIs("mine")
    draft.savedIs("from elsewhere")

    expect(draft.text()).toBe("from elsewhere")
  })

  it("follows again once its edits are taken back", () => {
    const draft = draftOf("old")

    draft.edit("mine")
    draft.edit("old")
    draft.savedIs("from elsewhere")

    expect(draft.text()).toBe("from elsewhere")
  })

  // A config write shows its value at once and takes it back when the storage
  // write fails: the saved text is the draft for a moment, then the old text.
  describe("when the save of its edits fails", () => {
    function afterFailedSave() {
      const draft = draftOf("old")
      draft.edit("mine")
      draft.savedIs("mine")
      draft.savedIs("old")
      return draft
    }

    it("keeps the edits", () => {
      expect(afterFailedSave().text()).toBe("mine")
    })

    it("keeps them as unsaved edits when the saved text changes after that", () => {
      const draft = afterFailedSave()

      draft.savedIs("from elsewhere")

      expect(draft.text()).toBe("mine")
    })

    it("follows again once a second save goes through", () => {
      const draft = afterFailedSave()

      draft.savedIs("mine")
      draft.savedIs("from elsewhere")

      expect(draft.text()).toBe("from elsewhere")
    })
  })

  it("follows the saved text back to an earlier one once its save is behind another change", () => {
    const draft = draftOf("old")

    draft.edit("mine")
    draft.savedIs("mine")
    draft.savedIs("from elsewhere")
    draft.savedIs("old")

    expect(draft.text()).toBe("old")
  })
})
