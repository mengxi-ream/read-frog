import {
  PDF_READER_HANDOFF_MAX_BYTES,
  PDF_TRANSLATION_MAX_SOURCE_BYTES,
} from "@read-frog/definitions"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { base64ToBytes } from "@/utils/base64"
import { PDF_READER_HANDOFF_CHUNK_BYTES } from "@/utils/pdf-reader-handoff/read-pdf"
import { handOffThisPdf, isBrowserPdfViewer, openHandoff } from "../hand-off"
import { getPdfViewerButtonTop } from "../index"

const { sendMessageMock, readPdfMock } = vi.hoisted(() => ({
  sendMessageMock: vi.fn<(...args: any[]) => any>(),
  readPdfMock: vi.fn<(...args: any[]) => any>(),
}))

vi.mock("@/utils/message", () => ({ sendMessage: sendMessageMock }))
vi.mock("@/utils/pdf-reader-handoff/read-pdf", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/utils/pdf-reader-handoff/read-pdf")>()),
  readPdfForHandoff: readPdfMock,
}))

const PDF_URL = "https://arxiv.org/pdf/1706.03762v7"

function messagesOfType(type: string) {
  return sendMessageMock.mock.calls.filter(([name]) => name === type).map(([, data]) => data)
}

describe("isBrowserPdfViewer", () => {
  const pdfDocument = (contentType = "application/pdf") => ({ contentType }) as Document
  const topWindow = (protocol: string) => {
    const win = { location: { protocol } } as unknown as Window & { top: Window }
    win.top = win
    return win
  }

  it("is true for a PDF the browser shows in a tab over http, https or file", () => {
    for (const protocol of ["http:", "https:", "file:"]) {
      expect(isBrowserPdfViewer(pdfDocument(), topWindow(protocol))).toBe(true)
    }
  })

  it("is false for other documents, frames and schemes", () => {
    expect(isBrowserPdfViewer(pdfDocument("text/html"), topWindow("https:"))).toBe(false)

    const frame = {
      location: { protocol: "https:" },
      top: topWindow("https:"),
    } as unknown as Window
    expect(isBrowserPdfViewer(pdfDocument(), frame)).toBe(false)

    for (const protocol of ["blob:", "data:", "chrome-extension:"]) {
      expect(isBrowserPdfViewer(pdfDocument(), topWindow(protocol))).toBe(false)
    }
  })
})

describe("handOffThisPdf", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    sendMessageMock.mockImplementation(async (type: string) =>
      type === "beginPdfReaderHandoff" ? { handoffId: "handoff-1" } : undefined,
    )
  })

  it("sends the PDF to the background in chunks and returns its handoff id", async () => {
    const size = PDF_READER_HANDOFF_CHUNK_BYTES * 2 + 3
    const bytes = Uint8Array.from({ length: size }, (_, i) => i % 251)
    readPdfMock.mockResolvedValue({ ok: true, bytes, fileName: "1706.03762v7.pdf" })

    await expect(handOffThisPdf("read", PDF_URL)).resolves.toEqual({
      ok: true,
      handoffId: "handoff-1",
    })

    expect(readPdfMock).toHaveBeenCalledWith(PDF_URL, { maxBytes: PDF_READER_HANDOFF_MAX_BYTES })
    expect(messagesOfType("beginPdfReaderHandoff")).toEqual([
      { fileName: "1706.03762v7.pdf", size },
    ])
    const chunks = messagesOfType("appendPdfReaderHandoff")
    expect(chunks.map((chunk) => chunk.handoffId)).toEqual(["handoff-1", "handoff-1", "handoff-1"])
    const sent = chunks.map((chunk) => base64ToBytes(chunk.base64))
    expect(sent.map((chunk) => chunk.byteLength)).toEqual([
      PDF_READER_HANDOFF_CHUNK_BYTES,
      PDF_READER_HANDOFF_CHUNK_BYTES,
      3,
    ])
    expect(sent.at(-1)).toEqual(bytes.subarray(-3))
    expect(messagesOfType("finishPdfReaderHandoff")).toEqual([{ handoffId: "handoff-1" }])
    expect(sendMessageMock.mock.calls.at(-1)?.[0]).toBe("finishPdfReaderHandoff")
  })

  it("reads no more than PDF translation takes when the PDF is for it", async () => {
    readPdfMock.mockResolvedValue({ ok: false, reason: "too_large" })

    await expect(handOffThisPdf("translate", PDF_URL)).resolves.toEqual({
      ok: false,
      reason: "too_large",
    })
    expect(readPdfMock).toHaveBeenCalledWith(PDF_URL, {
      maxBytes: PDF_TRANSLATION_MAX_SOURCE_BYTES,
    })
    expect(sendMessageMock).not.toHaveBeenCalled()
  })

  it("passes on why the PDF couldn't be read, without telling the background", async () => {
    for (const reason of ["too_large", "not_pdf", "failed"]) {
      readPdfMock.mockResolvedValueOnce({ ok: false, reason })
      await expect(handOffThisPdf("read", PDF_URL)).resolves.toEqual({ ok: false, reason })
    }
    expect(sendMessageMock).not.toHaveBeenCalled()
  })

  it("fails when the background drops the upload", async () => {
    readPdfMock.mockResolvedValue({ ok: true, bytes: new Uint8Array(8), fileName: "a.pdf" })
    sendMessageMock.mockImplementation(async (type: string) => {
      if (type === "beginPdfReaderHandoff") return { handoffId: "handoff-1" }
      if (type === "finishPdfReaderHandoff") throw new Error("PDF upload incomplete")
      return undefined
    })

    await expect(handOffThisPdf("read", PDF_URL)).resolves.toEqual({
      ok: false,
      reason: "failed",
    })
  })

  it("leaves a local file to the background, which can read file:// URLs", async () => {
    sendMessageMock.mockResolvedValue({ ok: true, handoffId: "local-1" })

    await expect(handOffThisPdf("translate", "file:///Users/me/paper.pdf")).resolves.toEqual({
      ok: true,
      handoffId: "local-1",
    })
    expect(sendMessageMock.mock.calls).toEqual([["handOffLocalPdf", { target: "translate" }]])
    expect(readPdfMock).not.toHaveBeenCalled()
  })

  it("fails when the background can't be reached for a local file", async () => {
    sendMessageMock.mockRejectedValue(new Error("Extension context invalidated"))

    await expect(handOffThisPdf("read", "file:///Users/me/paper.pdf")).resolves.toEqual({
      ok: false,
      reason: "failed",
    })
  })
})

describe("getPdfViewerButtonTop", () => {
  it("sits 16px below Edge's shorter toolbar and Chrome's taller one", () => {
    expect(
      getPdfViewerButtonTop(
        "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/158.0.0.0 Safari/537.36 Edg/158.0.0.0",
      ),
    ).toBe(56)
    expect(
      getPdfViewerButtonTop(
        "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/157.0.0.0 Safari/537.36",
      ),
    ).toBe(72)
  })
})

describe("openHandoff", () => {
  it("sends the tab to the reader or PDF translation with the handoff id in the fragment", () => {
    const assign = vi.fn<(url: string) => void>()
    vi.stubGlobal("window", { location: { assign } })
    try {
      openHandoff("read", "handoff-1")
      openHandoff("translate", "handoff-2")
    } finally {
      vi.unstubAllGlobals()
    }
    expect(assign.mock.calls).toEqual([
      ["https://www.readfrog.app/pdf-reader/open#handoff=handoff-1"],
      ["https://www.readfrog.app/pdf-translation#handoff=handoff-2"],
    ])
  })
})
