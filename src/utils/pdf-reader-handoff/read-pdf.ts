import { PDF_READER_HANDOFF_MAX_BYTES } from "@read-frog/definitions"

/**
 * How much of a handed-off PDF one extension message carries, as base64. Chrome
 * caps a message at 64 MiB; this keeps each one far below that and a 100 MiB
 * file to 25 messages each way.
 */
export const PDF_READER_HANDOFF_CHUNK_BYTES = 4 * 1024 * 1024

const FALLBACK_FILE_NAME = "document.pdf"
const MAX_FILE_NAME_LENGTH = 255
const PDF_EXTENSION = ".pdf"

// PDF readers look for the header in the first 1024 bytes, after any junk a
// server put before it; pdf.js and Acrobat both do.
const PDF_SIGNATURE = [0x25, 0x50, 0x44, 0x46, 0x2d] // "%PDF-"
const PDF_SIGNATURE_WINDOW = 1024

/** Why a PDF can't be handed off: each shows the user a way to open it by hand instead. */
export type PdfReadFailure = "too_large" | "not_pdf" | "failed"

export type PdfReadResult =
  | { ok: true; bytes: Uint8Array<ArrayBuffer>; fileName: string }
  | { ok: false; reason: PdfReadFailure }

export function looksLikePdf(bytes: Uint8Array): boolean {
  const lastStart = Math.min(bytes.length, PDF_SIGNATURE_WINDOW) - PDF_SIGNATURE.length
  for (let start = 0; start <= lastStart; start++) {
    if (PDF_SIGNATURE.every((byte, offset) => bytes[start + offset] === byte)) return true
  }
  return false
}

/**
 * Reads the PDF at `url` again, the way the tab's own document would: from the
 * tab's top frame, same origin, with the site's cookies. Stops reading once it
 * is over `maxBytes`, and checks that what came back is a PDF and not, say, the
 * login page a site answers a second request with.
 */
export async function readPdfForHandoff(
  url: string,
  {
    fetchImpl = globalThis.fetch,
    maxBytes = PDF_READER_HANDOFF_MAX_BYTES,
  }: { fetchImpl?: typeof fetch; maxBytes?: number } = {},
): Promise<PdfReadResult> {
  try {
    const response = await fetchImpl(url, { credentials: "include" })
    if (!response.ok) {
      void response.body?.cancel().catch(() => {})
      return { ok: false, reason: "failed" }
    }

    // Compressed or not, a body declared over the limit is over it.
    const declaredLength = Number(response.headers.get("content-length") ?? Number.NaN)
    if (declaredLength > maxBytes) {
      void response.body?.cancel().catch(() => {})
      return { ok: false, reason: "too_large" }
    }

    const bytes = await readBodyUpTo(response, maxBytes)
    if (!bytes) return { ok: false, reason: "too_large" }
    if (!looksLikePdf(bytes)) return { ok: false, reason: "not_pdf" }

    return {
      ok: true,
      bytes,
      fileName: getPdfFileName(response.headers.get("content-disposition"), url),
    }
  } catch {
    return { ok: false, reason: "failed" }
  }
}

/** The body, or `null` as soon as it runs past `maxBytes`. */
async function readBodyUpTo(
  response: Response,
  maxBytes: number,
): Promise<Uint8Array<ArrayBuffer> | null> {
  if (!response.body) {
    const buffer = await response.arrayBuffer()
    return buffer.byteLength > maxBytes ? null : new Uint8Array(buffer)
  }

  const reader = response.body.getReader()
  const parts: Uint8Array[] = []
  let size = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    size += value.byteLength
    if (size > maxBytes) {
      void reader.cancel().catch(() => {})
      return null
    }
    parts.push(value)
  }

  const bytes = new Uint8Array(size)
  let offset = 0
  for (const part of parts) {
    bytes.set(part, offset)
    offset += part.byteLength
  }
  return bytes
}

/**
 * The name the reader shows for a handed-off PDF: the one Content-Disposition
 * gives, else the URL's last path segment, else "document.pdf". It always ends
 * in ".pdf" and fits in 255 characters.
 */
export function getPdfFileName(contentDisposition: string | null, url: string): string {
  const name =
    cleanFileName(readContentDispositionFileName(contentDisposition)) ??
    cleanFileName(readUrlFileName(url)) ??
    FALLBACK_FILE_NAME
  const withExtension = name.toLowerCase().endsWith(PDF_EXTENSION) ? name : name + PDF_EXTENSION
  if (withExtension.length <= MAX_FILE_NAME_LENGTH) return withExtension

  const stem = withExtension.slice(0, -PDF_EXTENSION.length)
  const extension = withExtension.slice(-PDF_EXTENSION.length)
  return truncateCodePoints(stem, MAX_FILE_NAME_LENGTH - extension.length) + extension
}

function readContentDispositionFileName(header: string | null): string | undefined {
  if (!header) return undefined

  // RFC 6266 prefers filename* (RFC 8187: charset'language'percent-encoded).
  const extended = /(?:^|;)\s*filename\*\s*=\s*([^;]*)/i.exec(header)?.[1]?.trim()
  const extendedMatch = extended && /^([\w!#$%&+^`{}~-]*)'[^']*'(.*)$/.exec(unquote(extended))
  if (extendedMatch) {
    const [, charset = "", encoded = ""] = extendedMatch
    try {
      if (/^iso-8859-1$/i.test(charset)) {
        return encoded.replace(/%([\da-f]{2})/gi, (_, hex: string) =>
          String.fromCharCode(Number.parseInt(hex, 16)),
        )
      }
      return decodeURIComponent(encoded)
    } catch {
      // A malformed filename* falls back to filename.
    }
  }

  const plain = /(?:^|;)\s*filename\s*=\s*("(?:[^"\\]|\\.)*"|[^;]*)/i.exec(header)?.[1]?.trim()
  return plain ? decodeUtf8Bytes(unquote(plain)) : undefined
}

function unquote(value: string): string {
  return value.startsWith('"') && value.endsWith('"') && value.length >= 2
    ? value.slice(1, -1).replace(/\\(.)/g, "$1")
    : value
}

// Headers come back as one character per byte, so a server that writes UTF-8
// straight into `filename` reads as mojibake ("æ®‹å·®"). Bytes that are valid
// UTF-8 are read as such; anything else is left as it is.
function decodeUtf8Bytes(value: string): string {
  const codes = Array.from(value, (char) => char.charCodeAt(0))
  if (codes.some((code) => code > 0xff) || !codes.some((code) => code >= 0x80)) return value
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(Uint8Array.from(codes))
  } catch {
    return value
  }
}

function readUrlFileName(url: string): string | undefined {
  try {
    const segment = new URL(url).pathname.split("/").at(-1)
    if (!segment) return undefined
    try {
      return decodeURIComponent(segment)
    } catch {
      return segment
    }
  } catch {
    return undefined
  }
}

/** Without folders, control characters or surrounding spaces; `undefined` if nothing is left. */
function cleanFileName(name: string | undefined): string | undefined {
  const cleaned = name
    ?.split(/[/\\]/)
    .at(-1)
    // oxlint-disable-next-line no-control-regex -- control characters are what it removes
    ?.replace(/[\u0000-\u001F\u007F]/g, "")
    .trim()
  return cleaned && cleaned !== "." && cleaned !== ".." ? cleaned : undefined
}

function truncateCodePoints(text: string, maxLength: number): string {
  let result = ""
  for (const char of text) {
    if (result.length + char.length > maxLength) break
    result += char
  }
  return result
}
