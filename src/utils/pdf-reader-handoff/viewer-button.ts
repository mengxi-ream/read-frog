import {
  buildPdfReaderHandoffUrl,
  PDF_READER_HANDOFF_HASH_KEY,
  PDF_READER_HANDOFF_MAX_BYTES,
  PDF_TRANSLATION_MAX_SOURCE_BYTES,
} from "@read-frog/definitions"

/**
 * Whether the browser's own PDF viewer can show the Translate | Read button.
 * Chrome and Edge run content scripts in that viewer's top frame; Firefox's
 * pdf.js viewer runs none (measured in Firefox 160), so its options leave the
 * switch out.
 */
export function hasPdfViewerButton(): boolean {
  return import.meta.env.BROWSER !== "firefox"
}

/**
 * Where the button hands a PDF to on the website: the PDF reader, to read it
 * with the extension's tools, or PDF translation, to translate all of it.
 */
export type PdfHandoffTarget = "read" | "translate"

/** The website's PDF translation tool. */
export const PDF_TRANSLATION_PATH = "/pdf-translation"

/**
 * The largest PDF a target takes. Translation turns away anything over its own
 * limit, so the button doesn't hand such a PDF over to it at all.
 */
export function getPdfHandoffMaxBytes(target: PdfHandoffTarget | undefined): number {
  return target === "translate" ? PDF_TRANSLATION_MAX_SOURCE_BYTES : PDF_READER_HANDOFF_MAX_BYTES
}

/**
 * The page a tab goes to with its handed-off PDF. Both pages ask the extension
 * for it the same way, by the id in the fragment (`#handoff=<id>`), which never
 * reaches the server.
 */
export function buildPdfHandoffUrl(
  websiteUrl: string,
  target: PdfHandoffTarget,
  handoffId: string,
): string {
  if (target === "read") return buildPdfReaderHandoffUrl(websiteUrl, handoffId)
  const url = new URL(PDF_TRANSLATION_PATH, websiteUrl)
  url.hash = new URLSearchParams({ [PDF_READER_HANDOFF_HASH_KEY]: handoffId }).toString()
  return url.toString()
}
