import { useSyncExternalStore } from "react"
import { getDeepActiveElement } from "@/utils/dom/active-element"

/** With less of the screen's height left to the page than this, a keyboard has the rest. */
const PAGE_PART_WITHOUT_KEYBOARD = 0.6

const TYPED_INPUTS = new Set(["text", "search", "url", "tel", "email", "password", "number"])

function takesText(element: Element | null): boolean {
  if (element instanceof HTMLInputElement)
    return TYPED_INPUTS.has(element.type) && !element.readOnly
  if (element instanceof HTMLTextAreaElement) return !element.readOnly
  // A frame's own text box can't be seen from here.
  if (element instanceof HTMLIFrameElement) return true
  return element instanceof HTMLElement && element.isContentEditable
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
  return (
    height < window.screen.height * PAGE_PART_WITHOUT_KEYBOARD &&
    takesText(getDeepActiveElement(document))
  )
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

/** Always false where `enabled` is: a computer has no keyboard on its screen. */
export function useKeyboardUp(enabled: boolean): boolean {
  return useSyncExternalStore(
    enabled ? subscribe : never,
    () => enabled && isKeyboardUp(),
    () => false,
  )
}
