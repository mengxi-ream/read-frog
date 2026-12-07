import { z } from "zod"
import { storageAdapter } from "@/utils/atoms/storage-adapter"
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
 * Not sent: a selection in a text field or an editor, which is the user's own writing; one in
 * Read Frog's own UI, such as a translation in the selection popover; and one over
 * SIDE_PANEL_SELECTION_MAX_LENGTH.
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
    const isLeftOut = (node: Node) => isInEditor(node) || isInReadFrogUi(node)
    if (
      text === lastSentText ||
      snapshot.textControl ||
      text.length > SIDE_PANEL_SELECTION_MAX_LENGTH ||
      ranges.some((range) => isLeftOut(range.startContainer) || isLeftOut(range.endContainer))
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
  listen(
    await storageAdapter
      .get(SIDE_PANEL_FOLLOW_SELECTION_STORAGE_KEY, false, followSelectionSchema)
      .catch(() => false),
  )

  return () => {
    unwatch()
    listen(false)
  }
}
