import type { PdfReaderHandoffSource } from "./pdf-reader-handoff"
import {
  EBOOK_BRIDGE_PAGE_SOURCE,
  PDF_READER_HANDOFF_PROTOCOL_VERSION,
  PDF_READER_HANDOFF_REQUEST_TYPE,
  pdfReaderHandoffExtensionMessageSchema,
} from "@read-frog/definitions"
import { describe, expect, it, vi } from "vitest"
import { answerPdfReaderHandoffRequest, parsePdfReaderHandoffRequest } from "./pdf-reader-handoff"

const pageWindow = {}

function requestData(overrides: Record<string, unknown> = {}) {
  return {
    source: EBOOK_BRIDGE_PAGE_SOURCE,
    protocolVersion: PDF_READER_HANDOFF_PROTOCOL_VERSION,
    type: PDF_READER_HANDOFF_REQUEST_TYPE,
    data: { requestId: "request-1", handoffId: "handoff-1" },
    ...overrides,
  }
}

const request = {
  source: EBOOK_BRIDGE_PAGE_SOURCE,
  protocolVersion: PDF_READER_HANDOFF_PROTOCOL_VERSION,
  type: PDF_READER_HANDOFF_REQUEST_TYPE,
  data: { requestId: "request-1", handoffId: "handoff-1" },
} as const

/** A background holding `bytes`, handing them out `chunkSize` at a time. */
function sourceOf(
  bytes: Uint8Array,
  { chunkSize = bytes.length, fileName = "paper.pdf" } = {},
): PdfReaderHandoffSource {
  return {
    claim: vi.fn<PdfReaderHandoffSource["claim"]>(async () => ({
      ok: true,
      fileName,
      size: bytes.length,
    })),
    read: vi.fn<PdfReaderHandoffSource["read"]>(async (_id, offset) =>
      bytes.slice(offset, offset + chunkSize),
    ),
  }
}

describe("parsePdfReaderHandoffRequest", () => {
  it("reads a request from the page itself", () => {
    expect(
      parsePdfReaderHandoffRequest({ source: pageWindow, data: requestData() }, pageWindow),
    ).toEqual(request)
  })

  it("ignores messages from another window", () => {
    expect(parsePdfReaderHandoffRequest({ source: {}, data: requestData() }, pageWindow)).toBeNull()
  })

  it("ignores other messages and malformed requests", () => {
    for (const data of [
      { source: "read-frog-page", type: "getPinState" },
      requestData({ source: "read-frog-ext" }),
      requestData({ data: { requestId: "request-1" } }),
      requestData({ data: { requestId: "", handoffId: "handoff-1" } }),
      requestData({ protocolVersion: 0 }),
      null,
      "pdfReaderHandoffRequest",
    ]) {
      expect(parsePdfReaderHandoffRequest({ source: pageWindow, data }, pageWindow)).toBeNull()
    }
  })

  it("ignores a newer protocol version", () => {
    expect(
      parsePdfReaderHandoffRequest(
        {
          source: pageWindow,
          data: requestData({ protocolVersion: PDF_READER_HANDOFF_PROTOCOL_VERSION + 1 }),
        },
        pageWindow,
      ),
    ).toBeNull()
  })
})

describe("answerPdfReaderHandoffRequest", () => {
  it("puts the chunks back together and posts the buffer as a transferable", async () => {
    const pdf = Uint8Array.from({ length: 10 }, (_, i) => i + 1)
    const source = sourceOf(pdf, { chunkSize: 4 })

    const { message, transfer } = await answerPdfReaderHandoffRequest(request, source)

    expect(pdfReaderHandoffExtensionMessageSchema.safeParse(message).success).toBe(true)
    expect(message).toMatchObject({
      source: "read-frog-ext",
      protocolVersion: PDF_READER_HANDOFF_PROTOCOL_VERSION,
      type: "pdfReaderHandoffFile",
      data: { requestId: "request-1", handoffId: "handoff-1", fileName: "paper.pdf" },
    })
    if (message.type !== "pdfReaderHandoffFile") throw new Error("expected the file")
    expect([...new Uint8Array(message.data.bytes)]).toEqual([...pdf])
    expect(transfer).toEqual([message.data.bytes])
    expect(source.claim).toHaveBeenCalledWith("handoff-1")
    expect(vi.mocked(source.read).mock.calls.map(([, offset]) => offset)).toEqual([0, 4, 8])
  })

  it("answers not_found when this tab has no such PDF", async () => {
    const source: PdfReaderHandoffSource = {
      claim: vi.fn<PdfReaderHandoffSource["claim"]>(async () => ({ ok: false })),
      read: vi.fn<PdfReaderHandoffSource["read"]>(),
    }

    const { message, transfer } = await answerPdfReaderHandoffRequest(request, source)

    expect(message).toEqual({
      source: "read-frog-ext",
      protocolVersion: PDF_READER_HANDOFF_PROTOCOL_VERSION,
      type: "pdfReaderHandoffError",
      data: { requestId: "request-1", handoffId: "handoff-1", code: "not_found" },
    })
    expect(transfer).toEqual([])
    expect(source.read).not.toHaveBeenCalled()
  })

  it("answers failed when the background fails", async () => {
    const source = sourceOf(new Uint8Array(8))
    vi.mocked(source.read).mockRejectedValueOnce(new Error("worker restarted"))

    const { message } = await answerPdfReaderHandoffRequest(request, source)

    expect(message).toMatchObject({ type: "pdfReaderHandoffError", data: { code: "failed" } })
  })

  it("answers failed instead of waiting forever on an empty chunk", async () => {
    const source = sourceOf(new Uint8Array(8))
    vi.mocked(source.read).mockResolvedValue(new Uint8Array(0))

    const { message } = await answerPdfReaderHandoffRequest(request, source)

    expect(message).toMatchObject({ type: "pdfReaderHandoffError", data: { code: "failed" } })
    expect(source.read).toHaveBeenCalledTimes(1)
  })

  it("answers failed when the chunks run past the announced size", async () => {
    const source = sourceOf(new Uint8Array(8))
    vi.mocked(source.read).mockResolvedValue(new Uint8Array(9))

    const { message } = await answerPdfReaderHandoffRequest(request, source)

    expect(message).toMatchObject({ type: "pdfReaderHandoffError", data: { code: "failed" } })
  })
})
