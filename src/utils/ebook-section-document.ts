// The iframe selection trigger runs this in every iframe of every page, so this
// file must stay free of imports: the attribute is `@read-frog/definitions`'
// EBOOK_SECTION_DOCUMENT_ATTRIBUTE, which would bring Zod along (100 KB).
const EBOOK_SECTION_DOCUMENT_ATTRIBUTE = "data-read-frog-ebook-section"

/**
 * The readfrog.app ebook reader sets `EBOOK_SECTION_DOCUMENT_ATTRIBUTE` on the
 * `<html>` of every book section it renders: each section is a sandboxed
 * blob: iframe inside the reader frame. Chrome's webNavigation API does not
 * list blob: frames, so the background's iframe injection never sees them:
 * the ebook section content script reaches them instead, and the selection
 * runtime stays out because the reader relays selections to the top frame
 * through the ebook selection bridge.
 */
export function isReadFrogEbookSection(doc: Document): boolean {
  return doc.documentElement?.hasAttribute(EBOOK_SECTION_DOCUMENT_ATTRIBUTE) ?? false
}
