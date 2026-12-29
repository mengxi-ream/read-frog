type PopupOverlay = "simpleMode" | "translationSettings" | "usage"

const heights = new Map<PopupOverlay, number>()

function apply() {
  const root = document.getElementById("root")
  if (root) {
    root.style.minHeight = heights.size > 0 ? `${Math.max(...heights.values())}px` : ""
  }
}

/**
 * Chrome sizes the popup window to its page's content, and an overlay (a drawer, a popover) is out
 * of flow: it neither grows the window nor fits in a short one. Holding the root at a minimum
 * height while the overlay is open makes the window grow to fit it. Each overlay holds its own
 * height and the root takes the tallest, as one can open while another is still sliding out.
 */
export function holdPopupMinHeight(overlay: PopupOverlay, px: number) {
  heights.set(overlay, px)
  apply()
}

export function releasePopupMinHeight(overlay: PopupOverlay) {
  heights.delete(overlay)
  apply()
}
