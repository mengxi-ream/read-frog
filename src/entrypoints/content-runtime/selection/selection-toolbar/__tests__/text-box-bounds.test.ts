// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { trackTextBoxSelection } from "../text-box-bounds"

const LINE = 28

const mocks = vi.hoisted(() => ({
  measureTextControlOffset: vi.fn<(textarea: HTMLTextAreaElement, offset: number) => object>(),
}))
vi.mock("@/utils/text-control-caret", () => ({
  measureTextControlOffset: mocks.measureTextControlOffset,
}))

describe("trackTextBoxSelection", () => {
  let box: DOMRect
  let textarea: HTMLTextAreaElement

  // 40 lines of 10 characters in a box that shows 20 of them, with the 15th and 16th selected.
  beforeEach(() => {
    box = new DOMRect(12, 100, 388, 20 * LINE)
    textarea = document.body.appendChild(document.createElement("textarea"))
    textarea.value = Array.from({ length: 40 }, () => "123456789").join("\n")
    textarea.setSelectionRange(140, 159)
    vi.spyOn(textarea, "getBoundingClientRect").mockImplementation(() => box)
    vi.spyOn(textarea, "offsetHeight", "get").mockReturnValue(20 * LINE)
    vi.spyOn(textarea, "clientWidth", "get").mockImplementation(() => box.width)
    mocks.measureTextControlOffset.mockImplementation((element, offset) => ({
      left: 0,
      top: Math.floor(offset / 10) * LINE - element.scrollTop,
      lineHeight: LINE,
    }))
  })

  afterEach(() => {
    document.body.replaceChildren()
    vi.restoreAllMocks()
    mocks.measureTextControlOffset.mockReset()
  })

  it("follows the page and the box as they scroll, and lays the text out once", () => {
    textarea.scrollTop = 2 * LINE
    const read = trackTextBoxSelection(textarea, document.body)
    expect(read()).toEqual({ top: 100 + 12 * LINE, bottom: 100 + 14 * LINE })

    box = new DOMRect(12, -50, 388, 20 * LINE)
    textarea.scrollTop = 5 * LINE
    expect(read()).toEqual({ top: -50 + 9 * LINE, bottom: -50 + 11 * LINE })
    expect(mocks.measureTextControlOffset).toHaveBeenCalledTimes(2)
  })

  it("lays the text out again as the box gets a new width", () => {
    const read = trackTextBoxSelection(textarea, document.body)
    read()
    box = new DOMRect(12, 100, 700, 20 * LINE)
    read()
    expect(mocks.measureTextControlOffset).toHaveBeenCalledTimes(4)
  })

  it("reaches no further than the box does", () => {
    textarea.setSelectionRange(0, textarea.value.length)
    const read = trackTextBoxSelection(textarea, document.body)
    textarea.scrollTop = 5 * LINE
    expect(read()).toEqual({ top: box.top, bottom: box.bottom })
  })

  it("counts in the screen's pixels on a page that zooms itself", () => {
    box = new DOMRect(6, 50, 194, 10 * LINE)
    expect(trackTextBoxSelection(textarea, document.body)()).toEqual({
      top: 50 + 7 * LINE,
      bottom: 50 + 8 * LINE,
    })
  })
})
