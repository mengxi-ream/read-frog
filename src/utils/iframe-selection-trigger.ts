import type { DeferredSelectionOpenDetail } from "./constants/selection"
import { DEFERRED_SELECTION_OPEN_EVENT, SELECTION_TOOLBAR_READY_EVENT } from "./constants/selection"
import { watchFingerSelection } from "./finger-selection"
import { isPhoneOrTabletBrowser } from "./side-panel"

interface PendingSelection extends DeferredSelectionOpenDetail {
  anchorNode: Node | null
  anchorOffset: number
  focusNode: Node | null
  focusOffset: number
}

interface IframeSelectionTriggerOptions {
  requestRuntime: () => Promise<boolean>
  isRuntimeInjected: () => boolean
}

/** No config read, DOM scan or UI bootstrap until a real selection gesture. */
export function registerIframeSelectionTrigger({
  requestRuntime,
  isRuntimeInjected,
}: IframeSelectionTriggerOptions): () => void {
  let disposed = false
  let requesting = false
  let granted = false
  let pending: PendingSelection | null = null
  let timeout: ReturnType<typeof setTimeout> | undefined

  const clearPending = () => {
    pending = null
    granted = false
    clearTimeout(timeout)
    timeout = undefined
  }

  const cleanup = () => {
    disposed = true
    clearPending()
    document.removeEventListener("mouseup", handleGesture)
    document.removeEventListener("keyup", handleGesture)
    window.removeEventListener(SELECTION_TOOLBAR_READY_EVENT, replaySelection)
    stopWatchingFinger?.()
    document.removeEventListener("pointerdown", noteTouch, { capture: true })
  }

  const replaySelection = () => {
    if (disposed || !granted || !window.__READ_FROG_SELECTION_TOOLBAR_READY__) return
    const selection = window.getSelection()
    // Never reopen a selection the user cleared or replaced during loading.
    if (
      pending &&
      selection?.toString() === pending.text &&
      selection.anchorNode === pending.anchorNode &&
      selection.anchorOffset === pending.anchorOffset &&
      selection.focusNode === pending.focusNode &&
      selection.focusOffset === pending.focusOffset
    ) {
      const { text, x, y } = pending
      window.dispatchEvent(
        new CustomEvent<DeferredSelectionOpenDetail>(DEFERRED_SELECTION_OPEN_EVENT, {
          detail: { text, x, y },
        }),
      )
    }
    // The full toolbar now owns subsequent gestures; release captured nodes.
    cleanup()
  }

  const handleGesture = (event: MouseEvent | KeyboardEvent) => {
    // Only a real user gesture should activate heavy runtime, not page-script events.
    if (!event.isTrusted) return
    const point =
      event instanceof MouseEvent || event.type === "mouseup"
        ? { x: (event as MouseEvent).clientX, y: (event as MouseEvent).clientY }
        : undefined
    takeSelection(point)
  }

  /** `at` is where the gesture ended, or undefined for the end of the selected text. */
  const takeSelection = (at: { x: number; y: number } | undefined) => {
    if (disposed || (isRuntimeInjected() && !pending)) return
    if (
      document.activeElement instanceof HTMLInputElement ||
      document.activeElement instanceof HTMLTextAreaElement
    )
      return
    const selection = window.getSelection()
    const text = selection?.toString()
    if (!selection || selection.isCollapsed || !selection.rangeCount || !text?.trim()) {
      pending = null
      return
    }
    let point = at
    if (!point) {
      const rect = selection.getRangeAt(0).getBoundingClientRect()
      point = { x: rect.right, y: rect.bottom }
    }
    pending = {
      text,
      ...point,
      anchorNode: selection.anchorNode,
      anchorOffset: selection.anchorOffset,
      focusNode: selection.focusNode,
      focusOffset: selection.focusOffset,
    }
    if (requesting || granted) return
    requesting = true
    // A failed injection must not retain a Range/node indefinitely.
    timeout = setTimeout(clearPending, 10000)
    void requestRuntime()
      .then((allowed) => {
        if (disposed) return
        if (!allowed) {
          clearPending()
          return
        }
        granted = true
        replaySelection()
      })
      .catch(clearPending)
      .finally(() => {
        requesting = false
      })
  }

  // A finger's selection ends with no event of its own. One made before the frame was touched is
  // the page's.
  let isTouched = false
  const noteTouch = () => {
    isTouched = true
  }
  const stopWatchingFinger = isPhoneOrTabletBrowser()
    ? watchFingerSelection(({ x, y }) => {
        if (isTouched) takeSelection({ x, y })
      })
    : undefined
  if (stopWatchingFinger) {
    document.addEventListener("pointerdown", noteTouch, { capture: true, once: true })
  }

  document.addEventListener("mouseup", handleGesture)
  document.addEventListener("keyup", handleGesture)
  window.addEventListener(SELECTION_TOOLBAR_READY_EVENT, replaySelection)
  return cleanup
}
