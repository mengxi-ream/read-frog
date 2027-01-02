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
  /** From the textarea's border box, scrolled as it is, in the textarea's own CSS pixels. */
  left: number
  top: number
  lineHeight: number
}

function measureCaret(text: Text, at: number) {
  const caret = text.ownerDocument.createRange()
  caret.setStart(text, at)
  caret.collapse(true)
  return caret.getBoundingClientRect()
}

/**
 * Where a selection's edge at `offset` sits in a textarea: measured on a hidden copy laid out the
 * same way, as a textarea tells nothing about where its text is on screen. A start is the caret
 * before the character at `offset`, an end the caret after the last character before it, line
 * breaks aside: the two are apart where a line wraps or the text changes direction. The copy holds
 * the text after `offset` too, inside the marker, so a start after a space that ends a line is on
 * the next line, where the word after the space wrapped to. The copy goes into `container`: our own
 * shadow root, where the page is not ours to put anything in.
 */
export function measureTextControlOffset(
  textarea: HTMLTextAreaElement,
  offset: number,
  edge: "start" | "end",
  container: Node = textarea.ownerDocument.body,
): TextControlOffsetPosition {
  const { value } = textarea
  const doc = textarea.ownerDocument
  const style = getComputedStyle(textarea)
  const mirror = doc.createElement("div")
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
  const before = doc.createTextNode(value.slice(0, offset))
  const marker = doc.createElement("span")
  const rest = doc.createTextNode(value.slice(offset) || ".")
  marker.append(rest)
  mirror.append(before, marker)
  container.appendChild(mirror)

  const mirrorBox = mirror.getBoundingClientRect()
  // On a page that zooms itself with CSS, rects are in the screen's pixels.
  const zoom = mirror.currentCSSZoom || 1
  const fromMirror = (box: DOMRect) =>
    box.height > 0
      ? { left: (box.left - mirrorBox.left) / zoom, top: (box.top - mirrorBox.top) / zoom }
      : null
  const last = value.slice(0, offset).replace(/\n+$/, "").length
  const afterLast = edge === "end" && last > 0 ? fromMirror(measureCaret(before, last)) : null
  const caret = afterLast ?? {
    // The caret before the marker's first character, not the marker's left end: in text that runs
    // right to left, the marker starts at its right end. Before a line break, where Chrome gives
    // the caret no box, the marker's left end is the caret. The marker's offsets start inside the
    // copy's border.
    left:
      fromMirror(measureCaret(rest, 0))?.left ??
      Number.parseFloat(style.borderLeftWidth) + marker.offsetLeft,
    top: Number.parseFloat(style.borderTopWidth) + marker.offsetTop,
  }
  const lineHeight = Number.parseFloat(style.lineHeight)
  const position = {
    left: caret.left - textarea.scrollLeft,
    top: caret.top - textarea.scrollTop,
    lineHeight: Number.isFinite(lineHeight)
      ? lineHeight
      : Number.parseFloat(style.fontSize) * 1.2 || marker.offsetHeight,
  }
  mirror.remove()
  return position
}
