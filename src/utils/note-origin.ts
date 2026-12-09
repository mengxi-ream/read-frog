import type { EbookBridgeSelectionPayload, NoteOriginInput } from "@read-frog/definitions"
import {
  noteOriginInputSchema,
  PDF_READER_TITLE_ATTRIBUTE,
  toNoteOriginUrl,
} from "@read-frog/definitions"
import { env } from "@/env"
import { getSourceDocumentTitle } from "@/utils/content/document-title"

interface NoteOriginPage {
  href: string
  title: string
  /** The open PDF's file name, when the page is Read Frog's PDF reader. */
  pdfTitle?: string
}

/**
 * The page this script runs in, with the title the page set rather than one
 * page translation wrote over it. Empty where there is no page (a worker, a
 * test without a DOM).
 */
function readCurrentPage(): NoteOriginPage {
  const href = globalThis.location?.href ?? ""
  if (typeof document === "undefined") {
    return { href, title: "" }
  }

  const pdfTitle = readPdfReaderTitle()
  return {
    href,
    title: getSourceDocumentTitle(),
    ...(pdfTitle === null ? {} : { pdfTitle }),
  }
}

/**
 * The file name the website's PDF reader sets on the page while a PDF is open.
 * Read on Read Frog's own site only: any other site could set the attribute.
 */
function readPdfReaderTitle(): string | null {
  if (!env.WXT_OFFICIAL_SITE_ORIGINS.includes(globalThis.location?.origin ?? "")) {
    return null
  }

  return (
    document
      .querySelector(`[${PDF_READER_TITLE_ATTRIBUTE}]`)
      ?.getAttribute(PDF_READER_TITLE_ATTRIBUTE) ?? null
  )
}

function getTitle(title: string) {
  const trimmed = title.trim()
  return trimmed ? { title: trimmed } : {}
}

/**
 * The page a selection was made on, read when the selection is made: a save can
 * finish later in the background, where `location` is no longer the page.
 * A PDF open in Read Frog's PDF reader is recorded as that PDF, by its file
 * name, since the reader's URL opens it only in the browser that keeps it.
 * Null for pages a note cannot link back to (extension pages, file://, about:).
 */
export function getPageNoteOrigin(page = readCurrentPage()): NoteOriginInput | null {
  if (page.pdfTitle !== undefined) {
    return { kind: "pdf", ...getTitle(page.pdfTitle) }
  }

  const url = toNoteOriginUrl(page.href)
  return url ? { kind: "webpage", url, ...getTitle(page.title) } : null
}

/**
 * The book a selection relayed from the readfrog.app ebook reader was made in.
 * Null when the reader did not say which book (an older website): the reader's
 * own URL is not where the text came from.
 */
export function getEbookNoteOrigin(
  payload: Pick<EbookBridgeSelectionPayload, "ebookId" | "cfi">,
): NoteOriginInput | null {
  if (!payload.ebookId) {
    return null
  }

  const parsed = noteOriginInputSchema.safeParse({
    kind: "ebook",
    ebookId: payload.ebookId,
    ...(payload.cfi ? { cfi: payload.cfi } : {}),
  })
  return parsed.success ? parsed.data : null
}

/** The reader's route: `/ebooks/<id>`, after the locale when the URL has one. */
const EBOOK_READER_PATH =
  /^(?:\/[^/]+)?\/ebooks\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\/?$/i

/**
 * The book open in the readfrog.app ebook reader, when this page is the
 * reader: for a word taken from one of its sections with no selection the
 * reader relayed (a difficult word clicked), which tells no place in the book.
 * Null on any other page.
 */
export function getEbookReaderNoteOrigin(
  location: Pick<Location, "origin" | "pathname"> | undefined = globalThis.location,
): NoteOriginInput | null {
  if (!location || !env.WXT_OFFICIAL_SITE_ORIGINS.includes(location.origin)) return null
  const ebookId = EBOOK_READER_PATH.exec(location.pathname)?.[1]
  return ebookId ? getEbookNoteOrigin({ ebookId }) : null
}

function isVideoSeconds(seconds: number | undefined): seconds is number {
  return seconds !== undefined && Number.isFinite(seconds) && seconds >= 0
}

/**
 * The video a subtitle save comes from, at `seconds` into it when known.
 * `videoPageUrl` is the platform's link to the playing video, for pages whose
 * URL does not name it (an x.com timeline); the page's title then describes
 * the page, not the video, so it is left out.
 */
export function getVideoNoteOrigin(
  {
    seconds,
    videoPageUrl,
  }: {
    seconds?: number
    videoPageUrl?: string | null
  } = {},
  page = readCurrentPage(),
): NoteOriginInput | null {
  const url = toNoteOriginUrl(videoPageUrl ?? page.href)
  if (!url) {
    return null
  }

  return {
    kind: "video",
    url,
    ...(videoPageUrl ? {} : getTitle(page.title)),
    ...(isVideoSeconds(seconds) ? { seconds } : {}),
  }
}
