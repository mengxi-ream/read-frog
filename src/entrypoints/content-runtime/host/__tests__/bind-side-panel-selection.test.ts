// @vitest-environment jsdom

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { fakeBrowser } from "wxt/testing/fake-browser"
import { storage } from "#imports"
import { CONFIG_STORAGE_KEY, DEFAULT_CONFIG } from "@/utils/constants/config"
import { REACT_SHADOW_HOST_CLASS } from "@/utils/constants/dom-labels"
import { STARTED_FOR_SELECTION_WINDOW_KEY } from "@/utils/content-runtime/parts"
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

function setFollowSelection(followSelection: boolean) {
  return storage.setItem(`local:${CONFIG_STORAGE_KEY}`, {
    ...DEFAULT_CONFIG,
    sidePanel: { followSelection },
  })
}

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

async function bind(doc?: Document) {
  const cleanup = await bindSidePanelSelectionForwarding(doc)
  cleanups.push(cleanup)
  return cleanup
}

async function followThePage() {
  await setFollowSelection(true)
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
    delete (globalThis as Record<string, unknown>)[STARTED_FOR_SELECTION_WINDOW_KEY]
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
    await setFollowSelection(true)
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

  // Every write of the config reaches the binding, whatever it changed.
  it("keeps a selection on its way, and the one it sent, when another setting changes", async () => {
    await followThePage()
    const changeAnotherSetting = (theme: "dark" | "light") =>
      storage.setItem(`local:${CONFIG_STORAGE_KEY}`, {
        ...DEFAULT_CONFIG,
        theme,
        sidePanel: { followSelection: true },
      })

    selectWithMouse("On its way")
    await changeAnotherSetting("dark")
    await settle()
    expect(sendMessageMock).toHaveBeenCalledExactlyOnceWith("sidePanelSelectionChanged", {
      text: "On its way",
    })

    // A release that leaves the selection as it was still sends nothing.
    await changeAnotherSetting("light")
    await settle()
    release()
    await settle()
    expect(sendMessageMock).toHaveBeenCalledOnce()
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

  it("sends a paragraph whose triple-click runs on into an editor right after it", async () => {
    await followThePage()
    document.body.innerHTML =
      '<p id="text">The last message in a chat</p><div id="composer" contenteditable="true"><div>A draft</div></div>'
    const composer = document.getElementById("composer")!
    const draftLine = composer.firstElementChild!
    for (const element of [composer, draftLine]) {
      Object.defineProperty(element, "isContentEditable", { value: true })
    }
    // Chrome ends a triple-click's range where the next paragraph starts: here, in the editor.
    const tripleClicked = document.createRange()
    tripleClicked.setStart(document.getElementById("text")!.firstChild!, 0)
    tripleClicked.setEnd(draftLine, 0)
    document.getSelection()?.addRange(tripleClicked)

    release()
    await settle()

    expect(sendMessageMock).toHaveBeenCalledExactlyOnceWith("sidePanelSelectionChanged", {
      text: "The last message in a chat",
    })
  })

  it("leaves out a drag that runs on from page text into an editor's draft, as Firefox ends it", async () => {
    await followThePage()
    document.body.innerHTML =
      '<p id="text">The last message in a chat</p><div id="composer" contenteditable="true">My private draft reply</div>'
    const composer = document.getElementById("composer")!
    Object.defineProperty(composer, "isContentEditable", { value: true })
    const overshot = document.createRange()
    overshot.setStart(document.getElementById("text")!.firstChild!, 4)
    overshot.setEnd(composer.firstChild!, 10)
    document.getSelection()?.addRange(overshot)

    release()
    await settle()

    expect(sendMessageMock).not.toHaveBeenCalled()
  })

  it("leaves out a drag across a whole editor that holds a draft, from text above it to text below", async () => {
    await followThePage()
    document.body.innerHTML =
      '<p id="above">The last answer in a chat</p><div id="composer" contenteditable="true">My private draft reply</div><p id="below">Answers can be wrong</p>'
    Object.defineProperty(document.getElementById("composer")!, "isContentEditable", {
      value: true,
    })
    const across = document.createRange()
    across.setStart(document.getElementById("above")!.firstChild!, 4)
    across.setEnd(document.getElementById("below")!.firstChild!, 7)
    document.getSelection()?.addRange(across)

    release()
    await settle()

    expect(sendMessageMock).not.toHaveBeenCalled()
  })

  it("sends a drag across an empty editor, which holds no draft", async () => {
    await followThePage()
    document.body.innerHTML =
      '<p id="above">The last answer in a chat</p><div id="composer" contenteditable="true"><div><br></div></div><p id="below">Answers can be wrong</p>'
    const composer = document.getElementById("composer")!
    for (const element of [composer, composer.firstElementChild!]) {
      Object.defineProperty(element, "isContentEditable", { value: true })
    }
    const across = document.createRange()
    across.setStart(document.getElementById("above")!.firstChild!, 4)
    across.setEnd(document.getElementById("below")!.firstChild!, 7)
    document.getSelection()?.addRange(across)

    release()
    await settle()

    expect(sendMessageMock).toHaveBeenCalledExactlyOnceWith("sidePanelSelectionChanged", {
      text: across.toString(),
    })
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

  it("leaves out a password's dots, a number or a date selected in a form field", async () => {
    await followThePage()

    for (const [type, value, browserText] of [
      ["password", "hunter2secret", "•".repeat(13)],
      ["number", "42", "42"],
      ["date", "2026-12-06", "2026-12-06"],
      ["week", "2026-W49", "Week 49, 2026"],
    ]) {
      document.body.innerHTML = `<label>Field <input type="${type}" value="${value}"></label>`
      document.querySelector("input")!.focus()
      // Chrome reports the selection in a field as a range around it, with the field's text.
      const aroundField = document.createRange()
      aroundField.setStart(document.querySelector("label")!, 1)
      aroundField.setEnd(document.querySelector("label")!, 2)
      vi.spyOn(document, "getSelection").mockReturnValue({
        rangeCount: 1,
        getRangeAt: () => aroundField,
        toString: () => browserText,
      } as unknown as Selection)

      release("keyup")
      await settle()
    }

    expect(sendMessageMock).not.toHaveBeenCalled()
  })

  it("leaves out a field's text in a closed shadow root, where the field's focus is out of sight", async () => {
    await followThePage()
    const host = document.createElement("div")
    document.body.append(host)
    const shadowRoot = host.attachShadow({ mode: "closed" })
    shadowRoot.innerHTML = '<label>Password <input type="password" value="hunter2secret"></label>'
    shadowRoot.querySelector("input")!.focus()
    expect(document.activeElement).toBe(host)
    const aroundField = document.createRange()
    aroundField.setStart(shadowRoot.querySelector("label")!, 1)
    aroundField.setEnd(shadowRoot.querySelector("label")!, 2)
    vi.spyOn(document, "getSelection").mockReturnValue({
      rangeCount: 1,
      getRangeAt: () => aroundField,
      toString: () => "•".repeat(13),
    } as unknown as Selection)

    release("keyup")
    await settle()

    expect(sendMessageMock).not.toHaveBeenCalled()
  })

  function selectInFrame(text: string) {
    const frame = document.createElement("iframe")
    document.body.append(frame)
    const frameDocument = frame.contentDocument!
    frameDocument.body.innerHTML = `<p id="text">${text}</p>`
    frameDocument.getSelection()?.selectAllChildren(frameDocument.getElementById("text")!)
    return frameDocument
  }

  it("sends the selection an iframe's runtime was started for, made before it listened", async () => {
    await setFollowSelection(true)
    const frameDocument = selectInFrame("A message in a mail preview")
    // The selection toolbar's trigger asked the background for the runtime, which marks it.
    const frameGlobal = globalThis as Record<string, unknown>
    frameGlobal[STARTED_FOR_SELECTION_WINDOW_KEY] = true

    await bind(frameDocument)
    expect(frameGlobal[STARTED_FOR_SELECTION_WINDOW_KEY]).toBeUndefined()
    await settle()

    expect(sendMessageMock).toHaveBeenCalledExactlyOnceWith("sidePanelSelectionChanged", {
      text: "A message in a mail preview",
    })
  })

  it("doesn't send an old selection in an iframe whose runtime translating the page started", async () => {
    await setFollowSelection(true)
    const frameDocument = selectInFrame("Selected a while ago")

    await bind(frameDocument)
    await settle()

    expect(sendMessageMock).not.toHaveBeenCalled()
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
