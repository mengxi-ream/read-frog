// @vitest-environment jsdom

import { afterEach, describe, expect, it, vi } from "vitest"
import { replaceText } from "../replace-text"

interface Point {
  path: number[]
  offset: number
}

const LINE_BREAK = /\r\n|\r|\n/

/**
 * Discord's message composer, reduced to the rule this fix is about (taken from
 * its web client's insertText override): a "\n" in inserted text starts a new
 * line block when the selection sits inside one block, and is joined into the
 * line with a space when the selection spans several blocks.
 *
 * replaceSlate always selects whole blocks, so the fake only models that.
 */
function discordComposer(lines: string[]) {
  const line = (text: string) => ({ type: "line", children: [{ text }] })
  const editor = {
    children: lines.map(line),
    selection: null as { anchor: Point; focus: Point } | null,
    apply(op: { type: string; newProperties?: { anchor: Point; focus: Point } }) {
      if (op.type === "set_selection") editor.selection = op.newProperties ?? null
    },
    deleteFragment: vi.fn<() => void>(() => {
      editor.children = [line("")]
      editor.selection = { anchor: { path: [0, 0], offset: 0 }, focus: { path: [0, 0], offset: 0 } }
    }),
    insertText(text: string) {
      const { anchor, focus } = editor.selection!
      const pieces =
        anchor.path[0] === focus.path[0]
          ? text.split(LINE_BREAK)
          : [text.split(LINE_BREAK).join(" ")]
      editor.children.splice(
        anchor.path[0]!,
        focus.path[0]! - anchor.path[0]! + 1,
        ...pieces.map(line),
      )
    },
  }

  const element = document.createElement("div")
  element.setAttribute("contenteditable", "true")
  element.setAttribute("data-slate-editor", "true")
  element.tabIndex = 0
  // jsdom does not implement isContentEditable.
  Object.defineProperty(element, "isContentEditable", { value: true })
  // Slate keeps its editor in a React hook; replaceSlate reaches it through the fiber.
  Object.assign(element, {
    __reactFiber$test: {
      memoizedState: { memoizedState: editor, queue: null, next: null },
      memoizedProps: {},
      stateNode: null,
      return: null,
      tag: 0,
    },
  })
  document.body.append(element)
  element.focus()

  const text = () => editor.children.map((block) => block.children[0]!.text)
  return { editor, text }
}

afterEach(() => {
  document.body.replaceChildren()
})

describe("Slate input replacement", () => {
  it("keeps the translation's lines when the old text spans several lines", () => {
    const { editor, text } = discordComposer(["Primeiro parágrafo.", "", "Segundo parágrafo."])
    expect(replaceText("First paragraph.\n\nSecond paragraph.")).toBe(true)
    expect(text()).toEqual(["First paragraph.", "", "Second paragraph."])
    expect(editor.deleteFragment).toHaveBeenCalledTimes(1)
  })

  it("replaces a one-line text directly, so undo stays one step", () => {
    const { editor, text } = discordComposer(["Olá mundo"])
    expect(replaceText("Hello\nworld")).toBe(true)
    expect(text()).toEqual(["Hello", "world"])
    expect(editor.deleteFragment).not.toHaveBeenCalled()
  })
})
