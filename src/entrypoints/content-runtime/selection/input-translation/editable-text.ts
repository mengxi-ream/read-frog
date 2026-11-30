/**
 * The text of a rich input box as its user sees it: one line per block, and a
 * `<br>` inside a block starts a new line. A `<br>` that ends its block adds
 * nothing: it only holds an empty line open, as in ProseMirror, Lexical,
 * Draft.js, Slate and the browsers' own contenteditable.
 *
 * `innerText` puts two line breaks around every `<p>` and also counts that
 * placeholder, so one blank line reads as five line breaks in `<p>` editors
 * (ChatGPT) and three in `<div>` editors (Discord).
 */
export function readEditableText(root: Element): string {
  const lines: string[] = []
  let line: string | undefined

  const endLine = () => {
    if (line !== undefined) lines.push(line.replace(/\n$/, ""))
    line = undefined
  }

  const addText = (raw: string, collapsesSpace: boolean) => {
    // Slate fills empty lines and void spots with U+FEFF; it is never content.
    let text = raw.replaceAll("﻿", "")
    if (collapsesSpace) {
      // As rendered: a run of white space is one space, and none at a line start.
      text = text.replace(/[ \t\n\r\f]+/g, " ")
      if (line === undefined || /[ \n]$/.test(line)) text = text.replace(/^ /, "")
    }
    if (text) line = (line ?? "") + text
  }

  const visit = (element: Element) => {
    if (element.localName === "br") {
      line = `${line ?? ""}\n`
      return
    }
    const style = getComputedStyle(element)
    if (style.display === "none") return
    const isBlock = !/^(?:inline|ruby|contents)/.test(style.display)
    const collapsesSpace = /^(?:normal|nowrap)$/.test(style.whiteSpace)
    const showsText = style.visibility === "visible"
    if (isBlock) endLine()
    for (const child of element.childNodes) {
      if (child.nodeType === Node.ELEMENT_NODE) visit(child as Element)
      else if (child.nodeType === Node.TEXT_NODE && showsText) {
        addText(child.nodeValue ?? "", collapsesSpace)
      }
    }
    if (isBlock) endLine()
  }

  visit(root)
  endLine()
  return lines.join("\n")
}
