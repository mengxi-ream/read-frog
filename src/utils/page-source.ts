import type { CachedWebPageContext } from "@/utils/host/translate/webpage-context"
import { truncateWebPageContent } from "@/utils/host/translate/webpage-content"
import { getOrCreateWebPageContext } from "@/utils/host/translate/webpage-context"

/**
 * The page a text was taken from, for the prompt tokens {{webTitle}}, {{webUrl}} and
 * {{webContent}}. A content script's text comes from the page it runs in (`document`), read
 * when a prompt needs it. An extension page gives the page itself (`given`): read there, the
 * document would be the extension's own page, its title and its buttons.
 */
export type PageSource =
  | { kind: "document" }
  | { kind: "given"; title: string; url: string; content: string }

export const DOCUMENT_PAGE_SOURCE: PageSource = { kind: "document" }

/** Text typed or pasted into an extension page, which has no page of its own to name. */
export function pastedTextPageSource(text: string): PageSource {
  return { kind: "given", title: "", url: "", content: text }
}

/** Its text cut as a document's is, to the length {{webContent}}'s help promises. */
export function givenPageContext(
  page: Extract<PageSource, { kind: "given" }>,
): CachedWebPageContext {
  return { webTitle: page.title, url: page.url, webContent: truncateWebPageContent(page.content) }
}

/** The page's title, address and text; null when the document could not be read. */
export async function readPageSource(page: PageSource): Promise<CachedWebPageContext | null> {
  if (page.kind === "given") return givenPageContext(page)
  return getOrCreateWebPageContext().catch(() => null)
}
