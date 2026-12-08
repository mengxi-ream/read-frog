import { describe, expect, it } from "vitest"
import {
  createSelectionSession,
  findRecordedSelection,
  getSelectionReadAloudSource,
} from "../atoms"

const PARAGRAPH = "Ask anyone in Amsterdam what makes a brown café special: gezellig."

describe("getSelectionReadAloudSource", () => {
  it("knows a page selection's paragraph", () => {
    const session = createSelectionSession(
      { text: "gezellig", ranges: [] },
      { text: PARAGRAPH, paragraphs: [PARAGRAPH] },
      null,
    )!

    expect(getSelectionReadAloudSource(session)).toEqual({
      key: `selection:${session.id}`,
      text: "gezellig",
      origin: { paragraph: PARAGRAPH },
    })
  })

  it("says text from another frame, such as the ebook reader's book, is not the page's text", () => {
    const session = createSelectionSession(
      { text: "Oui", ranges: [], anchor: { x: 10, y: 20 }, fromOtherFrame: true },
      { text: "— Oui, monsieur.", paragraphs: ["— Oui, monsieur."] },
      null,
    )!

    expect(getSelectionReadAloudSource(session).origin).toEqual({
      paragraph: "— Oui, monsieur.",
      pageLanguage: null,
    })
  })
})

describe("findRecordedSelection", () => {
  it("finds the toolbar's selection when the text is its text, however it is spaced", () => {
    const recorded = createSelectionSession(
      { text: "brown  café", ranges: [] },
      { text: PARAGRAPH, paragraphs: [PARAGRAPH] },
      null,
    )

    expect(findRecordedSelection(recorded, "brown café\n")).toBe(recorded)
    expect(findRecordedSelection(recorded, "brown")).toBeNull()
    expect(findRecordedSelection(null, "brown café")).toBeNull()
  })
})
