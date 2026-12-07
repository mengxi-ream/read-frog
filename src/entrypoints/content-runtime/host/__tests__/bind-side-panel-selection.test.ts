// @vitest-environment jsdom

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { fakeBrowser } from "wxt/testing/fake-browser"
import { storage } from "#imports"
import { REACT_SHADOW_HOST_CLASS } from "@/utils/constants/dom-labels"
import { SIDE_PANEL_FOLLOW_SELECTION_STORAGE_KEY } from "@/utils/side-panel"
import { createShadowSelection } from "../../selection/__tests__/composed-selection"
import {
  bindSidePanelSelectionForwarding,
  SIDE_PANEL_SELECTION_MAX_LENGTH,
  SIDE_PANEL_SELECTION_SETTLE_MS,
} from "../bind-side-panel-selection"

const { sendMessageMock } = vi.hoisted(() => ({
  sendMessageMock: vi.fn<(type: string, data: unknown) => Promise<void>>(),
}))

vi.mock("@/utils/message", () => ({
  sendMessage: sendMessageMock,
}))

const FOLLOW_KEY = `local:${SIDE_PANEL_FOLLOW_SELECTION_STORAGE_KEY}` as const

function select(text: string) {
  document.body.innerHTML = `<p id="text">${text}</p>`
  document.getSelection()?.selectAllChildren(document.getElementById("text")!)
}

function press(target: Node = document.body, button = 0) {
  target.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, composed: true, button }))
}

function release(type: "mouseup" | "keyup" = "mouseup", button = 0) {
  document.dispatchEvent(
    type === "mouseup"
      ? new MouseEvent("mouseup", { bubbles: true, button })
      : new KeyboardEvent("keyup", { bubbles: true }),
  )
}

/** A press and a release on the page that leave `text` selected. */
function selectWithMouse(text: string) {
  press()
  select(text)
  release()
}

async function settle() {
  await vi.advanceTimersByTimeAsync(SIDE_PANEL_SELECTION_SETTLE_MS)
}

const cleanups: Array<() => void> = []

async function bind() {
  const cleanup = await bindSidePanelSelectionForwarding()
  cleanups.push(cleanup)
  return cleanup
}

async function followThePage() {
  await storage.setItem(FOLLOW_KEY, true)
  return bind()
}

function renderReadFrogUi(text: string) {
  const host = document.createElement("div")
  host.className = REACT_SHADOW_HOST_CLASS
  document.body.append(host)
  const shadowRoot = host.attachShadow({ mode: "open" })
  shadowRoot.innerHTML = `<p>${text}</p>`
  return shadowRoot.querySelector("p")!
}

describe("bindSidePanelSelectionForwarding", () => {
  beforeEach(() => {
    fakeBrowser.reset()
    sendMessageMock.mockReset().mockResolvedValue(undefined)
    vi.useFakeTimers()
  })

  afterEach(() => {
    for (const cleanup of cleanups.splice(0)) cleanup()
    vi.useRealTimers()
    vi.restoreAllMocks()
    document.getSelection()?.removeAllRanges()
    document.body.innerHTML = ""
  })

  it("sends a new selection to the side panel once it settles", async () => {
    await followThePage()

    selectWithMouse("Hello world")
    await vi.advanceTimersByTimeAsync(SIDE_PANEL_SELECTION_SETTLE_MS - 1)
    expect(sendMessageMock).not.toHaveBeenCalled()

    await vi.advanceTimersByTimeAsync(1)
    expect(sendMessageMock).toHaveBeenCalledExactlyOnceWith("sidePanelSelectionChanged", {
      text: "Hello world",
    })
  })

  it("also sends a selection made with the keyboard", async () => {
    await followThePage()

    select("Shift and arrows")
    release("keyup")
    await settle()

    expect(sendMessageMock).toHaveBeenCalledExactlyOnceWith("sidePanelSelectionChanged", {
      text: "Shift and arrows",
    })
  })

  it("sends only the selection a triple-click ends on, not the word on the way", async () => {
    await followThePage()

    selectWithMouse("Triple")
    await vi.advanceTimersByTimeAsync(150)
    selectWithMouse("Triple-clicking selects the paragraph")
    await settle()

    expect(sendMessageMock).toHaveBeenCalledExactlyOnceWith("sidePanelSelectionChanged", {
      text: "Triple-clicking selects the paragraph",
    })
  })

  it("waits while a held Shift+Arrow keeps extending the selection", async () => {
    await followThePage()

    select("Shift")
    release("keyup")
    await vi.advanceTimersByTimeAsync(SIDE_PANEL_SELECTION_SETTLE_MS - 50)
    // Held down, the keys repeat with no release until the end.
    document.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, shiftKey: true }))
    select("Shift and arrows, held")
    await settle()
    expect(sendMessageMock).not.toHaveBeenCalled()

    release("keyup")
    await settle()
    expect(sendMessageMock).toHaveBeenCalledExactlyOnceWith("sidePanelSelectionChanged", {
      text: "Shift and arrows, held",
    })
  })

  it("sends nothing while the switch is off", async () => {
    await bind()

    selectWithMouse("Hello world")
    await settle()

    expect(sendMessageMock).not.toHaveBeenCalled()
  })

  it("starts when the switch turns on, and stops when the page is cleaned up", async () => {
    const cleanup = await bind()
    await storage.setItem(FOLLOW_KEY, true)
    await vi.waitFor(async () => {
      selectWithMouse("After switching on")
      await settle()
      expect(sendMessageMock).toHaveBeenCalledWith("sidePanelSelectionChanged", {
        text: "After switching on",
      })
    })

    cleanup()
    sendMessageMock.mockClear()
    selectWithMouse("After cleanup")
    await settle()

    expect(sendMessageMock).not.toHaveBeenCalled()
  })

  it("sends a selection once, not again on a release that leaves it as it was", async () => {
    await followThePage()

    selectWithMouse("Same text")
    await settle()
    // Cmd+C, then a release with no press on the page (a click on Read Frog's toolbar).
    release("keyup")
    await settle()
    release()
    await settle()

    expect(sendMessageMock).toHaveBeenCalledOnce()
  })

  it("doesn't send the selection again on a click that leaves it as it was", async () => {
    await followThePage()

    selectWithMouse("Same text")
    await settle()
    // A click on a button or an image keeps the selection, as one on a scrollbar does.
    document.body.insertAdjacentHTML("beforeend", '<button id="like">Like</button><img id="pic">')
    for (const id of ["like", "pic"]) {
      press(document.getElementById(id)!)
      release()
      await settle()
    }

    expect(sendMessageMock).toHaveBeenCalledOnce()
  })

  it("sends the same text again when it is selected anew", async () => {
    await followThePage()

    selectWithMouse("Same text")
    await settle()
    selectWithMouse("Same text")
    await settle()
    expect(sendMessageMock).toHaveBeenCalledTimes(2)

    // With the keyboard, after the selection was cleared.
    document.getSelection()?.removeAllRanges()
    release("keyup")
    await settle()
    select("Same text")
    release("keyup")
    await settle()
    expect(sendMessageMock).toHaveBeenCalledTimes(3)
  })

  it("ignores a right-click on the selection", async () => {
    await followThePage()

    selectWithMouse("Right-clicked")
    await settle()
    press(document.body, 2)
    release("mouseup", 2)
    await settle()

    expect(sendMessageMock).toHaveBeenCalledOnce()
  })

  it("ignores a release with nothing selected", async () => {
    await followThePage()

    document.body.innerHTML = "<p>Nothing selected</p>"
    release()
    await settle()

    expect(sendMessageMock).not.toHaveBeenCalled()
  })

  // https://github.com/mengxi-ream/read-frog/issues/2385
  it("reads a selection in a shadow root that the browser's own text leaves blank", async () => {
    await followThePage()
    const host = document.createElement("div")
    document.body.append(host)
    const shadowRoot = host.attachShadow({ mode: "open" })
    shadowRoot.innerHTML = "<p>I'm scared</p>"
    const text = shadowRoot.querySelector("p")!.firstChild!
    const { selection } = createShadowSelection(
      { startContainer: text, startOffset: 0, endContainer: text, endOffset: 10 },
      " \n",
    )
    vi.spyOn(document, "getSelection").mockReturnValue(selection)

    release("keyup")
    await settle()

    expect(sendMessageMock).toHaveBeenCalledExactlyOnceWith("sidePanelSelectionChanged", {
      text: "I'm scared",
    })
  })

  it("leaves out text selected in Read Frog's own UI, such as the popover's translation", async () => {
    await followThePage()
    const text = renderReadFrogUi("已经翻译好的文字").firstChild!
    const { selection } = createShadowSelection(
      { startContainer: text, startOffset: 0, endContainer: text, endOffset: 8 },
      "已经翻译好的文字",
    )
    vi.spyOn(document, "getSelection").mockReturnValue(selection)

    release("keyup")
    await settle()

    expect(sendMessageMock).not.toHaveBeenCalled()
  })

  it("leaves out a press and release in Read Frog's own UI", async () => {
    await followThePage()

    select("Page text")
    const translation = renderReadFrogUi("已经翻译好的文字")
    press(translation)
    release()
    await settle()

    expect(sendMessageMock).not.toHaveBeenCalled()
  })

  it("leaves out text selected in a text field, which is the user's own writing", async () => {
    await followThePage()
    document.body.innerHTML = "<textarea>A draft reply</textarea>"
    const textarea = document.querySelector("textarea")!
    textarea.focus()
    textarea.setSelectionRange(0, textarea.value.length)
    // Chrome's selection string includes the text selected in a text field.
    const caret = document.createRange()
    caret.setStart(document.body, 0)
    vi.spyOn(document, "getSelection").mockReturnValue({
      rangeCount: 1,
      getRangeAt: () => caret,
      toString: () => textarea.value,
    } as unknown as Selection)

    release("keyup")
    await settle()

    expect(sendMessageMock).not.toHaveBeenCalled()
  })

  it("leaves out text selected in an editor, such as a mail draft", async () => {
    await followThePage()
    document.body.innerHTML = '<div id="draft" contenteditable="true">A draft reply</div>'
    const draft = document.getElementById("draft")!
    // jsdom does not work out isContentEditable; a browser does.
    Object.defineProperty(draft, "isContentEditable", { value: true })
    document.getSelection()?.selectAllChildren(draft)

    release("keyup")
    await settle()

    expect(sendMessageMock).not.toHaveBeenCalled()
  })

  it("sends text from a read-only view of an editor, which is prose to read", async () => {
    await followThePage()
    document.body.innerHTML = '<div id="guide" contenteditable="false">A guide to read</div>'
    const guide = document.getElementById("guide")!
    Object.defineProperty(guide, "isContentEditable", { value: false })
    document.getSelection()?.selectAllChildren(guide)

    release("keyup")
    await settle()

    expect(sendMessageMock).toHaveBeenCalledExactlyOnceWith("sidePanelSelectionChanged", {
      text: "A guide to read",
    })
  })

  it("leaves out a selection too long to translate without a click, such as a select-all", async () => {
    await followThePage()

    select("a".repeat(SIDE_PANEL_SELECTION_MAX_LENGTH + 1))
    release("keyup")
    await settle()

    expect(sendMessageMock).not.toHaveBeenCalled()
  })

  it("drops the send quietly when no panel is open to answer", async () => {
    sendMessageMock.mockRejectedValue(new Error("Could not establish connection."))
    await followThePage()

    selectWithMouse("Nobody is listening")
    await settle()

    expect(sendMessageMock).toHaveBeenCalledOnce()
  })
})
