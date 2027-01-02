import { useSyncExternalStore } from "react"
import { getDeepActiveElement } from "@/utils/dom/active-element"

/** With less of the screen's height left to the page than this, a keyboard has the rest. */
const PAGE_PART_WITHOUT_KEYBOARD = 0.6
/** All of the window shows with no keyboard, and no more than 0.6 of it with one. */
const WINDOW_PART_WITHOUT_KEYBOARD = 0.8

const TYPED_INPUTS = new Set(["text", "search", "url", "tel", "email", "password", "number"])

function takesText(element: Element | null): boolean {
  if (element instanceof HTMLInputElement)
    return TYPED_INPUTS.has(element.type) && !element.readOnly
  if (element instanceof HTMLTextAreaElement) return !element.readOnly
  return element instanceof HTMLElement && element.isContentEditable
}

function isWindowCovered(viewport: VisualViewport): boolean {
  // By the shape of what shows, which zooming in leaves as it is.
  const shape = viewport.height / viewport.width
  return shape < (window.innerHeight / window.innerWidth) * WINDOW_PART_WITHOUT_KEYBOARD
}

/**
 * Whether the phone's keyboard is up. No event says so, and `innerHeight` stays the same in Edge:
 * only the visual viewport gives way. Both signs are needed, as a page can have a text box focused
 * with no keyboard, and little height of its own in a split screen.
 */
function isKeyboardUp(): boolean {
  const viewport = window.visualViewport
  if (!viewport) return false
  // Zoomed in, the visual viewport is small with no keyboard: its height counts in page pixels.
  const height = viewport.height * viewport.scale
  if (height >= window.screen.height * PAGE_PART_WITHOUT_KEYBOARD) return false
  const focused = getDeepActiveElement(document)
  // What has the focus in a frame can't be seen from here: a text box, or a map that was tapped.
  return focused instanceof HTMLIFrameElement ? isWindowCovered(viewport) : takesText(focused)
}

function subscribe(listener: () => void): () => void {
  window.visualViewport?.addEventListener("resize", listener)
  document.addEventListener("focusin", listener)
  document.addEventListener("focusout", listener)
  return () => {
    window.visualViewport?.removeEventListener("resize", listener)
    document.removeEventListener("focusin", listener)
    document.removeEventListener("focusout", listener)
  }
}

const never = () => () => {}

/** Always false where `enabled` is, as on a computer, where nothing makes way for a keyboard. */
export function useKeyboardUp(enabled: boolean): boolean {
  return useSyncExternalStore(
    enabled ? subscribe : never,
    () => enabled && isKeyboardUp(),
    () => false,
  )
}
