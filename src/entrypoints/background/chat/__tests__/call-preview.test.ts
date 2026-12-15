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

  it("shows the note a call on one card acts on", async () => {
    const preview = await previewCall("set_card_buried", { cardId: "c1", enabled: true }, signal)
    expect(mocks.getCard).toHaveBeenCalledWith({ id: "c1" }, { signal })
    expect(preview).toMatchObject({ notes: [{ term: "ephemeral" }] })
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
