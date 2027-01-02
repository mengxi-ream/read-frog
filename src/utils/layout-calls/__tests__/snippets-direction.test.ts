// @vitest-environment jsdom
import { compileLayout, renderLayoutHtml } from "@read-frog/layout-engine/core"
import { sanitizeLayoutHtml } from "@read-frog/layout-engine/dom"
import { describe, expect, it } from "vitest"
import { buildCustomActionLayoutScope } from "@/utils/layout-host/host"
import { buildNotebaseSnippet, saveListStylesToPrepend } from "../snippets"

const LIST = {
  notebaseId: "nb-1",
  listField: "Words",
  itemKeys: ["word", "meaning"],
  columns: [{ columnId: "c-word", expression: "item.word" }],
  find: { columnId: "c-word", expression: "item.word", itemKey: "word", showColumnId: "c-meaning" },
  save: true,
  saveAll: true,
  group: "saves",
  savedBeforeLabel: "Saved before:",
} as const
const ONE = { ...LIST, listField: null, itemKeys: [] }

/** The snippet as the card draws it, once the sanitizer has been through it. */
function draw(snippet: string): DocumentFragment {
  const compiled = compileLayout(snippet)
  if (!compiled.ok) throw compiled.error
  const html = renderLayoutHtml(
    compiled.compiled,
    buildCustomActionLayoutScope({
      outputSchema: [{ id: "words", name: "Words", type: "string", description: "" }],
      value: { Words: '[{"word":"لجنة","meaning":"مجموعة من الناس"}]' },
      selection: "",
      targetCode: "ar",
      status: "done",
    }),
    { calls: { query: () => [{ value: "لجنة", show: "هيئة" }], mutation: () => "save-1" } },
  )
  const sanitized = sanitizeLayoutHtml(html)
  if (!sanitized.ok) throw new Error(sanitized.reason)
  return sanitized.fragment
}

// A line is cut at the end its direction has, so Arabic in a line that runs
// left to right loses its first words.
describe("the direction of what the snippets cut", () => {
  const [, cut] = /([^{}]+)\{[^}]*text-overflow/.exec(saveListStylesToPrepend(""))!

  it.each([
    ["a list", LIST, 3],
    ["one trigger", ONE, 1],
    ["the look alone", { ...ONE, save: false }, 1],
  ])("goes by what each part holds, in %s", (_name, input, parts) => {
    const elements = [...draw(buildNotebaseSnippet(input)).querySelectorAll(cut!)]

    expect(elements).toHaveLength(parts)
    for (const element of elements) expect(element.getAttribute("dir")).toBe("auto")
  })

  // `dir="auto"` passes over what has a `dir` of its own.
  it("goes by what was saved before, not by the words in front of it", () => {
    const line = draw(buildNotebaseSnippet(LIST)).querySelector(".rf-save-old")!
    expect(line.textContent).toBe("Saved before: هيئة")

    for (const own of line.querySelectorAll("[dir]")) own.remove()
    expect(line.textContent?.trim()).toBe("هيئة")
  })
})
