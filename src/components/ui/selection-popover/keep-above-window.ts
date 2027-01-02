import { isInOverlayHost } from "@/utils/dom/overlay-host"
import { getSeenRect, isKeyboardOverPage } from "./use-selection-popover-layout"

/** Between the text and the window under it. */
const TEXT_CLEARANCE_PX = 16
/**
 * The top of the text stays in sight, on the screen and in each part that scrolls by itself. The end
 * of a long one doesn't come out then.
 */
const TOP_CLEARANCE_PX = 8

/** The page's text a window is about. Not a range: none says where the text in a text box is. */
export interface LookedUpText {
  /** The text itself, or its text box: what scrolls it is looked for from here. */
  node: Node
  /** How far it reaches on the screen now. Null while none of it is drawn. */
  measure: () => { top: number; bottom: number } | null
}

interface Scroller {
  element: Element
  /** The text is in something fixed or sticky, which this one can scroll behind. */
  isMaybeBehind: boolean
}

function getParent(node: Node): Element | null {
  const slot = node instanceof Element || node instanceof Text ? node.assignedSlot : null
  const tree = node.getRootNode()
  return slot ?? node.parentElement ?? (tree instanceof ShadowRoot ? tree.host : null)
}

function getScrollers(node: Node): Scroller[] {
  const scrollers: Scroller[] = []
  const root = document.documentElement
  // What <body> says of its overflow is for the whole page, unless <html> has one of its own.
  const isBodyForPage = getComputedStyle(root).overflow === "visible"
  let isMaybeBehind = false
  let element = node instanceof Element ? node : getParent(node)
  while (element && element !== root) {
    const { overflowY, position } = getComputedStyle(element)
    if (
      !(element === document.body && isBodyForPage) &&
      element.scrollHeight > element.clientHeight &&
      /auto|scroll/.test(overflowY)
    ) {
      scrollers.push({ element, isMaybeBehind })
    }
    isMaybeBehind ||= position === "fixed" || position === "sticky"
    element = getParent(element)
  }
  if (document.scrollingElement) {
    scrollers.push({ element: document.scrollingElement, isMaybeBehind })
  }
  return scrollers
}

/** Tried out, and taken back before anything is drawn. */
function movesText(scroller: Element, text: LookedUpText, step: number): boolean {
  const { scrollTop } = scroller
  const before = text.measure()?.top ?? 0
  scroller.scrollTo({ top: scrollTop + step, behavior: "instant" })
  const after = text.measure()?.top ?? 0
  scroller.scrollTo({ top: scrollTop, behavior: "instant" })
  return Math.abs(after - before) >= 1
}

/**
 * Scrolls the page so that the text a window is about stands above the window, which comes up from
 * the bottom of the screen and grows as its answer comes in. Once the reader scrolls the page
 * themselves, it is left where they put it, and so it is with the window dragged off the bottom.
 */
export function keepAboveWindow(
  shell: HTMLElement,
  text: LookedUpText,
  holdsBottomEdge: () => boolean,
): () => void {
  const controller = new AbortController()
  const { signal } = controller
  let frame: number | null = null
  // Tried once: in Edge another trial stops the scroll that is under way.
  const tried = new Map<Element, boolean>()

  const canMoveText = (scroller: Element, step: number): boolean => {
    const moves = tried.get(scroller) ?? movesText(scroller, text, step)
    tried.set(scroller, moves)
    return moves
  }

  const scroll = () => {
    frame = null
    // The window stands higher for as long as the keyboard is up: the page would go further for it
    // than it needs to, and not come back.
    if (!holdsBottomEdge() || isKeyboardOverPage()) return
    const place = text.measure()
    if (!place) return

    // Where the window ends up: it is still on its way there as it grows, or as the keyboard goes.
    const seen = getSeenRect()
    const windowTop = seen.bottom - shell.getBoundingClientRect().height
    let { top } = place
    let missing = Math.min(
      place.bottom + TEXT_CLEARANCE_PX - windowTop,
      top - TOP_CLEARANCE_PX - seen.top,
    )
    for (const { element: scroller, isMaybeBehind } of getScrollers(text.node)) {
      if (missing < 1) return
      const isPage = scroller === document.scrollingElement
      // Under CSS `zoom` an element scrolls by its own pixels, and the page by the screen's.
      const zoom = isPage ? 1 : (scroller.currentCSSZoom ?? 1)
      const left = (scroller.scrollHeight - scroller.clientHeight - scroller.scrollTop) * zoom
      // Further, and the text would be out at the top of what scrolls.
      const room = isPage ? missing : top - TOP_CLEARANCE_PX - scroller.getBoundingClientRect().top
      const step = Math.min(missing, left, room)
      if (step < 1 || (isMaybeBehind && !canMoveText(scroller, step / zoom))) continue
      // Not `scrollBy`: where that jumps, as it does with the phone's animations off, and the page is
      // zoomed in, Firefox for Android draws what is fixed to the window off by as much.
      scroller.scrollTo({ top: scroller.scrollTop + step / zoom, behavior: "smooth" })
      missing -= step
      top -= step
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
  // Not in the window, or in a list of its own, which lies beside it in the DOM.
  const stopForReader = (event: Event) => {
    if (!isInOverlayHost(event)) controller.abort()
  }
  for (const type of ["touchmove", "wheel"]) {
    document.addEventListener(type, stopForReader, { capture: true, passive: true, signal })
  }

  return () => controller.abort()
}
