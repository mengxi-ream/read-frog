import { describe, expect, it } from "vitest"
import { chatSystemPrompt } from "../system-prompt"

const WITHOUT = chatSystemPrompt(["read_page", "list_notebases", "create_notes"])
const WITH = chatSystemPrompt(["read_page", "list_notebases", "create_notebase", "create_notes"])

describe("chatSystemPrompt", () => {
  it("is the same text for the same tools, whatever their order", () => {
    expect(chatSystemPrompt(["create_notes", "read_page", "list_notebases"])).toBe(WITHOUT)
    expect(chatSystemPrompt(["read_page"])).toBe(WITHOUT)
  })

  it("has the model create a first notebook where it can, and say how to get one where it cannot", () => {
    expect(WITH).toContain("create one first with create_notebase")
    // Named as the toolbar's dictionary names its own: the test i18n answers with the key.
    for (const key of ["name", "fieldTerm", "fieldDefinition", "fieldSentence"]) {
      expect(WITH).toContain(`"options.selectionToolbar.customActions.templates.dictionary.${key}"`)
    }
    expect(WITH).not.toContain("You cannot create a notebook")
    expect(WITHOUT).toContain("You cannot create a notebook")
    // A tool the model does not have is not named to it.
    expect(WITHOUT).not.toContain("create_notebase")
  })

  it("differs between the two in that one line only", () => {
    const [withLines, withoutLines] = [WITH, WITHOUT].map((prompt) => prompt.split("\n"))
    expect(withLines).toHaveLength(withoutLines!.length)
    expect(withLines!.filter((line, index) => line !== withoutLines![index])).toHaveLength(1)
  })
})
