// @vitest-environment jsdom
import type { NoteEditField, NoteEdits } from "@/utils/notebase/note-edit"
import { cleanup, fireEvent, render, screen } from "@testing-library/react"
import { useState } from "react"
import { afterEach, describe, expect, it, vi } from "vitest"
import { NoteFieldsEditor } from "../note-fields-editor"

const fields: NoteEditField[] = [
  { name: "Term", label: "単語", type: "string" },
  { name: "Sentence", label: "例文", type: "string" },
  { name: "Difficulty", label: "Difficulty", type: "number" },
]
const note = { Term: "桜", Sentence: "桜（さくら）が咲いた。", Difficulty: 2 }

const NO_INVALID_FIELDS: string[] = []
function ignore() {}

function Harness({
  initialEdits,
  onDone = ignore,
  onCancel = ignore,
}: {
  initialEdits?: NoteEdits
  onDone?: () => void
  onCancel?: (edits: NoteEdits | undefined) => void
}) {
  const [edits, setEdits] = useState<NoteEdits | undefined>(initialEdits)
  return (
    <NoteFieldsEditor
      fields={fields}
      note={note}
      edits={edits}
      invalidFieldNames={NO_INVALID_FIELDS}
      onEditsChange={setEdits}
      onDone={onDone}
      onCancel={onCancel}
    />
  )
}

function field(label: string) {
  return screen.getByRole<HTMLTextAreaElement>("textbox", { name: label })
}

describe("NoteFieldsEditor", () => {
  afterEach(() => {
    cleanup()
  })

  it("opens on the first field, ready to type at its end", () => {
    render(<Harness />)

    expect(document.activeElement).toBe(field("単語"))
    expect(field("単語").selectionStart).toBe("桜".length)
  })

  it("leaves Shift+Enter to start a new line", () => {
    const onDone = vi.fn<() => void>()
    render(<Harness onDone={onDone} />)

    const shiftEnter = fireEvent.keyDown(field("例文"), { key: "Enter", shiftKey: true })

    expect(onDone).not.toHaveBeenCalled()
    expect(shiftEnter).toBe(true)
  })

  // Enter confirms a Japanese input method's conversion; the reader is not done.
  it("does not finish on the Enter that ends a composition", () => {
    const onDone = vi.fn<() => void>()
    render(<Harness onDone={onDone} />)

    fireEvent.keyDown(field("例文"), { key: "Enter", isComposing: true })
    fireEvent.keyDown(field("例文"), { key: "Enter", keyCode: 229 })

    expect(onDone).not.toHaveBeenCalled()
  })

  it("puts back the text it opened with on Escape", () => {
    const onCancel = vi.fn<(edits: NoteEdits | undefined) => void>()
    render(<Harness initialEdits={{ Term: "さくら" }} onCancel={onCancel} />)

    fireEvent.change(field("例文"), { target: { value: "edited" } })
    fireEvent.keyDown(field("例文"), { key: "Escape" })

    expect(onCancel).toHaveBeenCalledWith({ Term: "さくら" })
  })

  it("leaves Enter on its Cancel button to the button", () => {
    const onDone = vi.fn<() => void>()
    render(<Harness onDone={onDone} />)

    const enter = fireEvent.keyDown(screen.getByRole("button", { name: /noteEdit\.cancel/ }), {
      key: "Enter",
    })

    expect(onDone).not.toHaveBeenCalled()
    expect(enter).toBe(true)
  })

  // The popover closes on Escape, and a page (a video player) has its own keys.
  it("keeps keys typed in a field from the popover and the page", () => {
    const pageKeyDown = vi.fn<(event: KeyboardEvent) => void>()
    const pageKeyUp = vi.fn<(event: KeyboardEvent) => void>()
    document.addEventListener("keydown", pageKeyDown)
    document.addEventListener("keyup", pageKeyUp)
    render(<Harness />)

    fireEvent.keyDown(field("例文"), { key: "Escape" })
    fireEvent.keyDown(field("例文"), { key: "f" })
    fireEvent.keyUp(field("例文"), { key: "f" })

    expect(pageKeyDown).not.toHaveBeenCalled()
    expect(pageKeyUp).not.toHaveBeenCalled()
    document.removeEventListener("keydown", pageKeyDown)
    document.removeEventListener("keyup", pageKeyUp)
  })
})
