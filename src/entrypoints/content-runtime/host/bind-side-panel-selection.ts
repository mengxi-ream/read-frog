import type { SelectionRangeSnapshot } from "../selection/utils"
import {
  FOLLOW_SELECTION_SETTING,
  readMovedSetting,
  watchMovedSetting,
} from "@/utils/config/moved-settings"
import { STARTED_FOR_SELECTION_WINDOW_KEY } from "@/utils/content-runtime/parts"
import { getDeepActiveElement } from "@/utils/dom/active-element"
import { sendMessage } from "@/utils/message"
import { isPhoneOrTabletBrowser } from "@/utils/side-panel"
import { isInReadFrogUi, readSelectionSnapshot, toLiveRange } from "../selection/utils"

/**
 * The editor a node is in, such as a mail draft or a chat box, whose text is the user's own
 * writing: the outermost editable element around it.
 */
function getEditor(node: Node): HTMLElement | null {
  const element = node instanceof Element ? node : node.parentElement
  if (!(element instanceof HTMLElement) || !element.isContentEditable) return null
  let editor = element
  while (editor.parentElement instanceof HTMLElement && editor.parentElement.isContentEditable) {
    editor = editor.parentElement
  }
  return editor
}

/** The editors a live range reaches into beyond its ends, such as one it runs across whole. */
function getEditorsWithin(range: Range) {
  const root = range.commonAncestorContainer
  if (!(root instanceof Element || root instanceof Document || root instanceof DocumentFragment)) {
    return []
  }
  return [...root.querySelectorAll("[contenteditable]")].filter(
    (element): element is HTMLElement =>
      getEditor(element) === element && range.intersectsNode(element),
  )
}

/** Whether the part of a live range inside an editor holds text. */
function holdsTextIn(range: Range, editor: HTMLElement) {
  const editorContents = editor.ownerDocument.createRange()
  editorContents.selectNodeContents(editor)
  const part = range.cloneRange()
  if (part.compareBoundaryPoints(Range.START_TO_START, editorContents) < 0) {
    part.setStart(editor, 0)
  }
  if (part.compareBoundaryPoints(Range.END_TO_END, editorContents) > 0) {
    part.setEnd(editor, editor.childNodes.length)
  }
  return part.toString().trim() !== ""
}

/**
 * Whether a range holds text in an editor: in one at either of its ends, or in one it runs
 * across, such as the message box between a chat's last answer and the line under it. A range
 * that only reaches an editor's start holds none of its text: a triple-click's range runs on
 * to where the next paragraph starts, which can be inside an editor right after it, such as
 * the message box under a chat's last message. Across shadow roots, where no live Range
 * reaches, only the editors at its ends are looked at.
 */
function holdsEditorText(range: SelectionRangeSnapshot) {
  const { startContainer, startOffset, endContainer, endOffset } = range
  const startEditor = getEditor(startContainer)
  const endEditor = getEditor(endContainer)
  try {
    if (startContainer.getRootNode() === endContainer.getRootNode()) {
      const live = toLiveRange(range)
      return [startEditor, endEditor, ...getEditorsWithin(live)].some(
        (editor) => editor !== null && holdsTextIn(live, editor),
      )
    }
    const holdsText = (from: [Node, number], to: [Node, number]) => {
      const part = from[0].ownerDocument?.createRange() ?? document.createRange()
      part.setStart(...from)
      part.setEnd(...to)
      return part.toString().trim() !== ""
    }
    return (
      (startEditor !== null &&
        holdsText([startContainer, startOffset], [startEditor, startEditor.childNodes.length])) ||
      (endEditor !== null && holdsText([endEditor, 0], [endContainer, endOffset]))
    )
  } catch {
    // No Range can be placed on an end that Firefox counts among a slot's assigned nodes.
    // Whether the part holds the user's writing can't be told then, so it counts as if it did.
    return true
  }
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
 * - an editor, where the range holds text (see holdsEditorText).
 * - Read Frog's own UI, such as a translation in the selection popover.
 */
function isLeftOut(range: SelectionRangeSnapshot) {
  const { startContainer, startOffset, endContainer, endOffset } = range
  return (
    (startContainer === endContainer &&
      endOffset === startOffset + 1 &&
      isFormField(startContainer.childNodes[startOffset])) ||
    holdsEditorText(range) ||
    isInReadFrogUi(startContainer) ||
    isInReadFrogUi(endContainer)
  )
}

/**
 * Whether this frame's runtime was started for a selection already made in it, which the
 * background marks (see STARTED_FOR_SELECTION_WINDOW_KEY). The mark is taken, so it is read
 * once.
 */
function takeStartedForSelection() {
  const frameGlobal = globalThis as Record<string, unknown>
  const startedForSelection = frameGlobal[STARTED_FOR_SELECTION_WINDOW_KEY] === true
  delete frameGlobal[STARTED_FOR_SELECTION_WINDOW_KEY]
  return startedForSelection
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
 * the panel once it settles after a mouse or key release. Chrome's open panel in this tab's
 * window translates it, and so does the panel in this tab's page, which the background hands it
 * to (background/in-page-panel.ts); with neither open, nothing follows it. While the switch is
 * off, nothing listens.
 *
 * Not sent: a selection in a form field, or one holding an editor's text, which is the user's
 * own writing or a value such as a password's dots; one in Read Frog's own UI, such as a
 * translation in the selection popover; and one over SIDE_PANEL_SELECTION_MAX_LENGTH.
 *
 * It runs where the content runtime's host part runs. In an iframe, that is from when one of
 * these starts it there (see background/iframe-injection.ts), or from when the frame has a size
 * if that comes later (loader.content.ts), until the frame's page is gone:
 * - the first selection in a same-origin iframe while the selection toolbar works there, for
 *   which the toolbar's trigger asks for the runtime. That selection is sent too.
 * - translating the page, in every frame of the tab then and in frames that load while it's
 *   on. Turning translation off leaves the runtime running.
 * - the first paragraph translated in the top frame (hover translation), in every frame of the
 *   tab then.
 * - a site rule with injectIntoIframes.
 * - a section of Read Frog's ebook reader (ebook-section.content.ts).
 * In any other iframe, such as one from another site on a page never translated, nothing is
 * sent.
 */
export async function bindSidePanelSelectionForwarding(doc: Document = document) {
  const startedForSelection = takeStartedForSelection()
  // On a phone the open panel covers the page: nothing is selected beside it.
  if (isPhoneOrTabletBrowser()) return () => {}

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

  // Every write of the config comes here: the listeners are bound again only
  // when the switch itself changed, as binding drops a selection on its way.
  let following = false
  const follow = (on: boolean) => {
    if (on === following) return
    following = on
    listen(on)
  }
  const unwatch = watchMovedSetting(FOLLOW_SELECTION_SETTING, follow)
  follow(await readMovedSetting(FOLLOW_SELECTION_SETTING).catch(() => false))
  // The selection this runtime was started for was made before it listened.
  if (following && startedForSelection) {
    sendOnceSettled()
  }

  return () => {
    unwatch()
    listen(false)
  }
}
