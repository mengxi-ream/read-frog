import type { ExtractedPage } from "@/utils/chat/read-page"
import { defineUnlistedScript } from "#imports"
import { PAGE_MAX_CHARS } from "@/utils/chat/read-page"
import { getSourceDocumentTitle } from "@/utils/content/document-title"
import { isReadFrogEbookSection } from "@/utils/ebook-section-document"
import { extractPageContent } from "@/utils/host/translate/webpage-context"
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
  const inFrame = window.parent !== window
  if (inFrame && !isReadFrogEbookSection(document)) return null

  setupContentScriptLogging()
  const content = await extractPageContent(PAGE_MAX_CHARS, { withoutPageTranslation: true })
  return {
    // A book section's text leaves out the heading that repeats the title it was parsed by,
    // which is often the chapter's name, also where the section's own <title> is empty.
    title: (inFrame && content.title) || getSourceDocumentTitle(),
    url: window.location.href,
    markdown: content.markdown,
  }
})
