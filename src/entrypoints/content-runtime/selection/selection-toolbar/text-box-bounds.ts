import type { SelectionVerticalBounds } from "./positioning"
import { measureTextControlOffset } from "@/utils/text-control-caret"

/**
 * Measures how far the text selected in a text box reaches, at each call: the box can have scrolled,
 * and the page with it. Its ranges can't say: Firefox has none or one without boxes, and Chromium's
 * is around the whole box. The text itself is laid out again only when the box has a new width.
 */
export function trackTextBoxSelection(
  textBox: HTMLInputElement | HTMLTextAreaElement,
  container: Node,
): () => SelectionVerticalBounds {
  const selectionStart = textBox.selectionStart ?? 0
  const selectionEnd = textBox.selectionEnd ?? 0
  let width: number | null = null
  let top = 0
  let bottom = 0

  return () => {
    const box = textBox.getBoundingClientRect()
    // One line, which is the box.
    if (textBox instanceof HTMLInputElement) return { top: box.top, bottom: box.bottom }

    if (textBox.clientWidth !== width) {
      width = textBox.clientWidth
      const start = measureTextControlOffset(textBox, selectionStart, "start", container)
      const end = measureTextControlOffset(textBox, selectionEnd, "end", container)
      top = start.top + textBox.scrollTop
      bottom = end.top + end.lineHeight + textBox.scrollTop
    }
    const scale = box.height / textBox.offsetHeight || 1
    // What the box has scrolled away isn't on the screen.
    const inBox = (y: number) =>
      Math.min(box.bottom, Math.max(box.top, box.top + (y - textBox.scrollTop) * scale))
    return { top: inBox(top), bottom: inBox(bottom) }
  }
}
