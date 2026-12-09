import type { WebPageContext } from "@/types/content"
import { getSourceDocumentTitle } from "@/utils/content/document-title"
import { getDocumentDescription } from "@/utils/content/metadata"
import { createLogger } from "@/utils/logging/logger"
import { truncateWebPageContent, WEB_PAGE_CONTENT_CHAR_LIMIT } from "./webpage-content"

const log = createLogger("host/translate/webpage-context")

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

function createDefuddleSnapshotDocument() {
  const clonedDoc = document.implementation.createHTMLDocument(document.title)
  clonedDoc.documentElement.innerHTML = document.documentElement.outerHTML
  return clonedDoc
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
 */
export async function extractPageMarkdown(charLimit: number): Promise<string> {
  try {
    const { default: Defuddle, createMarkdownContent } = await import("defuddle/full")
    const snapshotDoc = createDefuddleSnapshotDocument()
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
  return document.body?.textContent || ""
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
