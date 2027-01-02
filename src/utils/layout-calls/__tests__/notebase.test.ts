import { ORPCError } from "@orpc/client"
import { describe, expect, it, vi } from "vitest"
import { createNotebaseRows, findNotebaseValues } from "../notebase"

type Client = Parameters<typeof createNotebaseRows>[0]

function fakeClient(overrides: Partial<Record<keyof Client, unknown>> = {}) {
  return {
    lookup: vi.fn<(input: { values: unknown[] }) => Promise<unknown>>(async ({ values }) => ({
      items: values.map((value) => ({ value, show: `saved ${String(value)}` })),
    })),
    create: vi.fn<(input: unknown, options: unknown) => Promise<unknown>>(async () => ({})),
    createMany: vi.fn<(input: unknown, options: unknown) => Promise<unknown>>(async () => ({})),
    ...overrides,
  } as unknown as Client & Record<keyof Client, ReturnType<typeof vi.fn>>
}

const CONTEXT = { analytics: { surface: "custom_action", isGuide: false } } as const
const validation = () => new ORPCError("CELL_VALIDATION_FAILED", { status: 422 })

describe("findNotebaseValues", () => {
  it("asks for the column and the column to show only when the layout names them", async () => {
    const client = fakeClient()
    await findNotebaseValues(client, { notebaseId: "n1", values: ["cite"] })
    await findNotebaseValues(client, {
      notebaseId: "n1",
      columnId: "c1",
      values: ["cite"],
      showColumnId: "c2",
    })
    expect(client.lookup.mock.calls.map(([input]) => input)).toEqual([
      { notebaseId: "n1", values: ["cite"] },
      { notebaseId: "n1", values: ["cite"], columnId: "c1", showColumnId: "c2" },
    ])
  })

  it("asks in as many requests as the server's limit needs, and gives every note found", async () => {
    const client = fakeClient()
    const values = Array.from({ length: 205 }, (_, index) => `w${index}`)
    const found = await findNotebaseValues(client, { notebaseId: "n1", values })
    expect(
      client.lookup.mock.calls.map(([input]) => (input as { values: unknown[] }).values.length),
    ).toEqual([100, 100, 5])
    expect(found).toHaveLength(205)
    expect(found.at(-1)).toEqual({ value: "w204", show: "saved w204" })
  })
})

describe("findNotebaseValues, values the server would refuse", () => {
  // One value over the limit would fail the request for all the others.
  it("leaves out a text too long to be in a note", async () => {
    const client = fakeClient()
    const long = "x".repeat(1001)
    await expect(
      findNotebaseValues(client, { notebaseId: "n1", values: ["cite", long, 7] }),
    ).resolves.toEqual([
      { value: "cite", show: "saved cite" },
      { value: 7, show: "saved 7" },
    ])
    expect(client.lookup).toHaveBeenCalledExactlyOnceWith({ notebaseId: "n1", values: ["cite", 7] })

    client.lookup.mockClear()
    await expect(findNotebaseValues(client, { notebaseId: "n1", values: [long] })).resolves.toEqual(
      [],
    )
    expect(client.lookup).not.toHaveBeenCalled()
  })
})

describe("createNotebaseRows", () => {
  const rows = [
    { id: "id-1", cells: { c1: "cite" } },
    { id: "id-2", cells: { c1: "trust" }, origin: { kind: "web" } },
  ] as never
  const exists = () => new ORPCError("RESOURCE_ALREADY_EXISTS", { status: 409 })

  it("creates one row on its own, and several in one request", async () => {
    const client = fakeClient()
    await expect(
      createNotebaseRows(client, "n1", [{ id: "id-1", cells: { c1: "cite" } }], CONTEXT),
    ).resolves.toEqual([{ ok: true }])
    expect(client.create).toHaveBeenCalledExactlyOnceWith(
      { notebaseId: "n1", data: { id: "id-1", cells: { c1: "cite" } } },
      { context: CONTEXT },
    )

    await expect(createNotebaseRows(client, "n1", rows, CONTEXT)).resolves.toEqual([
      { ok: true },
      { ok: true },
    ])
    expect(client.createMany).toHaveBeenCalledExactlyOnceWith(
      { notebaseId: "n1", rows },
      { context: CONTEXT },
    )
    expect(client.create).toHaveBeenCalledTimes(1)
  })

  it("saves the rows the server takes when it refuses them together for a cell", async () => {
    const rowRefusal = validation()
    const client = fakeClient({
      createMany: vi.fn<() => Promise<never>>().mockRejectedValue(validation()),
      create: vi
        .fn<() => Promise<unknown>>()
        .mockResolvedValueOnce({})
        .mockRejectedValueOnce(rowRefusal),
    })
    await expect(createNotebaseRows(client, "n1", rows, CONTEXT)).resolves.toEqual([
      { ok: true },
      { ok: false, error: rowRefusal },
    ])
  })

  // A note keeps its id through every try: the server tells a second write of it.
  it("counts a note that is there already as saved: its first save went in unheard", async () => {
    const single = fakeClient({ create: vi.fn<() => Promise<never>>().mockRejectedValue(exists()) })
    await expect(
      createNotebaseRows(single, "n1", [{ id: "id-1", cells: { c1: "cite" } }], CONTEXT),
    ).resolves.toEqual([{ ok: true }])

    // Together they are refused as one: each is then tried by its own id.
    const offline = new TypeError("Failed to fetch")
    const many = fakeClient({
      createMany: vi.fn<() => Promise<never>>().mockRejectedValue(exists()),
      create: vi
        .fn<() => Promise<unknown>>()
        .mockRejectedValueOnce(exists())
        .mockResolvedValueOnce({})
        .mockRejectedValueOnce(offline),
    })
    const three = [...(rows as never[]), { id: "id-3", cells: { c1: "plane" } }] as never
    await expect(createNotebaseRows(many, "n1", three, CONTEXT)).resolves.toEqual([
      { ok: true },
      { ok: true },
      { ok: false, error: offline },
    ])
    expect(
      many.create.mock.calls.map(([input]) => (input as { data: { id: string } }).data.id),
    ).toEqual(["id-1", "id-2", "id-3"])
  })

  // A note that is there is told so whatever room is left: the limit is about new notes.
  it("tells the notes that are there from the ones the limit keeps out", async () => {
    const limit = new ORPCError("NOTE_LIMIT_EXCEEDED", { status: 403 })
    const kept = new Set(["id-1"])
    const room = { left: 1 }
    const write = (ids: string[]) => {
      if (ids.some((id) => kept.has(id))) throw exists()
      if (ids.length > room.left) throw limit
      room.left -= ids.length
      for (const id of ids) kept.add(id)
    }
    const client = fakeClient({
      createMany: vi.fn<(input: { rows: Array<{ id: string }> }) => Promise<void>>(
        async ({ rows: sent }) => write(sent.map((row) => row.id)),
      ),
      create: vi.fn<(input: { data: { id: string } }) => Promise<void>>(async ({ data }) =>
        write([data.id]),
      ),
    })
    const four = [
      ...(rows as never[]),
      { id: "id-3", cells: { c1: "plane" } },
      { id: "id-4", cells: { c1: "ideal" } },
    ] as never

    await expect(createNotebaseRows(client, "n1", four, CONTEXT)).resolves.toEqual([
      { ok: true },
      { ok: true },
      { ok: false, error: limit },
      { ok: false, error: limit },
    ])
    // The last one is not sent: the limit would only refuse it too.
    expect(client.create).toHaveBeenCalledTimes(3)
    expect([...kept]).toEqual(["id-1", "id-2"])
  })

  it("stops at the note limit: the notes after it would only be refused too", async () => {
    const limit = new ORPCError("NOTE_LIMIT_EXCEEDED", { status: 403 })
    const client = fakeClient({
      createMany: vi.fn<() => Promise<never>>().mockRejectedValue(limit),
      create: vi.fn<() => Promise<unknown>>().mockResolvedValueOnce({}).mockRejectedValue(limit),
    })
    const four = [
      ...(rows as never[]),
      { id: "id-3", cells: { c1: "plane" } },
      { id: "id-4", cells: { c1: "ideal" } },
    ] as never

    await expect(createNotebaseRows(client, "n1", four, CONTEXT)).resolves.toEqual([
      { ok: true },
      { ok: false, error: limit },
      { ok: false, error: limit },
      { ok: false, error: limit },
    ])
    expect(client.create).toHaveBeenCalledTimes(2)
  })

  it("does not try again one by one after a failure that would only repeat", async () => {
    const offline = new TypeError("Failed to fetch")
    const client = fakeClient({
      createMany: vi.fn<() => Promise<never>>().mockRejectedValue(offline),
    })
    await expect(createNotebaseRows(client, "n1", rows, CONTEXT)).resolves.toEqual([
      { ok: false, error: offline },
      { ok: false, error: offline },
    ])
    expect(client.create).not.toHaveBeenCalled()
  })
})
