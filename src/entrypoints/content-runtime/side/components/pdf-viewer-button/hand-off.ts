import type { PdfReadFailure } from "@/utils/pdf-reader-handoff/read-pdf"
import type { PdfHandoffTarget } from "@/utils/pdf-reader-handoff/viewer-button"
import { env } from "@/env"
import { bytesToBase64 } from "@/utils/base64"
import { sendMessage } from "@/utils/message"
import {
  PDF_READER_HANDOFF_CHUNK_BYTES,
  readPdfForHandoff,
} from "@/utils/pdf-reader-handoff/read-pdf"
import { buildPdfHandoffUrl, getPdfHandoffMaxBytes } from "@/utils/pdf-reader-handoff/viewer-button"

const HAND_OFF_PROTOCOLS = new Set(["http:", "https:", "file:"])

/**
 * Whether this document is a PDF the browser shows in its own viewer, in a
 * tab of its own. Chrome and Edge run content scripts in that viewer's top
 * frame; Firefox's pdf.js viewer runs none, so the button never shows there.
 */
export function isBrowserPdfViewer(doc: Document = document, win: Window = window): boolean {
  return (
    doc.contentType === "application/pdf" &&
    win === win.top &&
    HAND_OFF_PROTOCOLS.has(win.location.protocol)
  )
}

/**
 * Hands the PDF this tab shows to the background, which keeps it for the
 * website page `target` names, and returns the id that page asks for it by.
 * A PDF over what the target takes is not handed off.
 */
export async function handOffThisPdf(
  target: PdfHandoffTarget,
  url: string = window.location.href,
): Promise<{ ok: true; handoffId: string } | { ok: false; reason: PdfReadFailure }> {
  try {
    // A content script can't fetch file:// URLs; the background can.
    if (url.startsWith("file:")) return await sendMessage("handOffLocalPdf", { target })

    const read = await readPdfForHandoff(url, { maxBytes: getPdfHandoffMaxBytes(target) })
    if (!read.ok) return read

    const { bytes, fileName } = read
    const { handoffId } = await sendMessage("beginPdfReaderHandoff", {
      fileName,
      size: bytes.byteLength,
    })
    for (let offset = 0; offset < bytes.byteLength; offset += PDF_READER_HANDOFF_CHUNK_BYTES) {
      const chunk = bytes.subarray(offset, offset + PDF_READER_HANDOFF_CHUNK_BYTES)
      await sendMessage("appendPdfReaderHandoff", { handoffId, base64: bytesToBase64(chunk) })
    }
    await sendMessage("finishPdfReaderHandoff", { handoffId })
    return { ok: true, handoffId }
  } catch {
    return { ok: false, reason: "failed" }
  }
}

/**
 * Sends this tab to the website's reader or PDF translation, which asks for
 * its PDF by `handoffId`. Back returns to the PDF.
 */
export function openHandoff(target: PdfHandoffTarget, handoffId: string) {
  window.location.assign(buildPdfHandoffUrl(env.WXT_WEBSITE_URL, target, handoffId))
}
