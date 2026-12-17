// What the mirror copies of the textarea so its text wraps where the textarea's does.
const MIRRORED_PROPERTIES = [
  "boxSizing",
  "width",
  "paddingTop",
  "paddingRight",
  "paddingBottom",
  "paddingLeft",
  "borderTopWidth",
  "borderRightWidth",
  "borderBottomWidth",
  "borderLeftWidth",
  "borderStyle",
  "fontFamily",
  "fontSize",
  "fontStyle",
  "fontWeight",
  "fontStretch",
  "fontVariant",
  "fontFeatureSettings",
  "lineHeight",
  "letterSpacing",
  "wordSpacing",
  "textTransform",
  "textIndent",
  "tabSize",
  "direction",
] as const

export interface TextControlOffsetPosition {
  /** From the textarea's border box, scrolled as it is. */
  left: number
  top: number
  lineHeight: number
}

/**
 * Where the caret before the character at `offset` sits in a textarea: measured on a hidden copy
 * laid out the same way, as a textarea tells nothing about where its text is on screen. The copy
 * holds the text after `offset` too, inside the marker: an empty marker after a space that ends a
 * line stays at the end of that line, where the word after the space wrapped to the next one.
 */
export function measureTextControlOffset(
  textarea: HTMLTextAreaElement,
  offset: number,
): TextControlOffsetPosition {
  const style = getComputedStyle(textarea)
  const mirror = textarea.ownerDocument.createElement("div")
  for (const property of MIRRORED_PROPERTIES) {
    mirror.style[property] = style[property]
  }
  mirror.style.position = "absolute"
  mirror.style.visibility = "hidden"
  mirror.style.top = "0"
  mirror.style.left = "0"
  // A scrollbar narrows the lines where the platform's scrollbars take room.
  mirror.style.overflowY = textarea.scrollHeight > textarea.clientHeight ? "scroll" : "hidden"
  mirror.style.whiteSpace = "pre-wrap"
  mirror.style.overflowWrap = "break-word"
  mirror.textContent = textarea.value.slice(0, offset)

  const marker = textarea.ownerDocument.createElement("span")
  const rest = textarea.ownerDocument.createTextNode(textarea.value.slice(offset) || ".")
  marker.append(rest)
  mirror.append(marker)
  textarea.ownerDocument.body.append(mirror)

  // The caret before the marker's first character, not the marker's left end: in text that runs
  // right to left, the marker starts at its right end. Before a line break, where Chrome gives the
  // caret no box, the marker's left end is the caret.
  const caret = textarea.ownerDocument.createRange()
  caret.setStart(rest, 0)
  caret.collapse(true)
  const caretBox = caret.getBoundingClientRect()
  // The marker's offsets start inside the copy's border.
  const left =
    caretBox.height > 0
      ? caretBox.left - mirror.getBoundingClientRect().left
      : Number.parseFloat(style.borderLeftWidth) + marker.offsetLeft
  const lineHeight = Number.parseFloat(style.lineHeight)
  const position = {
    left: left - textarea.scrollLeft,
    top: Number.parseFloat(style.borderTopWidth) + marker.offsetTop - textarea.scrollTop,
    lineHeight: Number.isFinite(lineHeight)
      ? lineHeight
      : Number.parseFloat(style.fontSize) * 1.2 || marker.offsetHeight,
  }
  mirror.remove()
  return position
}
