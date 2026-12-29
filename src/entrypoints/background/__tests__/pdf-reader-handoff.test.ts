import type { HandoffRecords } from "../pdf-reader-handoff"
import {
  PDF_READER_HANDOFF_MAX_BYTES,
  PDF_TRANSLATION_MAX_SOURCE_BYTES,
} from "@read-frog/definitions"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { base64ToBytes, bytesToBase64 } from "@/utils/base64"
import { PDF_READER_HANDOFF_CHUNK_BYTES } from "@/utils/pdf-reader-handoff/read-pdf"

const { onMessageMock, readPdfForHandoffMock, alarmsCreateMock, dexieRows } = vi.hoisted(() => ({
  onMessageMock: vi.fn<(...args: any[]) => any>(),
  readPdfForHandoffMock: vi.fn<(...args: any[]) => any>(),
  alarmsCreateMock: vi.fn<(...args: any[]) => any>(),
  dexieRows: new Map<string, any>(),
}))

vi.mock("@/utils/message", () => ({ onMessage: onMessageMock }))
// Just what the store asks of its Dexie table.
vi.mock("@/utils/db/dexie/db", () => ({
  db: {
    pdfReaderHandoff: {
      get: async (id: string) => dexieRows.get(id),
      put: async (row: { id: string }) => dexieRows.set(row.id, row),
      update: async (id: string, changes: object) =>
        dexieRows.set(id, { ...dexieRows.get(id), ...changes }),
      delete: async (id: string) => dexieRows.delete(id),
      where: () => ({
        below: (time: number) => ({
          delete: async () => {
            for (const [id, row] of dexieRows) if (row.createdAt < time) dexieRows.delete(id)
          },
        }),
      }),
    },
  },
}))
vi.mock("@/utils/pdf-reader-handoff/read-pdf", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/utils/pdf-reader-handoff/read-pdf")>()),
  readPdfForHandoff: readPdfForHandoffMock,
}))
const { browserMock } = vi.hoisted(() => ({
  browserMock: {
    alarms: {
      create: (...args: unknown[]) => alarmsCreateMock(...args),
      onAlarm: { addListener: () => {} },
    },
  },
}))
vi.mock("#imports", () => ({ browser: browserMock }))
vi.mock("wxt/browser", () => ({ browser: browserMock }))

const { createPdfReaderHandoffStore, PDF_READER_HANDOFF_TTL_MS } =
  await import("../pdf-reader-handoff")

type StoredRecord = Parameters<HandoffRecords["put"]>[0]

function memoryRecords() {
  const rows = new Map<string, StoredRecord>()
  const records: HandoffRecords = {
    get: async (id) => rows.get(id),
    put: async (record) => rows.set(record.id, record),
    markClaimed: async (id) => {
      const row = rows.get(id)
      if (row) rows.set(id, { ...row, claimed: true })
    },
    delete: async (id) => rows.delete(id),
    deleteCreatedBefore: async (time) => {
      for (const [id, row] of rows) if (row.createdAt < time) rows.delete(id)
    },
  }
  return { rows, records }
}

const PDF_TAB = 7
const OTHER_TAB = 8

function setup({ maxBytes = 1000 } = {}) {
  const { rows, records } = memoryRecords()
  const clock = { now: 1_000_000 }
  let nextId = 0
  const saved: number[] = []
  const store = createPdfReaderHandoffStore({
    records,
    now: () => clock.now,
    randomId: () => `handoff-${++nextId}`,
    maxBytes,
    onSaved: (createdAt) => saved.push(createdAt),
  })
  return { store, rows, clock, saved }
}

const bytesOf = (...values: number[]) => Uint8Array.from(values)

async function uploaded(store: ReturnType<typeof setup>["store"], bytes = bytesOf(1, 2, 3, 4)) {
  const id = store.begin(PDF_TAB, "paper.pdf", bytes.byteLength)
  store.append(id, PDF_TAB, bytes.slice(0, 2))
  store.append(id, PDF_TAB, bytes.slice(2))
  await store.finish(id, PDF_TAB)
  return id
}

describe("PDF reader handoff store", () => {
  it("keeps an upload for its own tab, once, and forgets it after the last chunk", async () => {
    const { store, rows, saved } = setup()
    const id = await uploaded(store)

    expect(rows.get(id)).toMatchObject({ tabId: PDF_TAB, fileName: "paper.pdf", size: 4 })
    expect(saved).toHaveLength(1)

    expect(await store.claim(id, PDF_TAB)).toEqual({ fileName: "paper.pdf", size: 4 })
    expect(await store.read(id, PDF_TAB, 0)).toEqual(bytesOf(1, 2, 3, 4))
    expect(rows.has(id)).toBe(false)

    expect(await store.claim(id, PDF_TAB)).toBeNull()
  })

  it("gives a PDF to no other tab, and lets its own tab still collect it", async () => {
    const { store } = setup()
    const id = await uploaded(store)

    expect(await store.claim(id, OTHER_TAB)).toBeNull()
    await expect(store.read(id, OTHER_TAB, 0)).rejects.toThrow(/No such PDF handoff/)
    expect(await store.claim(id, PDF_TAB)).not.toBeNull()
    await expect(store.read(id, OTHER_TAB, 0)).rejects.toThrow(/No such PDF handoff/)
  })

  it("answers only the first of two claims, even when they race", async () => {
    const { store } = setup()
    const id = await uploaded(store)

    const [first, second] = await Promise.all([store.claim(id, PDF_TAB), store.claim(id, PDF_TAB)])
    expect([first, second].filter(Boolean)).toHaveLength(1)
  })

  it("serves nothing that was not claimed first", async () => {
    const { store } = setup()
    const id = await uploaded(store)
    await expect(store.read(id, PDF_TAB, 0)).rejects.toThrow(/No such PDF handoff/)
  })

  it("forgets an unclaimed PDF once it expires", async () => {
    const { store, rows, clock } = setup()
    const id = await uploaded(store)

    clock.now += PDF_READER_HANDOFF_TTL_MS + 1
    expect(await store.claim(id, PDF_TAB)).toBeNull()

    await store.prune()
    expect(rows.has(id)).toBe(false)
  })

  it("keeps a PDF until it expires", async () => {
    const { store, clock } = setup()
    const id = await uploaded(store)

    clock.now += PDF_READER_HANDOFF_TTL_MS - 1
    await store.prune()
    expect(await store.claim(id, PDF_TAB)).not.toBeNull()
  })

  it("serves a large PDF in chunks", async () => {
    const size = PDF_READER_HANDOFF_CHUNK_BYTES * 2 + 5
    const { store, rows } = setup({ maxBytes: size })
    const bytes = Uint8Array.from({ length: size }, (_, index) => index % 251)
    const id = store.begin(PDF_TAB, "big.pdf", size)
    store.append(id, PDF_TAB, bytes)
    await store.finish(id, PDF_TAB)
    await store.claim(id, PDF_TAB)

    const first = await store.read(id, PDF_TAB, 0)
    const second = await store.read(id, PDF_TAB, PDF_READER_HANDOFF_CHUNK_BYTES)
    expect(rows.has(id)).toBe(true)
    const last = await store.read(id, PDF_TAB, PDF_READER_HANDOFF_CHUNK_BYTES * 2)
    expect([first.byteLength, second.byteLength, last.byteLength]).toEqual([
      PDF_READER_HANDOFF_CHUNK_BYTES,
      PDF_READER_HANDOFF_CHUNK_BYTES,
      5,
    ])
    expect(last).toEqual(bytes.subarray(PDF_READER_HANDOFF_CHUNK_BYTES * 2))
    expect(rows.has(id)).toBe(false)
  })

  it("turns down sizes over the limit and uploads that run past what they announced", async () => {
    const { store } = setup({ maxBytes: 4 })
    expect(() => store.begin(PDF_TAB, "a.pdf", 5)).toThrow(/size out of range/)
    expect(() => store.begin(PDF_TAB, "a.pdf", 0)).toThrow(/size out of range/)

    const id = store.begin(PDF_TAB, "a.pdf", 3)
    expect(() => store.append(id, PDF_TAB, bytesOf(1, 2, 3, 4))).toThrow(/longer than announced/)
    await expect(store.finish(id, PDF_TAB)).rejects.toThrow(/No such PDF upload/)
  })

  it("stores nothing for an incomplete upload or one from another tab", async () => {
    const { store, rows } = setup()
    const id = store.begin(PDF_TAB, "a.pdf", 4)
    expect(() => store.append(id, OTHER_TAB, bytesOf(1))).toThrow(/No such PDF upload/)
    store.append(id, PDF_TAB, bytesOf(1, 2))
    await expect(store.finish(id, PDF_TAB)).rejects.toThrow(/incomplete/)
    expect(rows.size).toBe(0)
  })
})

describe("setupPdfReaderHandoff", () => {
  type Handler = (message: { data?: unknown; sender: unknown }) => Promise<unknown>

  beforeEach(() => {
    onMessageMock.mockReset()
    readPdfForHandoffMock.mockReset()
  })

  async function handlers() {
    const { setupPdfReaderHandoff } = await import("../pdf-reader-handoff")
    vi.spyOn(globalThis.crypto, "randomUUID").mockReturnValue("0-0-0-0-0")
    setupPdfReaderHandoff()
    return (type: string) => onMessageMock.mock.calls.find(([name]) => name === type)![1] as Handler
  }

  it("reads a local PDF only from the file its tab's top frame shows", async () => {
    const handler = await handlers()
    const handOff = handler("handOffLocalPdf")

    const read = { target: "read" }
    expect(
      await handOff({
        data: read,
        sender: { tab: { id: PDF_TAB }, frameId: 3, url: "file:///a.pdf" },
      }),
    ).toEqual({ ok: false, reason: "failed" })
    expect(
      await handOff({
        data: read,
        sender: { tab: { id: PDF_TAB }, frameId: 0, url: "https://a.com/a.pdf" },
      }),
    ).toEqual({ ok: false, reason: "failed" })
    expect(readPdfForHandoffMock).not.toHaveBeenCalled()

    readPdfForHandoffMock.mockResolvedValue({ ok: false, reason: "not_pdf" })
    expect(
      await handOff({
        data: read,
        sender: { tab: { id: PDF_TAB }, frameId: 0, url: "file:///a.pdf" },
      }),
    ).toEqual({ ok: false, reason: "not_pdf" })
    expect(readPdfForHandoffMock).toHaveBeenCalledWith("file:///a.pdf", {
      maxBytes: PDF_READER_HANDOFF_MAX_BYTES,
    })
  })

  it("reads a local PDF for PDF translation no further than translation takes", async () => {
    const handler = await handlers()
    readPdfForHandoffMock.mockResolvedValue({ ok: false, reason: "too_large" })

    expect(
      await handler("handOffLocalPdf")({
        data: { target: "translate" },
        sender: { tab: { id: PDF_TAB }, frameId: 0, url: "file:///big.pdf" },
      }),
    ).toEqual({ ok: false, reason: "too_large" })
    expect(readPdfForHandoffMock).toHaveBeenCalledWith("file:///big.pdf", {
      maxBytes: PDF_TRANSLATION_MAX_SOURCE_BYTES,
    })
  })

  it("turns down messages that come from no tab", async () => {
    const handler = await handlers()
    expect(() =>
      handler("beginPdfReaderHandoff")({ data: { fileName: "a.pdf", size: 1 }, sender: {} }),
    ).toThrow(/come from tabs/)
  })

  it("carries a PDF as base64 from the viewer's tab to the reader in that tab, once", async () => {
    dexieRows.clear()
    const handler = await handlers()
    const sender = { tab: { id: PDF_TAB } }
    const bytes = bytesOf(37, 80, 68, 70, 45)

    const { handoffId } = (await handler("beginPdfReaderHandoff")({
      data: { fileName: "a.pdf", size: bytes.byteLength },
      sender,
    })) as { handoffId: string }
    await handler("appendPdfReaderHandoff")({
      data: { handoffId, base64: bytesToBase64(bytes) },
      sender,
    })
    await handler("finishPdfReaderHandoff")({ data: { handoffId }, sender })
    expect(alarmsCreateMock).toHaveBeenCalledWith("pdf-reader-handoff-expiry", {
      when: expect.any(Number),
    })

    const claim = handler("claimPdfReaderHandoff")
    expect(await claim({ data: { handoffId }, sender: { tab: { id: OTHER_TAB } } })).toEqual({
      ok: false,
    })
    expect(await claim({ data: { handoffId }, sender })).toEqual({
      ok: true,
      fileName: "a.pdf",
      size: bytes.byteLength,
    })
    expect(await claim({ data: { handoffId }, sender })).toEqual({ ok: false })

    const { base64 } = (await handler("readPdfReaderHandoff")({
      data: { handoffId, offset: 0 },
      sender,
    })) as { base64: string }
    expect(base64ToBytes(base64)).toEqual(bytes)
    expect(dexieRows.size).toBe(0)
  })
})
