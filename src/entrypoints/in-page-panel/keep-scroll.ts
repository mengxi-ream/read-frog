/** A text box always does, though Firefox says its overflow is `visible`. */
function scrolls(element: Element, overflow: string): boolean {
  return /auto|scroll/.test(overflow) || element instanceof HTMLTextAreaElement
}

/** Whether something around `target` has more to show the way the finger goes. */
function hasRoomToScroll(target: EventTarget | null, sideways: boolean): boolean {
  let element = target instanceof Element ? target : null
  while (element) {
    const { overflowX, overflowY } = getComputedStyle(element)
    const hasRoom = sideways
      ? scrolls(element, overflowX) && element.scrollWidth > element.clientWidth
      : scrolls(element, overflowY) && element.scrollHeight > element.clientHeight
    if (hasRoom) return true
    element = element.parentElement
  }
  return false
}

/**
 * Keeps a finger on the panel from scrolling the page behind it, or zooming it. Where something
 * scrolls, `overscroll-behavior` (index.html) stops it at its end. That says nothing where nothing
 * does, as in a new conversation, and the finger would move the page.
 *
 * `touches` can be trusted here: the finger that Edge for Android keeps in it after a zoom
 * (utils/dom/fingers-down.ts) is in the page's list, not in this frame's.
 */
export function keepScrollInPanel() {
  let startX = 0
  let startY = 0
  document.addEventListener(
    "touchstart",
    ({ touches }) => {
      startX = touches[0]!.clientX
      startY = touches[0]!.clientY
    },
    { passive: true },
  )
  document.addEventListener(
    "touchmove",
    (event) => {
      if (!event.cancelable) return
      const [finger, second] = event.touches
      const sideways = Math.abs(finger!.clientX - startX) > Math.abs(finger!.clientY - startY)
      if (second || !hasRoomToScroll(event.target, sideways)) event.preventDefault()
    },
    { passive: false },
  )
}
