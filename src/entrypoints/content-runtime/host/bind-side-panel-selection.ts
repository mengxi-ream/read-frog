import { z } from "zod"
import { storageAdapter } from "@/utils/atoms/storage-adapter"
import { sendMessage } from "@/utils/message"
import { hasSidePanel, SIDE_PANEL_FOLLOW_SELECTION_STORAGE_KEY } from "@/utils/side-panel"

const followSelectionSchema = z.boolean()

/**
 * While the side panel's Translate tool follows the page, sends each new text selection to
 * the panel when the mouse or a key is released. An open panel in this tab's window
 * translates it; with no panel open, nothing answers and the send is dropped. While the
 * switch is off, nothing listens.
 */
export async function bindSidePanelSelectionForwarding(doc: Document = document) {
  if (!hasSidePanel()) return () => {}

  let lastSentText = ""

  const forward = () => {
    // A frame later, so a click that cleared the selection reads as cleared.
    requestAnimationFrame(() => {
      const text = doc.getSelection()?.toString().trim() ?? ""
      if (!text || text === lastSentText) return
      lastSentText = text
      void Promise.resolve(sendMessage("sidePanelSelectionChanged", { text })).catch(() => {})
    })
  }

  const listen = (on: boolean) => {
    doc.removeEventListener("mouseup", forward)
    doc.removeEventListener("keyup", forward)
    lastSentText = ""
    if (!on) return
    doc.addEventListener("mouseup", forward)
    doc.addEventListener("keyup", forward)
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
