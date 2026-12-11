import type { SelectionToolbarCustomAction } from "@/types/config/selection-toolbar"
import { describe, expect, it } from "vitest"
import {
  applyNoteEdits,
  getEditableNoteFields,
  getSavedNoteFields,
  isCardDataValue,
  noteValueToText,
} from "../note-edit"

function createAction(
  overrides: Partial<SelectionToolbarCustomAction> = {},
): SelectionToolbarCustomAction {
  return {
    id: "action",
    name: "Dictionary",
    enabled: true,
    icon: "tabler:book-2",
    providerId: "provider",
    systemPrompt: "",
    prompt: "",
    outputSchema: [
      { id: "term", name: "Term", type: "string", description: "" },
      { id: "sentence", name: "Sentence", type: "string", description: "" },
      { id: "term-in-sentence", name: "Term in Sentence", type: "string", description: "" },
      { id: "difficulty", name: "Difficulty", type: "number", description: "" },
    ],
    ...overrides,
  }
}

const connectedAccount = { id: "account", name: "Reader", email: "reader@example.com" }

describe("getSavedNoteFields", () => {
  it("is every field when the save will create the Notebase", () => {
    expect(getSavedNoteFields(createAction())).toEqual([
      { name: "Term", label: "Term", type: "string" },
      { name: "Sentence", label: "Sentence", type: "string" },
      { name: "Term in Sentence", label: "Term in Sentence", type: "string" },
      { name: "Difficulty", label: "Difficulty", type: "number" },
    ])
  })

  it("is the connected Notebase's mapped fields, named by their columns, in the action's order", () => {
    const action = createAction({
      notebaseConnection: {
        notebaseId: "notebase",
        notebaseNameSnapshot: "Japanese",
        connectedAccount,
        mappings: [
          {
            id: "m1",
            localFieldId: "sentence",
            notebaseColumnId: "c1",
            notebaseColumnNameSnapshot: "例文",
          },
          {
            id: "m2",
            localFieldId: "term",
            notebaseColumnId: "c2",
            notebaseColumnNameSnapshot: "単語",
          },
        ],
        skippedFieldIds: ["difficulty"],
      },
    })

    expect(getSavedNoteFields(action)).toEqual([
      { name: "Term", label: "単語", type: "string" },
      { name: "Sentence", label: "例文", type: "string" },
    ])
  })
})

describe("isCardDataValue", () => {
  it("is a JSON array or object written into a string", () => {
    expect(isCardDataValue('[{"text":"桜"}]')).toBe(true)
    expect(isCardDataValue(' {"a": 1} ')).toBe(true)
    expect(isCardDataValue("[]")).toBe(true)
  })

  it("is not text, even text in brackets", () => {
    expect(isCardDataValue("【桜】が咲いた")).toBe(false)
    expect(isCardDataValue("[1] a footnote")).toBe(false)
    expect(isCardDataValue("42")).toBe(false)
    expect(isCardDataValue(42)).toBe(false)
    expect(isCardDataValue(null)).toBe(false)
  })
})

describe("getEditableNoteFields", () => {
  it("leaves out the fields whose value is card data", () => {
    const fields = getSavedNoteFields(createAction())
    const note = {
      Term: "桜",
      Sentence: "桜（さくら）が咲いた。",
      "Term in Sentence": '[{"text":"桜"}]',
      Difficulty: 2,
    }

    expect(getEditableNoteFields(fields, note).map((field) => field.name)).toEqual([
      "Term",
      "Sentence",
      "Difficulty",
    ])
  })

  it("leaves out the fields holding the selection", () => {
    const fields = getSavedNoteFields(
      createAction({
        outputSchema: [
          {
            id: "original",
            name: "Original",
            type: "string",
            description: "",
            source: "selection",
          },
          { id: "revised", name: "Revised", type: "string", description: "" },
        ],
      }),
    )

    expect(
      getEditableNoteFields(fields, { Original: "I goes.", Revised: "I go." }).map(
        (field) => field.name,
      ),
    ).toEqual(["Revised"])
  })
})

describe("noteValueToText", () => {
  it("shows a missing value as empty and a number as its digits", () => {
    expect(noteValueToText(null)).toBe("")
    expect(noteValueToText(undefined)).toBe("")
    expect(noteValueToText(3)).toBe("3")
    expect(noteValueToText("text")).toBe("text")
  })
})

describe("applyNoteEdits", () => {
  const fields = getSavedNoteFields(createAction())
  const note = {
    Term: "桜",
    Sentence: "桜（さくら）が咲いた。",
    "Term in Sentence": '[{"text":"桜"}]',
    Difficulty: 2,
  }

  it("is the note as it was without edits", () => {
    expect(applyNoteEdits(note, undefined, fields)).toEqual({
      values: note,
      edited: false,
      invalidFieldNames: [],
    })
  })

  it("puts the reader's text in place of the answer's", () => {
    const result = applyNoteEdits(note, { Sentence: "桜が咲いた。" }, fields)

    expect(result.values).toEqual({ ...note, Sentence: "桜が咲いた。" })
    expect(result.edited).toBe(true)
  })

  it("keeps line breaks as typed", () => {
    const result = applyNoteEdits(note, { Sentence: "桜が\n咲いた。" }, fields)

    expect(result.values.Sentence).toBe("桜が\n咲いた。")
  })

  it("is not an edit when the text reads as the value did", () => {
    const result = applyNoteEdits(note, { Term: "桜", Difficulty: "2" }, fields)

    expect(result).toEqual({ values: note, edited: false, invalidFieldNames: [] })
  })

  it("reads a number field's text as a number, and an empty one as no value", () => {
    expect(applyNoteEdits(note, { Difficulty: " 3 " }, fields).values.Difficulty).toBe(3)
    expect(applyNoteEdits(note, { Difficulty: "" }, fields).values.Difficulty).toBeNull()
  })

  it("names a number field whose text is not a number, and keeps its value", () => {
    const result = applyNoteEdits(note, { Difficulty: "hard" }, fields)

    expect(result.invalidFieldNames).toEqual(["Difficulty"])
    expect(result.values.Difficulty).toBe(2)
    expect(result.edited).toBe(false)
  })

  it("ignores edits to fields the save does not write", () => {
    const result = applyNoteEdits(note, { Unknown: "x" }, fields)

    expect(result).toEqual({ values: note, edited: false, invalidFieldNames: [] })
  })
})
