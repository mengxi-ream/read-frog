import type { APICallError } from "ai"
import type { KeyboardEvent, MouseEvent } from "react"
import { ErrorButton } from "./error-button"
import { RetryButton } from "./retry-button"

/**
 * The error is often inside a link. A press on it must not open that, or what the page opens from
 * script.
 */
function keepFromPage(event: MouseEvent) {
  event.preventDefault()
  event.stopPropagation()
}

/**
 * Bluesky opens a post in a new tab as the middle button comes up, before there is a click. The
 * left one stays the page's: its drags end with that, and so does our click-and-hold.
 */
function keepMiddleButtonFromPage(event: MouseEvent) {
  if (event.button === 1) event.stopPropagation()
}

/**
 * Bluesky opens a post on Enter without a click. The default stays: it is what makes the key press
 * our button.
 */
function keepPressingKeysFromPage(event: KeyboardEvent) {
  if (event.key === "Enter" || event.key === " ") event.stopPropagation()
}

export function TranslationError({ nodes, error }: { nodes: ChildNode[]; error: APICallError }) {
  return (
    <div
      className="notranslate inline-flex items-center justify-center gap-1 px-1.5"
      onClick={keepFromPage}
      onAuxClick={keepFromPage}
      onMouseUp={keepMiddleButtonFromPage}
      onKeyDown={keepPressingKeysFromPage}
    >
      <RetryButton nodes={nodes} />
      <ErrorButton error={error} />
    </div>
  )
}
