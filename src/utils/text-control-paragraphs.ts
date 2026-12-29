const ZERO_WIDTH_CHAR_REGEX = /\u200B/g
const WHITESPACE_REGEX = /\s+/g
const TEXT_CONTROL_PARAGRAPH_BREAK_REGEX = /(\n[^\S\n]*\n)/

export function normalizeParagraphText(value: string) {
  return value.replace(ZERO_WIDTH_CHAR_REGEX, "").replace(WHITESPACE_REGEX, " ").trim()
}

/**
 * Blank-line separated blocks of a text box's value that overlap the selection: the
 * paragraphs of a textarea on a web page, and of the translation hub's input, alike.
 * Without a selection API (an email input), the whole value counts as selected.
 */
export function collectTextControlParagraphs({
  value,
  selectionStart,
  selectionEnd,
}: {
  value: string
  selectionStart: number | null
  selectionEnd: number | null
}): string[] {
  const start = selectionStart ?? 0
  const end = selectionEnd ?? value.length
  const paragraphs: string[] = []
  let blockStart = 0

  for (const block of value.split(TEXT_CONTROL_PARAGRAPH_BREAK_REGEX)) {
    const blockEnd = blockStart + block.length
    const paragraph = normalizeParagraphText(block)
    if (paragraph !== "" && blockStart < end && blockEnd > start) {
      paragraphs.push(paragraph)
    }
    blockStart = blockEnd
  }

  return paragraphs
}
