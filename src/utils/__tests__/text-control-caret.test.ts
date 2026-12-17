// @vitest-environment jsdom

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { measureTextControlOffset } from "../text-control-caret"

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
  // into its line 48 px down, and the caret where `caretBox` says.
  let caretBox: DOMRect
  let carets: { text: string | null; offset: number; collapsed: boolean }[]

  beforeEach(() => {
    carets = []
    Range.prototype.getBoundingClientRect = function (this: Range) {
      carets.push({
        text: this.startContainer.textContent,
        offset: this.startOffset,
        collapsed: this.collapsed,
      })
      return caretBox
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

  it("measures the caret before the text from the offset on, from the textarea's border box", () => {
    const textarea = createTextarea("The committee postponed the decision.")
    caretBox = new DOMRect(40, 58, 0, 18)

    const position = measureTextControlOffset(textarea, 14)

    expect(position).toEqual({ left: 32, top: 50, lineHeight: 24 })
    // The whole rest of the text, so a word that wraps takes the caret to the next line.
    expect(carets).toEqual([{ text: "postponed the decision.", offset: 0, collapsed: true }])
    expect(document.body.children).toHaveLength(1)
  })

  // Text that runs right to left runs leftward from the caret: the left end of the text after the
  // offset is the far end of the line.
  it("measures right-to-left text at the caret, not at the left end of the text after it", () => {
    const textarea = createTextarea("مرحبا بك في عالم الترجمة")
    vi.spyOn(HTMLElement.prototype, "offsetLeft", "get").mockReturnValue(12)
    caretBox = new DOMRect(204, 58, 0, 18)

    expect(measureTextControlOffset(textarea, 6).left).toBe(196)
  })

  it("measures before a line break, where Chrome gives the caret no box, from the marker", () => {
    const textarea = createTextarea("The committee\npostponed the decision.")
    caretBox = new DOMRect()

    expect(measureTextControlOffset(textarea, 13)).toEqual({ left: 32, top: 50, lineHeight: 24 })
  })
})
