// @vitest-environment jsdom

import { afterEach, describe, expect, it, vi } from "vitest"
import { measureTextControlOffset } from "../text-control-caret"

describe("measureTextControlOffset", () => {
  afterEach(() => {
    vi.restoreAllMocks()
    document.body.replaceChildren()
  })

  it("measures where the text from the offset on starts, from the textarea's border box", () => {
    const textarea = document.createElement("textarea")
    textarea.value = "The committee postponed the decision."
    textarea.style.border = "2px solid"
    textarea.style.fontSize = "16px"
    textarea.style.lineHeight = "24px"
    document.body.append(textarea)
    // jsdom lays nothing out: the marker reports where its text would start.
    const measured: string[] = []
    vi.spyOn(HTMLElement.prototype, "offsetLeft", "get").mockImplementation(function (
      this: HTMLElement,
    ) {
      if (this.tagName === "SPAN") measured.push(this.textContent ?? "")
      return 30
    })
    vi.spyOn(HTMLElement.prototype, "offsetTop", "get").mockReturnValue(48)

    const position = measureTextControlOffset(textarea, 14)

    expect(position).toEqual({ left: 32, top: 50, lineHeight: 24 })
    // The whole rest of the text, so a word that wraps takes the marker to the next line.
    expect(measured).toEqual(["postponed the decision."])
    expect(document.body.children).toHaveLength(1)
  })
})
