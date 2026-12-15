/**
 * A page's main content as Markdown, by Defuddle, in a context with a DOM:
 * the page itself (`extractPageMarkdown`), the offscreen document, or Firefox's
 * background page (Chat's `read_url`). Defuddle is loaded when it is first
 * needed, since a context that never reads a page has no use for it.
 */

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

/** Defuddle's content, cut to about its first `charLimit` characters of text, as Markdown takes it. */
export function prepareMarkdownSource(html: string, charLimit: number): string {
  const doc = new DOMParser().parseFromString(html, "text/html")
  keepLeadingText(doc.body, charLimit)
  flattenNestedTables(doc.body)
  return doc.body.innerHTML
}

export interface ReadablePage {
  title: string
  /** The page's main content as Markdown, its links written out in full. */
  markdown: string
}

/**
 * A page that was fetched rather than shown, as Markdown: `html` is the page's
 * markup and `url` the address it came from, which its relative links are
 * read against. The markup is parsed into a document that runs no script and
 * loads nothing. Where Defuddle finds no content, the body's text is the page.
 */
export async function htmlToReadablePage(
  html: string,
  url: string,
  charLimit: number,
): Promise<ReadablePage> {
  const doc = new DOMParser().parseFromString(html, "text/html")
  // Links Defuddle keeps relative are read against the page's own address.
  if (!doc.querySelector("base[href]")) {
    const base = doc.createElement("base")
    base.href = url
    doc.head.prepend(base)
  }
  // The title as the page has it, as `read_page` gives it: Defuddle's own
  // drops what it takes for the site's name, sometimes the page's.
  const title = doc.title.trim()
  try {
    const { default: Defuddle, createMarkdownContent } = await import("defuddle/full")
    const result = new Defuddle(doc, { url, useAsync: false }).parse()
    if (result.content) {
      return {
        title: title || result.title?.trim() || "",
        markdown: createMarkdownContent(prepareMarkdownSource(result.content, charLimit), url),
      }
    }
  } catch {
    // Read as the body's text below.
  }
  for (const element of doc.querySelectorAll("script, style, noscript, template")) element.remove()
  return { title, markdown: (doc.body?.textContent ?? "").slice(0, charLimit) }
}
