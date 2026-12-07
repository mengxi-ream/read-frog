import type { SelectionRangeSnapshot } from "../selection/utils"
import { z } from "zod"
import { storageAdapter } from "@/utils/atoms/storage-adapter"
import { getDeepActiveElement } from "@/utils/dom/active-element"
import { sendMessage } from "@/utils/message"
import { hasSidePanel, SIDE_PANEL_FOLLOW_SELECTION_STORAGE_KEY } from "@/utils/side-panel"
import { isInReadFrogUi, readSelectionSnapshot } from "../selection/utils"

const followSelectionSchema = z.boolean()

/** Whether a node is in an editor, such as a mail draft or a chat box: the user's own writing. */
function isInEditor(node: Node) {
  const element = node instanceof Element ? node : node.parentElement
  return element instanceof HTMLElement && element.isContentEditable
}

/**
 * Whether a node is a form field. Text selected in one is the user's own writing, or a value
 * such as a password's dots, a number or a date.
 */
function isFormField(node: Node | null | undefined) {
  return node instanceof HTMLInputElement || node instanceof HTMLTextAreaElement
}

/**
 * Whether a range of the selection is in something other than the page's text:
 * - a form field. Chrome reports a selection in one as a range around the field. So this also
 *   finds one in a closed shadow root, where the field's focus is out of sight.
 * - an editor, when the range lies in it. A triple-click's range runs on to where the next
 *   paragraph starts, which can be inside an editor right after it, such as the message box
 *   under a chat's last message.
 * - Read Frog's own UI, such as a translation in the selection popover.
 */
function isLeftOut({
  startContainer,
  startOffset,
  endContainer,
  endOffset,
}: SelectionRangeSnapshot) {
  return (
    (startContainer === endContainer &&
      endOffset === startOffset + 1 &&
      isFormField(startContainer.childNodes[startOffset])) ||
    (isInEditor(startContainer) && isInEditor(endContainer)) ||
    isInReadFrogUi(startContainer) ||
    isInReadFrogUi(endContainer)
  )
}

/**
 * How long a selection has to stay as it is after a release before it is sent. Each send
 * starts a request at every service the panel shows, and the clicks of a triple-click or a
 * run of Shift+Arrow presses come faster than this, so only the selection they end on goes.
 */
export const SIDE_PANEL_SELECTION_SETTLE_MS = 300

/**
 * The longest selection the panel is sent. Following translates without a click, so a
 * select-all of a long page (to copy it, say) mustn't go to every service. Longer text can
 * still be pasted into the panel and translated there.
 */
export const SIDE_PANEL_SELECTION_MAX_LENGTH = 5000

/**
 * While the side panel's Translate tool follows the page, sends each new text selection to
 * the panel once it settles after a mouse or key release. An open panel in this tab's window
 * translates it; with no panel open, nothing answers and the send is dropped. While the
 * switch is off, nothing listens.
 *
 * Not sent: a selection in a form field or an editor, which is the user's own writing or a value
 * such as a password's dots; one in Read Frog's own UI, such as a translation in the selection
 * popover; and one over SIDE_PANEL_SELECTION_MAX_LENGTH.
 *
 * It runs wherever the content runtime runs. In an iframe, that is only once the selection
 * toolbar has opened there, while the page is translated, or where a site rule starts the
 * runtime in every frame (see background/iframe-injection.ts). With the toolbar off, a
 * selection in an iframe on any other page is not sent.
 */
export async function bindSidePanelSelectionForwarding(doc: Document = document) {
  if (!hasSidePanel()) return () => {}

  // So a release that leaves the selection as it was (a click on a button or a scrollbar,
  // Cmd+C) doesn't send it again. Any change to the selection clears it, so the same text
  // selected anew is sent again.
  let lastSentText = ""
  let pressedInReadFrogUi = false
  let timer: ReturnType<typeof setTimeout> | undefined

  const cancelSend = () => {
    clearTimeout(timer)
    timer = undefined
  }

  const send = () => {
    timer = undefined
    // Read as the selection toolbar reads it: the browser's own text of a selection in or
    // across shadow roots can come back blank or cut short (#2385).
    const snapshot = readSelectionSnapshot(doc.getSelection())
    if (!snapshot) {
      lastSentText = ""
      return
    }

    const { text, ranges } = snapshot
    if (
      text === lastSentText ||
      text.length > SIDE_PANEL_SELECTION_MAX_LENGTH ||
      // While a form field has focus, the selection is the field's.
      isFormField(getDeepActiveElement(doc)) ||
      ranges.some((range) => isLeftOut(range))
    ) {
      return
    }

    lastSentText = text
    void Promise.resolve(sendMessage("sidePanelSelectionChanged", { text })).catch(() => {})
  }

  const sendOnceSettled = () => {
    cancelSend()
    timer = setTimeout(send, SIDE_PANEL_SELECTION_SETTLE_MS)
  }

  const handleMouseDown = (event: MouseEvent) => {
    if (event.button !== 0) return
    cancelSend()
    const [target] = event.composedPath()
    pressedInReadFrogUi = target instanceof Node && isInReadFrogUi(target)
  }

  const handleMouseUp = (event: MouseEvent) => {
    if (event.button !== 0) return
    // A press in Read Frog's UI clicks it or selects its text, neither of them page text.
    if (pressedInReadFrogUi) {
      pressedInReadFrogUi = false
      cancelSend()
      return
    }
    sendOnceSettled()
  }

  const handleSelectionChange = () => {
    lastSentText = ""
  }

  const listen = (on: boolean) => {
    doc.removeEventListener("selectionchange", handleSelectionChange)
    doc.removeEventListener("mousedown", handleMouseDown)
    doc.removeEventListener("mouseup", handleMouseUp)
    doc.removeEventListener("keydown", cancelSend)
    doc.removeEventListener("keyup", sendOnceSettled)
    cancelSend()
    lastSentText = ""
    pressedInReadFrogUi = false
    if (!on) return
    doc.addEventListener("selectionchange", handleSelectionChange)
    doc.addEventListener("mousedown", handleMouseDown)
    doc.addEventListener("mouseup", handleMouseUp)
    // A held Shift+Arrow repeats key presses with no release until the end.
    doc.addEventListener("keydown", cancelSend)
    doc.addEventListener("keyup", sendOnceSettled)
  }

  const unwatch = storageAdapter.watch<boolean>(SIDE_PANEL_FOLLOW_SELECTION_STORAGE_KEY, listen)
  const following = await storageAdapter
    .get(SIDE_PANEL_FOLLOW_SELECTION_STORAGE_KEY, false, followSelectionSchema)
    .catch(() => false)
  listen(following)
  // In an iframe, a selection can be what starts the runtime: on the first one there, the
  // selection toolbar's trigger asks for it (see iframe-selection-trigger.ts). So in an iframe,
  // the selection already made when this starts is sent too.
  const view = doc.defaultView
  if (following && view && view !== view.top) {
    sendOnceSettled()
  }

  return () => {
    unwatch()
    listen(false)
  }
}
