import type { ExtractedPage } from "@/utils/chat/read-page"
import { defineUnlistedScript } from "#imports"
import { PAGE_MAX_CHARS } from "@/utils/chat/read-page"
import { getSourceDocumentTitle } from "@/utils/content/document-title"
import { isReadFrogEbookSection } from "@/utils/ebook-section"
import { extractPageMarkdown } from "@/utils/host/translate/webpage-context"
import { setupContentScriptLogging } from "@/utils/logging/setup"

/**
 * Reads the page it is injected into, for Chat's `read_page` tool: the
 * background runs it with `scripting.executeScript` when the model asks for
 * the page, and gets what it returns. Injected on demand, so it works in a tab
 * that was open before the extension was installed, and a page nobody asks
 * about is never parsed.
 *
 * It reads the page without page translation's changes: the words worth
 * learning and a saved note's source sentence are the page's own, not the
 * translation the user reads beside it or in its place.
 *
 * On the readfrog.app ebook reader's page it runs in every frame, as the book
 * is in frames of the page; of those, only the book's sections are read.
 */
export default defineUnlistedScript(async (): Promise<ExtractedPage | null> => {
  if (window !== window.top && !isReadFrogEbookSection(document)) return null

  setupContentScriptLogging()
  return {
    title: getSourceDocumentTitle(),
    url: window.location.href,
    markdown: await extractPageMarkdown(PAGE_MAX_CHARS, { withoutPageTranslation: true }),
  }
})
