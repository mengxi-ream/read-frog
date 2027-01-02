import { getDeepActiveElement } from "@/utils/dom/active-element"

/**
 * Drops the page's selection, in a text box too. On a phone the system draws the handles and the
 * menu of a selection over everything, our own windows included.
 */
export function clearPageSelection(): void {
  const focused = getDeepActiveElement(document)
  if (focused instanceof HTMLInputElement || focused instanceof HTMLTextAreaElement) focused.blur()
  const selection = window.getSelection()
  if (selection && selection.rangeCount > 0) selection.removeAllRanges()
}
