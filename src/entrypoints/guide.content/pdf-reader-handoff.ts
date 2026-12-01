import type {
  PdfReaderHandoffErrorCode,
  PdfReaderHandoffExtensionMessage,
  PdfReaderHandoffRequest,
} from "@read-frog/definitions"
import {
  EBOOK_BRIDGE_EXTENSION_SOURCE,
  PDF_READER_HANDOFF_ERROR_TYPE,
  PDF_READER_HANDOFF_FILE_TYPE,
  PDF_READER_HANDOFF_PROTOCOL_VERSION,
  pdfReaderHandoffRequestSchema,
} from "@read-frog/definitions"

interface PageMessageEvent {
  data: unknown
  source: unknown
}

export interface PdfReaderHandoffSource {
  claim: (
    handoffId: string,
  ) => Promise<{ ok: true; fileName: string; size: number } | { ok: false }>
  /** The chunk at `offset`, from the background. */
  read: (handoffId: string, offset: number) => Promise<Uint8Array>
}

/** The reader page's request for its PDF, or `null` for any other message or a newer protocol. */
export function parsePdfReaderHandoffRequest(
  event: PageMessageEvent,
  pageWindow: unknown,
): PdfReaderHandoffRequest | null {
  if (event.source !== pageWindow) return null
  const parsed = pdfReaderHandoffRequestSchema.safeParse(event.data)
  if (!parsed.success || parsed.data.protocolVersion > PDF_READER_HANDOFF_PROTOCOL_VERSION) {
    return null
  }
  return parsed.data
}

/**
 * Collects the PDF the request names from the background and puts it back
 * together as one ArrayBuffer, to post to the page as a transferable. Any
 * failure answers with an error rather than nothing, so the page never waits.
 */
export async function answerPdfReaderHandoffRequest(
  request: PdfReaderHandoffRequest,
  source: PdfReaderHandoffSource,
): Promise<{ message: PdfReaderHandoffExtensionMessage; transfer: Transferable[] }> {
  const { requestId, handoffId } = request.data
  const fail = (code: PdfReaderHandoffErrorCode) => ({
    message: {
      source: EBOOK_BRIDGE_EXTENSION_SOURCE,
      protocolVersion: PDF_READER_HANDOFF_PROTOCOL_VERSION,
      type: PDF_READER_HANDOFF_ERROR_TYPE,
      data: { requestId, handoffId, code },
    } satisfies PdfReaderHandoffExtensionMessage,
    transfer: [],
  })

  try {
    const claimed = await source.claim(handoffId)
    if (!claimed.ok) return fail("not_found")

    const bytes = new Uint8Array(claimed.size)
    let offset = 0
    while (offset < claimed.size) {
      const chunk = await source.read(handoffId, offset)
      if (chunk.byteLength === 0 || offset + chunk.byteLength > claimed.size) {
        return fail("failed")
      }
      bytes.set(chunk, offset)
      offset += chunk.byteLength
    }

    return {
      message: {
        source: EBOOK_BRIDGE_EXTENSION_SOURCE,
        protocolVersion: PDF_READER_HANDOFF_PROTOCOL_VERSION,
        type: PDF_READER_HANDOFF_FILE_TYPE,
        data: { requestId, handoffId, fileName: claimed.fileName, bytes: bytes.buffer },
      },
      transfer: [bytes.buffer],
    }
  } catch {
    return fail("failed")
  }
}
