import { getDeepActiveElement } from "@/utils/dom/active-element"
import { isDraftElement, replaceDraft } from "./editors/draft-js"
import { isLexicalElement, replaceLexical } from "./editors/lexical"
import { isSlateElement, replaceSlate } from "./editors/slate"

export function replaceText(text: string): boolean {
  const element = getDeepActiveElement()
  if (!element || !(element as HTMLElement).isContentEditable) return false

  if (isLexicalElement(element)) return replaceLexical(element, text)

  if (isSlateElement(element)) return replaceSlate(element, text)

  if (isDraftElement(element)) return replaceDraft(element, text)

  return replaceFallback(element as HTMLElement, text)
}

function replaceFallback(element: HTMLElement, text: string): boolean {
  element.focus()
  document.execCommand("selectAll")
  // One paragraph per line, made the way Enter makes it. Firefox inserts a "\n"
  // inside insertText as a raw line feed, which ProseMirror (ChatGPT) reads back
  // as a space; Chrome already splits insertText into paragraphs like this.
  return text
    .split(/\r\n|\r|\n/)
    .every(
      (line, index) =>
        (index === 0 || document.execCommand("insertParagraph")) &&
        (line === "" || document.execCommand("insertText", false, line)),
    )
}
