// @vitest-environment jsdom

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { replaceText } from "../replace-text"

let execCommand: ReturnType<
  typeof vi.fn<(command: string, ui?: boolean, value?: string) => boolean>
>

function focusedEditor() {
  const element = document.createElement("div")
  element.setAttribute("contenteditable", "true")
  element.tabIndex = 0
  // jsdom does not implement isContentEditable.
  Object.defineProperty(element, "isContentEditable", { value: true })
  document.body.append(element)
  element.focus()
  return element
}

beforeEach(() => {
  execCommand = vi.fn<(command: string, ui?: boolean, value?: string) => boolean>(() => true)
  Object.defineProperty(document, "execCommand", { configurable: true, value: execCommand })
})

afterEach(() => {
  document.body.replaceChildren()
})

describe("contenteditable input replacement", () => {
  it("replaces one-line text in a single insertion", () => {
    focusedEditor()
    expect(replaceText("Hello")).toBe(true)
    expect(execCommand.mock.calls).toEqual([["selectAll"], ["insertText", false, "Hello"]])
  })

  it("turns each line break into a paragraph instead of inserting a raw line feed", () => {
    focusedEditor()
    expect(replaceText("First.\n\nSecond.\r\nThird.")).toBe(true)
    expect(execCommand.mock.calls).toEqual([
      ["selectAll"],
      ["insertText", false, "First."],
      ["insertParagraph"],
      ["insertParagraph"],
      ["insertText", false, "Second."],
      ["insertParagraph"],
      ["insertText", false, "Third."],
    ])
  })

  it("stops and reports failure when the page refuses a command", () => {
    focusedEditor()
    execCommand.mockImplementation((command) => command !== "insertParagraph")
    expect(replaceText("First.\nSecond.")).toBe(false)
    expect(execCommand).not.toHaveBeenCalledWith("insertText", false, "Second.")
  })
})
