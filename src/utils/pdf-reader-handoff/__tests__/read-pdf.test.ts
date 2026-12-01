import { Buffer } from "node:buffer"
import { describe, expect, it, vi } from "vitest"
import { getPdfFileName, looksLikePdf, readPdfForHandoff } from "../read-pdf"

const PDF_HEADER = new TextEncoder().encode("%PDF-1.7\n")

function pdfBytes(size: number) {
  const bytes = new Uint8Array(size)
  bytes.set(PDF_HEADER)
  return bytes
}

/** A body that hands out `chunks` one read at a time, and records whether it was cancelled. */
function streamOf(chunks: Uint8Array[]) {
  const state = { pulled: 0, cancelled: false }
  const stream = new ReadableStream<Uint8Array>(
    {
      pull(controller) {
        const chunk = chunks[state.pulled++]
        if (chunk) controller.enqueue(chunk)
        else controller.close()
      },
      cancel() {
        state.cancelled = true
      },
      // Pulled only when read, so `pulled` counts reads.
    },
    { highWaterMark: 0 },
  )
  return { stream, state }
}

function fetchReturning(response: Response) {
  return vi.fn<typeof fetch>().mockResolvedValue(response)
}

describe("getPdfFileName", () => {
  const url = "https://example.com/papers/attention%20is%20all.pdf?download=1"

  it("prefers filename* over filename", () => {
    expect(
      getPdfFileName(
        `inline; filename="fallback.pdf"; filename*=UTF-8''%E6%AE%8B%E5%B7%AE%E7%BD%91%E7%BB%9C.pdf`,
        url,
      ),
    ).toBe("残差网络.pdf")
  })

  it("reads a quoted or bare filename", () => {
    expect(getPdfFileName('attachment; filename="report \\"final\\".pdf"', url)).toBe(
      'report "final".pdf',
    )
    expect(getPdfFileName("inline; filename=report.pdf", url)).toBe("report.pdf")
  })

  it("reads UTF-8 written straight into filename", () => {
    // One character per byte, as fetch's Headers give it. Not TextEncoder: vitest.setup.ts
    // replaces it with one that doesn't write UTF-8.
    const latin1 = Buffer.from("论文.pdf", "utf8").toString("latin1")
    expect(getPdfFileName(`inline; filename="${latin1}"`, url)).toBe("论文.pdf")
  })

  it("reads an ISO-8859-1 filename*", () => {
    expect(getPdfFileName("inline; filename*=iso-8859-1'en'r%E9sum%E9.pdf", url)).toBe("résumé.pdf")
  })

  it("falls back to the URL's last path segment, decoded", () => {
    expect(getPdfFileName(null, url)).toBe("attention is all.pdf")
    expect(getPdfFileName("inline", url)).toBe("attention is all.pdf")
  })

  it("falls back to document.pdf without a usable name", () => {
    expect(getPdfFileName(null, "https://example.com/")).toBe("document.pdf")
    expect(getPdfFileName('inline; filename=""', "https://example.com/view/")).toBe("document.pdf")
  })

  it("keeps the last segment of a name with folders and drops control characters", () => {
    expect(getPdfFileName('inline; filename="../../etc/pa\u0007per.pdf"', url)).toBe("paper.pdf")
  })

  it("adds .pdf when the name lacks it, and keeps an upper-case one", () => {
    expect(getPdfFileName(null, "https://arxiv.org/pdf/1706.03762v7")).toBe("1706.03762v7.pdf")
    expect(getPdfFileName(null, "https://example.com/SCAN.PDF")).toBe("SCAN.PDF")
  })

  it("keeps the name within 255 characters, extension included, without splitting a character", () => {
    const long = getPdfFileName(null, `https://example.com/${"論".repeat(300)}.pdf`)
    expect(long).toHaveLength(255)
    expect(long.endsWith("論.pdf")).toBe(true)

    const emoji = getPdfFileName(null, `https://example.com/${"😀".repeat(200)}`)
    expect(emoji.length).toBeLessThanOrEqual(255)
    expect(emoji.endsWith("😀.pdf")).toBe(true)
  })
})

describe("looksLikePdf", () => {
  it("finds the header at the start or after junk within the first 1024 bytes", () => {
    expect(looksLikePdf(pdfBytes(10))).toBe(true)
    const late = new Uint8Array(2000)
    late.set(PDF_HEADER, 1019)
    expect(looksLikePdf(late)).toBe(true)
  })

  it("rejects a header past the first 1024 bytes, or none", () => {
    const tooLate = new Uint8Array(2000)
    tooLate.set(PDF_HEADER, 1020)
    expect(looksLikePdf(tooLate)).toBe(false)
    expect(looksLikePdf(new TextEncoder().encode("<html>Please log in</html>"))).toBe(false)
    expect(looksLikePdf(new Uint8Array())).toBe(false)
  })
})

describe("readPdfForHandoff", () => {
  it("reads the PDF with the site's cookies and names it", async () => {
    const fetchImpl = fetchReturning(
      new Response(pdfBytes(64), {
        headers: { "content-disposition": 'inline; filename="paper.pdf"' },
      }),
    )

    const result = await readPdfForHandoff("https://example.com/a.pdf", { fetchImpl })

    expect(fetchImpl).toHaveBeenCalledWith("https://example.com/a.pdf", { credentials: "include" })
    expect(result).toEqual({ ok: true, bytes: pdfBytes(64), fileName: "paper.pdf" })
  })

  it("reads a body of exactly the limit", async () => {
    const { stream } = streamOf([pdfBytes(60), new Uint8Array(40)])
    const result = await readPdfForHandoff("https://example.com/a.pdf", {
      fetchImpl: fetchReturning(new Response(stream)),
      maxBytes: 100,
    })
    expect(result.ok && result.bytes.byteLength).toBe(100)
  })

  it("turns down a declared length over the limit without reading the body", async () => {
    const { stream, state } = streamOf([pdfBytes(10)])
    const result = await readPdfForHandoff("https://example.com/a.pdf", {
      fetchImpl: fetchReturning(new Response(stream, { headers: { "content-length": "101" } })),
      maxBytes: 100,
    })
    expect(result).toEqual({ ok: false, reason: "too_large" })
    expect(state.pulled).toBe(0)
    expect(state.cancelled).toBe(true)
  })

  it("stops reading as soon as an undeclared body passes the limit", async () => {
    const chunks = [pdfBytes(60), new Uint8Array(60), new Uint8Array(60), new Uint8Array(60)]
    const { stream, state } = streamOf(chunks)
    const result = await readPdfForHandoff("https://example.com/a.pdf", {
      fetchImpl: fetchReturning(new Response(stream)),
      maxBytes: 100,
    })
    expect(result).toEqual({ ok: false, reason: "too_large" })
    expect(state.pulled).toBe(2)
    expect(state.cancelled).toBe(true)
  })

  it("turns down a page that isn't a PDF, such as a sign-in page", async () => {
    const result = await readPdfForHandoff("https://example.com/a.pdf", {
      fetchImpl: fetchReturning(new Response("<html><body>Please log in</body></html>")),
    })
    expect(result).toEqual({ ok: false, reason: "not_pdf" })
  })

  it("fails on an error status or a network error", async () => {
    expect(
      await readPdfForHandoff("https://example.com/a.pdf", {
        fetchImpl: fetchReturning(new Response(pdfBytes(10), { status: 403 })),
      }),
    ).toEqual({ ok: false, reason: "failed" })
    expect(
      await readPdfForHandoff("https://example.com/a.pdf", {
        fetchImpl: vi.fn<typeof fetch>().mockRejectedValue(new TypeError("Failed to fetch")),
      }),
    ).toEqual({ ok: false, reason: "failed" })
  })
})
