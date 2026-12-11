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
  invalidFieldNames = NO_INVALID_FIELDS,
  onSubmit = ignore,
  onCancel = ignore,
  onEditsChange = ignore,
}: {
  initialEdits?: NoteEdits
  invalidFieldNames?: string[]
  onSubmit?: () => void
  onCancel?: (edits: NoteEdits | undefined) => void
  onEditsChange?: (edits: NoteEdits) => void
}) {
  const [edits, setEdits] = useState<NoteEdits | undefined>(initialEdits)
  return (
    <NoteFieldsEditor
      fields={fields}
      note={note}
      edits={edits}
      invalidFieldNames={invalidFieldNames}
      onEditsChange={(next) => {
        setEdits(next)
        onEditsChange(next)
      }}
      onSubmit={onSubmit}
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

  it("shows each field under its column's name, filled with what would be saved", () => {
    render(<Harness />)

    expect(field("単語").value).toBe("桜")
    expect(field("例文").value).toBe("桜（さくら）が咲いた。")
    expect(field("Difficulty").value).toBe("2")
  })

  it("opens on the first field, ready to type at its end", () => {
    render(<Harness />)

    expect(document.activeElement).toBe(field("単語"))
    expect(field("単語").selectionStart).toBe("桜".length)
  })

  it("shows what the reader typed over the answer", () => {
    const onEditsChange = vi.fn<(edits: NoteEdits) => void>()
    render(<Harness onEditsChange={onEditsChange} />)

    fireEvent.change(field("例文"), { target: { value: "桜が咲いた。" } })

    expect(field("例文").value).toBe("桜が咲いた。")
    expect(onEditsChange).toHaveBeenLastCalledWith({ Sentence: "桜が咲いた。" })
  })

  it("saves on Enter", () => {
    const onSubmit = vi.fn<() => void>()
    render(<Harness onSubmit={onSubmit} />)

    const enter = fireEvent.keyDown(field("例文"), { key: "Enter" })

    expect(onSubmit).toHaveBeenCalledTimes(1)
    expect(enter).toBe(false)
  })

  it("leaves Shift+Enter to start a new line", () => {
    const onSubmit = vi.fn<() => void>()
    render(<Harness onSubmit={onSubmit} />)

    const shiftEnter = fireEvent.keyDown(field("例文"), { key: "Enter", shiftKey: true })

    expect(onSubmit).not.toHaveBeenCalled()
    expect(shiftEnter).toBe(true)
  })

  // Enter confirms a Japanese input method's conversion; it is not the reader's save.
  it("does not save on the Enter that ends a composition", () => {
    const onSubmit = vi.fn<() => void>()
    render(<Harness onSubmit={onSubmit} />)

    fireEvent.keyDown(field("例文"), { key: "Enter", isComposing: true })
    fireEvent.keyDown(field("例文"), { key: "Enter", keyCode: 229 })

    expect(onSubmit).not.toHaveBeenCalled()
  })

  it("puts back the text it opened with on Escape", () => {
    const onCancel = vi.fn<(edits: NoteEdits | undefined) => void>()
    render(<Harness initialEdits={{ Term: "さくら" }} onCancel={onCancel} />)

    fireEvent.change(field("例文"), { target: { value: "edited" } })
    fireEvent.keyDown(field("例文"), { key: "Escape" })

    expect(onCancel).toHaveBeenCalledWith({ Term: "さくら" })
  })

  it("puts back the text it opened with from its Cancel button", () => {
    const onCancel = vi.fn<(edits: NoteEdits | undefined) => void>()
    render(<Harness onCancel={onCancel} />)

    fireEvent.change(field("例文"), { target: { value: "edited" } })
    fireEvent.click(screen.getByRole("button", { name: /noteEdit\.cancel/ }))

    expect(onCancel).toHaveBeenCalledWith(undefined)
  })

  it("leaves Enter on its Cancel button to the button", () => {
    const onSubmit = vi.fn<() => void>()
    render(<Harness onSubmit={onSubmit} />)

    const enter = fireEvent.keyDown(screen.getByRole("button", { name: /noteEdit\.cancel/ }), {
      key: "Enter",
    })

    expect(onSubmit).not.toHaveBeenCalled()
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

  it("marks a number field whose text is not a number", () => {
    render(<Harness invalidFieldNames={["Difficulty"]} />)

    expect(field("Difficulty")).toHaveAttribute("aria-invalid", "true")
    expect(field("例文")).not.toHaveAttribute("aria-invalid")
  })
})
