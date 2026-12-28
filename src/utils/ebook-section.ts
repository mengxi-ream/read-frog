import { env } from "@/env"

/** The reader's route: `/ebooks/<id>`, after the locale when the URL has one. */
const EBOOK_READER_PATH =
  /^(?:\/[^/]+)?\/ebooks\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\/?$/i

/**
 * The book open in the readfrog.app ebook reader, when `location` is the
 * reader's page: the page around the book, whose sections are frames of it.
 * Null on any other page.
 */
export function getEbookReaderBookId(
  location: Pick<Location, "origin" | "pathname"> | undefined = globalThis.location,
): string | null {
  if (!location || !env.WXT_OFFICIAL_SITE_ORIGINS.includes(location.origin)) return null
  return EBOOK_READER_PATH.exec(location.pathname)?.[1] ?? null
}
