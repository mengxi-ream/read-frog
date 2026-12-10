import type { WebPageContext } from "@/types/content"
import {
  CONTENT_WRAPPER_CLASS,
  SPINNER_CLASS,
  TRANSLATION_ERROR_CONTAINER_CLASS,
  TRANSLATION_MODE_ATTRIBUTE,
  TRANSLATION_ONLY_ATTRIBUTE,
} from "@/utils/constants/dom-labels"
import { getSourceDocumentTitle } from "@/utils/content/document-title"
import { getDocumentDescription } from "@/utils/content/metadata"
import { createLogger } from "@/utils/logging/logger"
import { truncateWebPageContent, WEB_PAGE_CONTENT_CHAR_LIMIT } from "./webpage-content"

const log = createLogger("host/translate/webpage-context")

declare global {
  interface Window {
    /**
     * `restoreSourceInCopy` (dom/translation-cleanup), put here by the content runtime's
     * host part. What page translation replaced is on record in that runtime's memory
     * only, and a script injected to read the page (entrypoints/chat-page-reader) is a
     * bundle of its own: the two share nothing but the extension's isolated world. After
     * an extension update the old runtime's translations are still on the page and the
     * script runs in a new world. There this is not set (Chrome), or is the restore of a
     * runtime the new version started (Firefox runs an extension's content scripts in the
     * tabs that are open when it starts), which has no record of those translations.
     */
    __READ_FROG_RESTORE_SOURCE_IN_COPY__?: (live: Node, copy: Node) => void
  }
}

export interface CachedWebPageContext extends WebPageContext {
  url: string
  webContent: string
}

let cachedWebPageContext: CachedWebPageContext | null = null

/**
 * The build in progress, shared by every caller that arrives while it runs.
 * Page translation asks for the context once per paragraph, and the first
 * screen starts all of its paragraphs at once. Each build clones and parses the
 * whole document, so without this every one of them ran its own: 59 full-page
 * parses on a Google results page, about 13 s of main-thread work before the
 * first batch could be sent. Smart context hid this by building the context
 * once before the first paragraph, which is why the page was faster with it on.
 */
let pendingWebPageContext: { url: string; promise: Promise<CachedWebPageContext> } | null = null

function createDefuddleSnapshotDocument(html: string) {
  const clonedDoc = document.implementation.createHTMLDocument(document.title)
  clonedDoc.documentElement.innerHTML = html
  return clonedDoc
}

/**
 * Whether a wrapper's copy is all the copy has of what the page said there. A translation
 * that translationOnly cannot write into the paragraph's own text goes into a wrapper, and
 * the paragraph's nodes leave the page. `restoreSourceInCopy` has taken out the copy of
 * every translationOnly wrapper the page's content runtime made, their nodes back in the
 * copy; one still there is from a content runtime that is gone, and unless it never got
 * as far as its translation, nothing can say what it displaced.
 */
function holdsDisplacedText(wrapper: Element): boolean {
  return (
    wrapper.getAttribute(TRANSLATION_MODE_ATTRIBUTE) === "translationOnly" &&
    !wrapper.querySelector(`.${SPINNER_CLASS}, .${TRANSLATION_ERROR_CONTAINER_CLASS}`)
  )
}

/**
 * The document's markup as it was before page translation: the text translationOnly
 * replaced is back, and no translation wrapper is left beside what it translates. Where
 * nothing can put the page's own text back, its translation is read in its place. Null
 * when page translation has left nothing in the document, which is then read as it stands.
 */
function serializeSourceDocument(): string | null {
  if (!document.querySelector(`.${CONTENT_WRAPPER_CLASS},[${TRANSLATION_ONLY_ATTRIBUTE}]`)) {
    return null
  }

  // Made in a document with no window. A copy made in the page's own document would have
  // the page construct every custom element in it.
  const copy = document.implementation
    .createHTMLDocument()
    .importNode(document.documentElement, true)
  try {
    window.__READ_FROG_RESTORE_SOURCE_IN_COPY__?.(document.documentElement, copy)
  } catch (error) {
    log.warn("Failed to put the page's own text back in its copy", { error })
  }
  for (const wrapper of copy.querySelectorAll(`.${CONTENT_WRAPPER_CLASS}`)) {
    if (!holdsDisplacedText(wrapper)) wrapper.remove()
  }
  // With no window the copy has scripting off, and serializes a noscript's text escaped:
  // parsed again, the markup that text holds would be words on the page. Parsed into
  // elements here, it is written out as the page's own document writes it.
  for (const noscript of copy.querySelectorAll("noscript")) {
    if (!noscript.firstElementChild) noscript.innerHTML = noscript.textContent ?? ""
  }
  return copy.outerHTML
}

function keepLeadingText(node: Node, budget: number) {
  let remaining = budget
  for (const child of Array.from(node.childNodes)) {
    if (remaining <= 0) {
      child.remove()
      continue
    }
    const length = (child.textContent ?? "").replace(/\s+/g, " ").length
    if (length > remaining) {
      keepLeadingText(child, remaining)
    }
    remaining -= length
  }
}

function flattenNestedTables(root: Element) {
  for (const table of Array.from(root.querySelectorAll<HTMLTableElement>("table table"))) {
    const block = table.ownerDocument.createElement("div")
    if (table.caption) {
      block.append(...table.caption.childNodes)
    }
    for (const row of Array.from(table.rows)) {
      for (const cell of Array.from(row.cells)) {
        const cellBlock = table.ownerDocument.createElement("div")
        cellBlock.append(...cell.childNodes)
        block.append(cellBlock)
      }
    }
    table.replaceWith(block)
  }
}

function prepareMarkdownSource(html: string, charLimit: number): string {
  const doc = new DOMParser().parseFromString(html, "text/html")
  keepLeadingText(doc.body, charLimit)
  flattenNestedTables(doc.body)
  return doc.body.innerHTML
}

/**
 * The page's main content as Markdown, from about its first `charLimit`
 * characters of text: the whole body's text where the page cannot be parsed.
 * With `withoutPageTranslation`, the page as it was before page translation
 * changed it, for a reader that wants what the page itself says.
 */
export async function extractPageMarkdown(
  charLimit: number,
  { withoutPageTranslation = false }: { withoutPageTranslation?: boolean } = {},
): Promise<string> {
  let sourceHtml: string | null = null
  try {
    const { default: Defuddle, createMarkdownContent } = await import("defuddle/full")
    if (withoutPageTranslation) sourceHtml = serializeSourceDocument()
    const snapshotDoc = createDefuddleSnapshotDocument(
      sourceHtml ?? document.documentElement.outerHTML,
    )
    if (withoutPageTranslation) {
      // Defuddle drops the first heading when it repeats the title.
      const sourceTitle = getSourceDocumentTitle()
      if (sourceTitle !== document.title) snapshotDoc.title = sourceTitle
    }
    const result = new Defuddle(snapshotDoc, {
      url: window.location.href,
      useAsync: false,
    }).parse()

    if (result.content) {
      return createMarkdownContent(
        prepareMarkdownSource(result.content, charLimit),
        window.location.href,
      )
    }
  } catch (error) {
    log.warn("Defuddle parsing failed, falling back to body text", { error })
  }
  const body = sourceHtml === null ? document.body : createDefuddleSnapshotDocument(sourceHtml).body
  return body?.textContent || ""
}

function splitUrlFragment(url: string): [base: string, fragment: string] {
  const index = url.indexOf("#")
  return index === -1 ? [url, ""] : [url.slice(0, index), url.slice(index + 1)]
}

/**
 * Whether a fragment points into the current document rather than naming an
 * app route: empty, "top", or the id of an element (or name of an `<a>`) on the
 * page — how HTML finds the "indicated part of the document".
 */
function isInPageFragment(fragment: string): boolean {
  if (fragment === "" || fragment.toLowerCase() === "top") {
    return true
  }

  const candidates = [fragment]
  try {
    candidates.push(decodeURIComponent(fragment))
  } catch {
    // A malformed escape cannot name an element; the raw form is still tried.
  }
  return candidates.some(
    (candidate) =>
      document.getElementById(candidate) !== null ||
      Array.from(document.getElementsByName(candidate)).some(
        (element) => element.localName === "a",
      ),
  )
}

/**
 * An in-page anchor jump (a table of contents, a footnote, scroll-spy) stays on
 * the same document, so it keeps the context. Rebuilding would re-parse the
 * whole page, read back the translations already inserted into it as page
 * content, and so re-key the summary and every later paragraph's cache entry.
 * Hash routes (`#/settings`, `#inbox/…`) name no element and still rebuild.
 */
function isInPageAnchorChange(cachedUrl: string, currentUrl: string): boolean {
  const [cachedBase, cachedFragment] = splitUrlFragment(cachedUrl)
  const [currentBase, currentFragment] = splitUrlFragment(currentUrl)
  return (
    cachedBase === currentBase &&
    isInPageFragment(cachedFragment) &&
    isInPageFragment(currentFragment)
  )
}

export async function getOrCreateWebPageContext(): Promise<CachedWebPageContext | null> {
  if (typeof window === "undefined" || typeof document === "undefined") return null

  const currentUrl = window.location.href
  if (cachedWebPageContext?.url === currentUrl) {
    return cachedWebPageContext
  }
  if (cachedWebPageContext && isInPageAnchorChange(cachedWebPageContext.url, currentUrl)) {
    cachedWebPageContext = { ...cachedWebPageContext, url: currentUrl }
    return cachedWebPageContext
  }
  if (
    pendingWebPageContext &&
    (pendingWebPageContext.url === currentUrl ||
      isInPageAnchorChange(pendingWebPageContext.url, currentUrl))
  ) {
    return await pendingWebPageContext.promise
  }

  const pending = { url: currentUrl, promise: buildWebPageContext(currentUrl) }
  pendingWebPageContext = pending
  try {
    const context = await pending.promise
    // A build started for a newer URL meanwhile is the one to keep.
    if (pendingWebPageContext === pending) {
      cachedWebPageContext = context
    }
    return context
  } finally {
    if (pendingWebPageContext === pending) {
      pendingWebPageContext = null
    }
  }
}

async function buildWebPageContext(url: string): Promise<CachedWebPageContext> {
  return {
    url,
    webTitle: getSourceDocumentTitle(),
    webDescription: getDocumentDescription(document),
    webContent: truncateWebPageContent(await extractPageMarkdown(WEB_PAGE_CONTENT_CHAR_LIMIT)),
  }
}
