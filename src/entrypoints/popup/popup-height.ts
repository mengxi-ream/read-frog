/**
 * Chrome sizes the popup window to its page's content, and an overlay (a drawer, a popover) is out
 * of flow: it neither grows the window nor fits in a short one. Holding the root at a minimum
 * height while the overlay is open makes the window grow to fit it; "" lets go.
 */
export function setPopupMinHeight(minHeight: string) {
  const root = document.getElementById("root")
  if (root) {
    root.style.minHeight = minHeight
  }
}
