import { beforeEach, describe, expect, it, vi } from "vitest"
import { argumentsPreview, cellText, previewCall } from "../call-preview"

const mocks = vi.hoisted(() => ({
  getSchema: vi.fn<(input: { id: string }) => Promise<unknown>>(),
  getNote: vi.fn<(input: { id: string }) => Promise<unknown>>(),
  getCard: vi.fn<(input: { id: string }) => Promise<unknown>>(),
}))

vi.mock("@/utils/orpc/background-client", () => ({
  backgroundOrpcClient: {
    notebase: { getSchema: mocks.getSchema },
    notebaseRow: { get: mocks.getNote },
    card: { get: mocks.getCard },
  },
}))

const WORDS = {
  id: "nb1",
  name: "Words",
  notebaseColumns: [
    { id: "f_def", name: "Definition", isPrimary: false, position: 1, config: {} },
    { id: "f_term", name: "Term", isPrimary: true, position: 0, config: {} },
  ],
}

const note = (id: string, term: string, definition = "") => ({
  id,
  notebaseId: "nb1",
  cells: { f_term: term, f_def: definition },
})

const NOTES = new Map(
  [
    note("n1", "ephemeral", "lasting a very short time"),
    note("n2", "{{c1::frog::animal}}"),
    note("n3", "toad"),
    note("n4", "newt"),
    note("n5", "salamander"),
    note("n6", "axolotl"),
    note("n7", "tadpole"),
  ].map((row) => [row.id, row]),
)

beforeEach(() => {
  mocks.getSchema.mockReset().mockResolvedValue(WORDS)
  mocks.getNote.mockReset().mockImplementation(async ({ id }) => {
    const row = NOTES.get(id)
    if (!row) throw new Error("NOTE_NOT_FOUND")
    return row
  })
  mocks.getCard.mockReset().mockResolvedValue({ id: "c1", notebaseRowId: "n1" })
})

const signal = new AbortController().signal

describe("cellText", () => {
  it("shows a cloze's answer, not its markup", () => {
    expect(cellText("A {{c1::frog::animal}} and a {{c2::toad}}")).toBe("A frog and a toad")
  })

  it("shows a list as a line, and nothing for an empty cell", () => {
    expect(cellText(["noun", "verb"])).toBe("noun, verb")
    expect(cellText(null)).toBe("")
  })
})

describe("previewCall", () => {
  it("lists the notes a deletion acts on as their notebook shows them, and how many more", async () => {
    const preview = await previewCall(
      "delete_notes",
      { ids: ["n1", "n2", "n3", "n4", "n5", "n6", "n7"] },
      signal,
    )
    expect(preview).toEqual({
      notebase: "Words",
      notes: [
        { term: "ephemeral", detail: "lasting a very short time" },
        { term: "frog" },
        { term: "toad" },
        { term: "newt" },
        { term: "salamander" },
      ],
      more: 2,
    })
    // Each notebook is read once.
    expect(mocks.getSchema).toHaveBeenCalledTimes(1)
  })

  it("shows what a change makes of each field it changes", async () => {
    const preview = await previewCall(
      "update_notes",
      {
        notebaseId: "nb1",
        rows: [
          {
            id: "n1",
            data: {
              cells: { f_term: "ephemeral", f_def: "short-lived" },
              expectedUpdatedAt: "2026-12-14T00:00:00Z",
            },
          },
        ],
      },
      signal,
    )
    expect(preview).toEqual({
      notebase: "Words",
      changes: [
        {
          term: "ephemeral",
          field: "Definition",
          before: "lasting a very short time",
          after: "short-lived",
        },
      ],
    })
  })

  describe("for a change the note's line does not show", () => {
    const LONG = `${"word ".repeat(40)}end`
    const NOTE = {
      id: "n9",
      notebaseId: "nb1",
      cells: {
        f_term: "{{c1::frog::animal}} and {{c2::toad}}",
        f_def: LONG,
        f_image: { src: "rf://media/a1", description: "a frog", clozes: [] },
      },
    }
    const change = async (cells: Record<string, unknown>) =>
      await previewCall(
        "update_notes",
        { notebaseId: "nb1", rows: [{ id: "n9", data: { cells } }] },
        signal,
      )

    beforeEach(() => {
      mocks.getNote.mockResolvedValue(NOTE)
    })

    it("shows a cloze's markup when only its number or hint changes", async () => {
      const renumbered = await change({ f_term: "{{c2::frog::animal}} and {{c2::toad}}" })
      expect(renumbered.changes).toEqual([
        {
          term: "frog and toad",
          field: "Term",
          before: "{{c1::frog::animal}} and {{c2::toad}}",
          after: "{{c2::frog::animal}} and {{c2::toad}}",
        },
      ])
      const hinted = await change({ f_term: "{{c1::frog::amphibian}} and {{c2::toad}}" })
      expect(hinted.changes).toMatchObject([{ after: "{{c1::frog::amphibian}} and {{c2::toad}}" }])
    })

    it("shows a cloze's markup when the text changes with it", async () => {
      // The c2 cloze goes, and its card with it: its text alone reads "toad" to "newt".
      const removed = await change({ f_term: "{{c1::frog::animal}} and newt" })
      expect(removed.changes).toMatchObject([
        {
          before: "{{c1::frog::animal}} and {{c2::toad}}",
          after: "{{c1::frog::animal}} and newt",
        },
      ])
      // A value that never had markup shows it once it has.
      const plain = await change({ f_def: "a {{c1::small}} frog" })
      expect(plain.changes).toMatchObject([{ after: "a {{c1::small}} frog" }])
    })

    it("shows media put in place of other media, the description changed with it", async () => {
      const preview = await change({
        f_image: { src: "rf://media/b2", description: "a toad", clozes: [] },
      })
      expect(preview.changes).toHaveLength(1)
      expect(preview.changes![0]!.before).toContain("rf://media/a1")
      expect(preview.changes![0]!.after).toContain("rf://media/b2")
      expect(preview.changes![0]!.after).toContain("a toad")
    })

    it("shows where a long value changes past what a row holds, and marks what it leaves out", async () => {
      const preview = await change({ f_def: `${"word ".repeat(40)}END` })
      const [row] = preview.changes!
      expect(row!.before.startsWith("…")).toBe(true)
      expect(row!.before.endsWith("word end")).toBe(true)
      expect(row!.after.endsWith("word END")).toBe(true)
      // A value cut at the row's end says so.
      const shortened = await change({ f_def: "short" })
      expect(shortened.changes![0]!.before.endsWith("…")).toBe(true)
      expect(shortened.changes![0]!.after).toBe("short")
    })

    it("shows where the lines of a value break, when only that changes", async () => {
      const preview = await change({ f_def: LONG.replace("word end", "word\nend") })
      expect(preview.changes).toHaveLength(1)
      expect(preview.changes![0]!.after).toContain("\\n")
    })

    it("shows media put in place of media with the same description", async () => {
      const preview = await change({
        f_image: { src: "rf://media/b2", description: "a frog", clozes: [] },
      })
      expect(preview.changes).toHaveLength(1)
      expect(preview.changes![0]!.after).toContain("rf://media/b2")
    })

    it("leaves out the fields the call leaves as they are, and names the note when that is all of them", async () => {
      const preview = await change({
        f_term: NOTE.cells.f_term,
        f_image: { clozes: [], description: "a frog", src: "rf://media/a1" },
        f_missing: "",
      })
      expect(preview).toEqual({
        notebase: "Words",
        notes: [{ term: "frog and toad", detail: expect.any(String) }],
      })
    })
  })

  it("shows the notes a save would add", async () => {
    const preview = await previewCall(
      "create_notes",
      {
        notebaseId: "nb1",
        rows: [{ cells: { f_term: "goliath frog", f_def: "the largest frog" } }],
      },
      signal,
    )
    expect(preview).toEqual({
      notebase: "Words",
      notes: [{ term: "goliath frog", detail: "the largest frog" }],
    })
  })

  it("shows the note a call on one card acts on, and the call's other arguments", async () => {
    const preview = await previewCall("set_card_buried", { cardId: "c1", enabled: true }, signal)
    expect(mocks.getCard).toHaveBeenCalledWith({ id: "c1" }, { signal })
    expect(preview).toMatchObject({ notes: [{ term: "ephemeral" }] })
    expect(await previewCall("record_review", { cardId: "c1", rating: "hard" }, signal)).toEqual({
      notebase: "Words",
      notes: [{ term: "ephemeral", detail: "lasting a very short time" }],
      args: [{ name: "rating", value: "hard" }],
    })
  })

  it("shows a call by its arguments when its notes cannot be read, or its tool is not known", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {})
    expect(await previewCall("delete_notes", { ids: ["gone"] }, signal)).toEqual(
      argumentsPreview({ ids: ["gone"] }),
    )
    expect(await previewCall("merge_notebases", { from: "nb1", into: "nb2" }, signal)).toEqual({
      args: [
        { name: "from", value: "nb1" },
        { name: "into", value: "nb2" },
      ],
    })
  })
})
