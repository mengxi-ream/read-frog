import { isKeyboardOverPage } from "./use-selection-popover-layout"

/** Between the text and the window under it. */
const TEXT_CLEARANCE_PX = 16
/** The top of a long text stays on the screen, though its end doesn't come out then. */
const TOP_CLEARANCE_PX = 8

function getScrollers(node: Node): Element[] {
  const scrollers: Element[] = []
  let element = node instanceof Element ? node : node.parentElement
  while (element && element !== document.body && element !== document.documentElement) {
    if (
      element.scrollHeight > element.clientHeight &&
      /auto|scroll/.test(getComputedStyle(element).overflowY)
    ) {
      scrollers.push(element)
    }
    const root: Node = element.getRootNode()
    element = element.parentElement ?? (root instanceof ShadowRoot ? root.host : null)
  }
  if (document.scrollingElement) scrollers.push(document.scrollingElement)
  return scrollers
}

/**
 * Scrolls the page so that the text a window is about stands above the window, which comes up from
 * the bottom of the screen and grows as its answer comes in. Once the reader scrolls the page
 * themselves, it is left where they put it, and so it is with the window dragged off the bottom.
 */
export function keepAboveWindow(
  shell: HTMLElement,
  readRange: () => Range | null,
  holdsBottomEdge: () => boolean,
): () => void {
  const controller = new AbortController()
  const { signal } = controller
  let frame: number | null = null

  const scroll = () => {
    frame = null
    // With the keyboard up, Firefox draws what is fixed to the window off by as much as a script
    // scrolls the page.
    if (!holdsBottomEdge() || isKeyboardOverPage()) return
    const range = readRange()
    const rects = range ? [...range.getClientRects()].filter((rect) => rect.height > 0) : []
    const first = rects[0]
    const last = rects.at(-1)
    const layer = shell.offsetParent
    if (!range || !first || !last || !layer) return

    // Where the window ends up: it is still on its way there as it grows.
    const windowTop = layer.getBoundingClientRect().bottom - shell.getBoundingClientRect().height
    let missing = Math.min(
      last.bottom + TEXT_CLEARANCE_PX - windowTop,
      first.top - TOP_CLEARANCE_PX,
    )
    for (const scroller of getScrollers(range.startContainer)) {
      if (missing < 1) return
      // Under CSS `zoom` an element scrolls by its own pixels, and the page by the screen's.
      const zoom = scroller === document.scrollingElement ? 1 : (scroller.currentCSSZoom ?? 1)
      const left = (scroller.scrollHeight - scroller.clientHeight - scroller.scrollTop) * zoom
      const step = Math.min(missing, left)
      if (step < 1) continue
      scroller.scrollBy({ top: step / zoom, behavior: "smooth" })
      missing -= step
    }
  }

  const scheduleScroll = () => {
    frame ??= requestAnimationFrame(scroll)
  }
  const observer = new ResizeObserver(scheduleScroll)
  observer.observe(shell)
  // The keyboard going away.
  window.visualViewport?.addEventListener("resize", scheduleScroll, { signal })
  signal.addEventListener("abort", () => {
    observer.disconnect()
    if (frame !== null) cancelAnimationFrame(frame)
  })
  document.addEventListener(
    "touchmove",
    (event) => {
      if (!event.composedPath().includes(shell)) controller.abort()
    },
    { capture: true, passive: true, signal },
  )

  return () => controller.abort()
}
