import { isLocalNetworkAddress, parseWebAddress } from "./web-urls"

/** A page that takes longer than this to come is given up on. */
export const READ_URL_TIMEOUT_MS = 15_000

/**
 * The most of a page that is read: past it the rest is left off, as a long
 * page's end is. A page is parsed in one go, on the thread Chrome's side panel
 * shares with the offscreen document or in Firefox's background, and a long
 * one holds them up: 5 MB of the HTML standard took about 3 s. 2 MB mostly
 * holds as much text as is read of a page (`PAGE_MAX_CHARS`), in about a
 * quarter of the time.
 */
export const READ_URL_MAX_BYTES = 2 * 1024 * 1024

/** What was fetched: a page to parse, or text to read as it is. */
export type FetchedPage =
  | { kind: "html"; html: string; url: string }
  | { kind: "text"; text: string; url: string }

export type ReadUrlFailure =
  /** The address, or the one it led to, is on the user's own computer or network. */
  | "local"
  /** No answer in time. */
  | "timeout"
  /**
   * No answer, or one that broke off: no such host, no connection, the browser
   * refused the request, or the page stopped partway. Also an address that
   * does not parse.
   */
  | "network"
  /** An answer that is not a page: 404, 403, 500. */
  | "status"
  /** A PDF, an image, a download: not text. */
  | "type"

export class ReadUrlError extends Error {
  constructor(
    readonly failure: ReadUrlFailure,
    message: string,
    readonly detail: { status?: number; contentType?: string; url?: string } = {},
    options?: ErrorOptions,
  ) {
    super(message, options)
    this.name = "ReadUrlError"
  }
}

function mediaTypeOf(contentType: string): string {
  return contentType.split(";")[0]!.trim().toLowerCase()
}

function charsetOf(contentType: string): string | null {
  return /charset\s*=\s*["']?([\w.:-]+)/i.exec(contentType)?.[1] ?? null
}

/**
 * How a body of this media type is read: as a page, as text, by what it
 * starts with (a server that does not say what it sent), or not at all.
 */
function kindOfMediaType(mediaType: string): "html" | "text" | "sniff" | null {
  if (mediaType === "text/html" || mediaType === "application/xhtml+xml") return "html"
  if (
    mediaType.startsWith("text/") ||
    mediaType === "application/json" ||
    mediaType.endsWith("+json") ||
    mediaType === "application/xml" ||
    mediaType.endsWith("+xml")
  ) {
    return "text"
  }
  return mediaType === "" || mediaType === "application/octet-stream" ? "sniff" : null
}

/** A body the server did not say the type of: a page by its markup, text if the server said nothing at all. */
function sniffKind(mediaType: string, start: Uint8Array): "html" | "text" | null {
  const head = new TextDecoder("latin1").decode(start.subarray(0, 1024)).trimStart().toLowerCase()
  if (head.startsWith("<!doctype html") || head.startsWith("<html")) return "html"
  return mediaType === "" ? "text" : null
}

/** The body's first `limit` bytes; the rest is not read. */
async function readBytes(response: Response, limit: number): Promise<Uint8Array> {
  if (!response.body) return new Uint8Array()
  const reader = response.body.getReader()
  const chunks: Uint8Array[] = []
  let length = 0
  try {
    while (length < limit) {
      const { done, value } = await reader.read()
      if (done) break
      chunks.push(value)
      length += value.byteLength
    }
  } finally {
    if (length >= limit) void reader.cancel().catch(() => {})
    else reader.releaseLock()
  }
  const bytes = new Uint8Array(Math.min(length, limit))
  let offset = 0
  for (const chunk of chunks) {
    const piece = chunk.subarray(0, bytes.length - offset)
    bytes.set(piece, offset)
    offset += piece.byteLength
    if (offset === bytes.length) break
  }
  return bytes
}

/** The encoding a page declares in its first bytes (`<meta charset>`), if it does. */
function declaredCharset(bytes: Uint8Array): string | null {
  const head = new TextDecoder("latin1").decode(bytes.subarray(0, 4096))
  return (
    /<meta[^>]+charset\s*=\s*["']?\s*([\w.:-]+)/i.exec(head)?.[1] ??
    /<meta[^>]+content\s*=\s*["'][^"']*charset=([\w.:-]+)/i.exec(head)?.[1] ??
    null
  )
}

/** A decoder for the encoding `label` names, or null for a name the browser does not know. */
function decoderFor(label: string | null): TextDecoder | null {
  if (label === null) return null
  try {
    return new TextDecoder(label)
  } catch {
    return null
  }
}

/**
 * The text of the body, in the first encoding named, in the order a browser
 * reads them: a byte-order mark, then the header, then the page's own
 * `<meta>`, each skipped when the browser does not know its name. Where none
 * names one it knows, a browser guesses, from the bytes or the user's
 * language; this reads UTF-8.
 */
function decode(bytes: Uint8Array, headerCharset: string | null, kind: "html" | "text"): string {
  const bom =
    bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf
      ? "utf-8"
      : bytes[0] === 0xfe && bytes[1] === 0xff
        ? "utf-16be"
        : bytes[0] === 0xff && bytes[1] === 0xfe
          ? "utf-16le"
          : null
  const decoder =
    decoderFor(bom) ??
    decoderFor(headerCharset) ??
    (kind === "html" ? decoderFor(declaredCharset(bytes)) : null) ??
    new TextDecoder("utf-8")
  return decoder.decode(bytes)
}

/**
 * A web page as anyone on the web gets it: no cookies or other sign-ins go
 * with the request, so a page that needs the user's account is read signed
 * out, and nothing of theirs is sent to the site. An address that names the
 * user's own computer or network is not fetched. The request follows
 * redirects, and one that ends on such an address is not read, though the
 * browser has requested it by then. A public name that resolves to the
 * user's network is not caught: Chrome gives an extension no way to look a
 * name up, and a lookup apart from the fetch would not bind what it fetches.
 */
export async function fetchWebPage(
  address: string,
  { signal }: { signal?: AbortSignal } = {},
): Promise<FetchedPage> {
  const url = parseWebAddress(address)
  if (!url) throw new ReadUrlError("network", `Not a web address: ${address}`)
  if (isLocalNetworkAddress(url)) {
    throw new ReadUrlError("local", "The address is on the user's own network")
  }

  // A timer of its own rather than `AbortSignal.timeout`, so that it stops once the page is read.
  const timeout = new AbortController()
  const timer = setTimeout(() => timeout.abort(), READ_URL_TIMEOUT_MS)
  try {
    return await fetchWithin(url, timeout.signal, signal)
  } finally {
    clearTimeout(timer)
  }
}

async function fetchWithin(
  url: URL,
  timeout: AbortSignal,
  signal: AbortSignal | undefined,
): Promise<FetchedPage> {
  let response: Response
  try {
    response = await fetch(url.href, {
      credentials: "omit",
      redirect: "follow",
      referrerPolicy: "no-referrer",
      headers: { Accept: "text/html,application/xhtml+xml,text/plain;q=0.9,*/*;q=0.5" },
      signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
    })
  } catch (error) {
    if (signal?.aborted) throw error
    if (timeout.aborted) throw new ReadUrlError("timeout", "The page did not answer in time")
    throw new ReadUrlError("network", "The page could not be reached", {}, { cause: error })
  }

  const finalUrl = parseWebAddress(response.url) ?? url
  if (isLocalNetworkAddress(finalUrl)) {
    void response.body?.cancel().catch(() => {})
    throw new ReadUrlError("local", "The address led to the user's own network", {
      url: finalUrl.href,
    })
  }
  if (!response.ok) {
    void response.body?.cancel().catch(() => {})
    throw new ReadUrlError("status", `The page answered ${response.status}`, {
      status: response.status,
      url: finalUrl.href,
    })
  }

  const contentType = response.headers.get("content-type") ?? ""
  const mediaType = mediaTypeOf(contentType)
  const notAPage = () =>
    new ReadUrlError("type", `The address is not a page but ${mediaType}`, {
      contentType: mediaType,
      url: finalUrl.href,
    })
  const declared = kindOfMediaType(mediaType)
  if (!declared) {
    // A PDF or a video is not downloaded to find that out.
    void response.body?.cancel().catch(() => {})
    throw notAPage()
  }
  let bytes: Uint8Array
  try {
    bytes = await readBytes(response, READ_URL_MAX_BYTES)
  } catch (error) {
    if (signal?.aborted) throw error
    if (timeout.aborted) throw new ReadUrlError("timeout", "The page did not finish in time")
    throw new ReadUrlError("network", "The page broke off", {}, { cause: error })
  }
  const kind = declared === "sniff" ? sniffKind(mediaType, bytes) : declared
  if (!kind) throw notAPage()

  const text = decode(bytes, charsetOf(contentType), kind)
  return kind === "html"
    ? { kind, html: text, url: finalUrl.href }
    : { kind, text, url: finalUrl.href }
}
