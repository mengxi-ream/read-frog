// @vitest-environment jsdom
import type { LiquidEditorField } from "../liquid-code-editor-extensions"
import { EditorView, runScopeHandlers } from "@codemirror/view"
import { act, render, waitFor } from "@testing-library/react"
import { useState } from "react"
import { describe, expect, it, vi } from "vitest"
import { LiquidCodeEditor } from "../liquid-code-editor"

vi.mock("@/components/providers/theme-provider", () => ({ useTheme: () => ({ theme: "light" }) }))

const field = (name: string): LiquidEditorField => ({
  id: "f",
  name,
  type: "string",
  description: "",
})
const BEFORE = "<b>{{ word }}</b><i>note</i>"
const AFTER = "<b>{{ headword }}</b><i>note</i>"

/** The editor in a form, as the layout field has it: typing updates `value` in the same render. */
async function openEditor(initial = BEFORE, maxLength = 1000) {
  const changes: string[] = []
  const tooLong = vi.fn<() => void>()
  let rewrite!: (value: string, fields?: LiquidEditorField[]) => void
  function Form() {
    const [value, setValue] = useState(initial)
    const [fields, setFields] = useState([field("word")])
    rewrite = (next, nextFields) => {
      setValue(next)
      if (nextFields) setFields(nextFields)
    }
    return (
      <LiquidCodeEditor
        value={value}
        fields={fields}
        maxLength={maxLength}
        onTooLong={tooLong}
        onChange={(next) => {
          changes.push(next)
          setValue(next)
        }}
      />
    )
  }
  const { container } = render(<Form />)
  const view = await waitFor(() => {
    const found = EditorView.findFromDOM(container.querySelector<HTMLElement>(".cm-editor")!)
    expect(found).not.toBeNull()
    return found!
  })
  return {
    view,
    changes,
    tooLong,
    text: () => view.state.doc.toString(),
    press: (key: string) =>
      act(() => {
        const event = new KeyboardEvent("keydown", { key, ctrlKey: true })
        expect(runScopeHandlers(view, event, "editor")).toBe(true)
      }),
    rewrite: (...args: Parameters<typeof rewrite>) => act(() => rewrite(...args)),
    type: (at: number, insert: string) =>
      act(() =>
        view.dispatch({
          changes: { from: at, insert },
          selection: { anchor: at + insert.length },
          userEvent: "input.type",
        }),
      ),
  }
}

describe("a layout rewritten from outside the editor", () => {
  it("leaves the selection on the same text", async () => {
    const editor = await openEditor()
    const from = BEFORE.indexOf("note")
    act(() => editor.view.dispatch({ selection: { anchor: from, head: from + 4 } }))

    editor.rewrite(AFTER, [field("headword")])

    expect(editor.text()).toBe(AFTER)
    const { from: start, to: end } = editor.view.state.selection.main
    expect(editor.view.state.sliceDoc(start, end)).toBe("note")
  })

  it("is one undo step of its own, apart from what was typed before it", async () => {
    const editor = await openEditor()
    editor.type(0, "x")
    await new Promise((resolve) => setTimeout(resolve, 600))
    editor.rewrite(`x${AFTER}`)
    await waitFor(() => expect(editor.text()).toBe(`x${AFTER}`))

    editor.press("z")
    expect(editor.text()).toBe(`x${BEFORE}`)
    editor.press("z")
    expect(editor.text()).toBe(BEFORE)
    editor.press("y")
    editor.press("y")
    expect(editor.text()).toBe(`x${AFTER}`)
  })

  it("is not reported back as an edit, and may pass the length limit", async () => {
    const editor = await openEditor(BEFORE, BEFORE.length)
    editor.rewrite(AFTER)

    expect(editor.text()).toBe(AFTER)
    expect(editor.changes).toEqual([])
    expect(editor.tooLong).not.toHaveBeenCalled()
  })

  it("shows the new name of a renamed field", async () => {
    const editor = await openEditor()
    editor.rewrite(AFTER, [field("headword")])

    const pills = editor.view.contentDOM.querySelectorAll(".cm-rf-field-pill")
    expect([...pills].map((pill) => pill.textContent)).toEqual(["headword"])
  })

  it("arrives when it comes right after typing", async () => {
    const editor = await openEditor()
    editor.type(0, "x")
    editor.rewrite(`x${AFTER}`)

    await waitFor(() => expect(editor.text()).toBe(`x${AFTER}`))
  })
})

it("keeps every letter typed in a row", async () => {
  const editor = await openEditor("")
  const typed = "<p>hi</p>"
  for (let index = 0; index < typed.length; index++) editor.type(index, typed.charAt(index))
  await new Promise((resolve) => setTimeout(resolve, 300))

  expect(editor.text()).toBe(typed)
  expect(editor.changes.at(-1)).toBe(typed)
})
