// @vitest-environment jsdom

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { measureTextControlOffset } from "../text-control-caret"

interface Caret {
  text: string | null
  offset: number
  collapsed: boolean
}

const TEXT = "The committee postponed the decision."

function createTextarea(value: string) {
  const textarea = document.createElement("textarea")
  textarea.value = value
  textarea.style.border = "2px solid"
  textarea.style.fontSize = "16px"
  textarea.style.lineHeight = "24px"
  document.body.append(textarea)
  return textarea
}

describe("measureTextControlOffset", () => {
  // jsdom lays nothing out and has no rects for a range: the copy is at (8, 8), the marker 30 px
  // into its line 48 px down, and a caret where `boxes` says, or nowhere.
  let boxes: Record<string, DOMRect>
  let carets: Caret[]

  beforeEach(() => {
    boxes = {}
    carets = []
    Range.prototype.getBoundingClientRect = function (this: Range) {
      const caret = {
        text: this.startContainer.textContent,
        offset: this.startOffset,
        collapsed: this.collapsed,
      }
      carets.push(caret)
      return boxes[`${caret.text}@${caret.offset}`] ?? new DOMRect()
    }
    vi.spyOn(Element.prototype, "getBoundingClientRect").mockReturnValue(new DOMRect(8, 8, 300, 96))
    vi.spyOn(HTMLElement.prototype, "offsetLeft", "get").mockReturnValue(30)
    vi.spyOn(HTMLElement.prototype, "offsetTop", "get").mockReturnValue(48)
  })

  afterEach(() => {
    vi.restoreAllMocks()
    Reflect.deleteProperty(Range.prototype, "getBoundingClientRect")
    document.body.replaceChildren()
  })

  it("measures a start at the caret before the text from the offset on, from the border box", () => {
    const textarea = createTextarea(TEXT)
    boxes["postponed the decision.@0"] = new DOMRect(40, 58, 0, 18)

    const position = measureTextControlOffset(textarea, 14, "start")

    expect(position).toEqual({ left: 32, top: 50, lineHeight: 24 })
    // The whole rest of the text, so a word that wraps takes the caret to the next line.
    expect(carets).toEqual([{ text: "postponed the decision.", offset: 0, collapsed: true }])
    expect(document.body.children).toHaveLength(1)
  })

  // Text that runs right to left runs leftward from the caret: the left end of the text after the
  // offset is the far end of the line.
  it("measures a start in right-to-left text at the caret, not at the left end of the rest", () => {
    const textarea = createTextarea("مرحبا بك في عالم الترجمة")
    vi.spyOn(HTMLElement.prototype, "offsetLeft", "get").mockReturnValue(12)
    boxes["بك في عالم الترجمة@0"] = new DOMRect(204, 58, 0, 18)

    expect(measureTextControlOffset(textarea, 6, "start").left).toBe(196)
  })

  it("measures a start before a line break, where Chrome gives the caret no box, at the marker", () => {
    const textarea = createTextarea("The committee\npostponed the decision.")

    expect(measureTextControlOffset(textarea, 13, "start")).toEqual({
      left: 32,
      top: 50,
      lineHeight: 24,
    })
  })

  // "The committee " ends a line, and "postponed" wrapped to the next one. In right-to-left text
  // the character after an end can be laid out at the other end of the line too.
  it("measures an end at the caret after its last character, on that character's line", () => {
    const textarea = createTextarea(TEXT)
    boxes["The committee @14"] = new DOMRect(444, 32.5, 0, 18)
    boxes["postponed the decision.@0"] = new DOMRect(17, 58, 0, 18)

    expect(measureTextControlOffset(textarea, 14, "end")).toEqual({
      left: 436,
      top: 24.5,
      lineHeight: 24,
    })
  })

  // A triple-click selects a paragraph with its line break.
  it("measures an end after the text it ends with, not after its line breaks", () => {
    const value = "The committee postponed the decision.\n\nIt cited concerns."
    const textarea = createTextarea(value)
    const end = value.indexOf("It")
    boxes[`${value.slice(0, end)}@${TEXT.length}`] = new DOMRect(300, 8, 0, 18)

    expect(measureTextControlOffset(textarea, end, "end")).toMatchObject({ left: 292, top: 0 })
  })

  it("measures an end like a start where the caret after its text has no box", () => {
    const textarea = createTextarea(TEXT)
    boxes["postponed the decision.@0"] = new DOMRect(40, 58, 0, 18)

    expect(measureTextControlOffset(textarea, 14, "end")).toEqual(
      measureTextControlOffset(textarea, 14, "start"),
    )
  })
})
