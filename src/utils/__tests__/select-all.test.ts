// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import {
  PROTECTED_FRAME_HOST,
  PROTECTED_HOST_ATTRIBUTE,
  protectSelectAllShadowRoot,
} from "../select-all"

// Each call adds a window listener that outlives its test, so every test mounts
// new hosts. The selection toolbar and the floating button each protect their
// own host, from separate content scripts, so most tests protect two.
function createHost(tagName: string) {
  const shadowHost = document.createElement(tagName)
  const wrapper = document.createElement("div")
  const label = document.createElement("p")
  label.textContent = `${tagName} text`
  const button = document.createElement("button")
  const input = document.createElement("input")
  wrapper.append(label, button, input)
  shadowHost.attachShadow({ mode: "open" }).append(wrapper)
  document.body.append(shadowHost)
  return { shadowHost, wrapper, button, input }
}

function protect(host: ReturnType<typeof createHost>) {
  protectSelectAllShadowRoot(host.shadowHost, host.wrapper)
}

function hover({ shadowHost }: ReturnType<typeof createHost>) {
  const matches = shadowHost.matches.bind(shadowHost)
  vi.spyOn(shadowHost, "matches").mockImplementation(
    (selector) => selector === ":hover" || matches(selector),
  )
}

function pressSelectAll() {
  const event = new KeyboardEvent("keydown", {
    key: "a",
    ctrlKey: true,
    bubbles: true,
    cancelable: true,
  })
  document.body.dispatchEvent(event)
  return event
}

describe("protectSelectAllShadowRoot", () => {
  let article: HTMLElement

  beforeEach(() => {
    vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => {
      callback(0)
      return 0
    })
    article = document.createElement("article")
    article.textContent = "Article text"
    document.body.append(article)
  })

  afterEach(() => {
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
    ;(document.activeElement as HTMLElement | null)?.blur()
    window.getSelection()?.removeAllRanges()
    document.head.replaceChildren()
    for (const child of [...document.documentElement.children]) {
      if (child !== document.head && child !== document.body) child.remove()
    }
    document.body.className = ""
    document.body.replaceChildren()
  })

  it.each([
    ["the toolbar's listener runs first", false],
    ["the floating button's listener runs first", true],
  ])("selects the page without any Read Frog UI when %s", (_, floatingButtonFirst) => {
    const toolbar = createHost("read-frog-selection")
    const floatingButton = createHost("read-frog")
    for (const host of floatingButtonFirst
      ? [floatingButton, toolbar]
      : [toolbar, floatingButton]) {
      protect(host)
    }

    const event = pressSelectAll()

    const selection = window.getSelection()!
    const range = selection.getRangeAt(0)
    expect(event.defaultPrevented).toBe(true)
    expect(range.intersectsNode(article)).toBe(true)
    expect(range.intersectsNode(toolbar.shadowHost)).toBe(false)
    expect(range.intersectsNode(floatingButton.shadowHost)).toBe(false)
  })

  it("selects only the Read Frog UI under the pointer, whichever listener runs last", () => {
    const toolbar = createHost("read-frog-selection")
    const floatingButton = createHost("read-frog")
    protect(toolbar)
    protect(floatingButton)
    hover(toolbar)
    // jsdom drops a range inside a shadow root, as the spec says; Chrome keeps it.
    const addRange = vi.spyOn(Selection.prototype, "addRange")

    const event = pressSelectAll()

    expect(event.defaultPrevented).toBe(true)
    expect(addRange).toHaveBeenCalledTimes(1)
    const range = addRange.mock.calls[0]![0]
    expect(range.startContainer).toBe(toolbar.wrapper)
    expect(range.toString()).toBe("read-frog-selection text")
  })

  // Firefox counts the pointer over the side panel's frame as over the frame's host.
  it("selects the page without the side panel in it while the pointer is over the panel", () => {
    const toolbar = createHost("read-frog-selection")
    protect(toolbar)
    const panel = createHost("read-frog-side-panel")
    panel.shadowHost.setAttribute(PROTECTED_HOST_ATTRIBUTE, PROTECTED_FRAME_HOST)
    hover(panel)

    const event = pressSelectAll()

    const range = window.getSelection()!.getRangeAt(0)
    expect(event.defaultPrevented).toBe(true)
    expect(range.intersectsNode(article)).toBe(true)
    expect(range.intersectsNode(toolbar.shadowHost)).toBe(false)
    expect(range.intersectsNode(panel.shadowHost)).toBe(false)
  })

  // Opening the translation card puts the focus on one of its buttons.
  it("selects the page without any Read Frog UI while a button in it has the focus", () => {
    const toolbar = createHost("read-frog-selection")
    const floatingButton = createHost("read-frog")
    protect(toolbar)
    protect(floatingButton)
    toolbar.button.focus()
    expect(document.activeElement).toBe(toolbar.shadowHost)

    const event = pressSelectAll()

    const range = window.getSelection()!.getRangeAt(0)
    expect(event.defaultPrevented).toBe(true)
    expect(range.intersectsNode(article)).toBe(true)
    expect(range.intersectsNode(toolbar.shadowHost)).toBe(false)
    expect(range.intersectsNode(floatingButton.shadowHost)).toBe(false)
  })

  it("selects a reader mode's content beside a hidden <body> (#2370)", () => {
    // SimpRead hides <body> with a class and shows its copy of the article
    // under <html>; keepShadowHostRendered moves the hosts there too.
    const readerStyle = document.createElement("style")
    readerStyle.textContent = ".simpread-hidden { display: none; }"
    document.head.append(readerStyle)
    document.body.classList.add("simpread-hidden")
    const reader = document.createElement("sr-read")
    reader.textContent = "Reader text"
    const toolbar = createHost("read-frog-selection")
    const floatingButton = createHost("read-frog")
    document.documentElement.append(reader, toolbar.shadowHost, floatingButton.shadowHost)
    protect(toolbar)
    protect(floatingButton)

    const event = pressSelectAll()

    const range = window.getSelection()!.getRangeAt(0)
    expect(event.defaultPrevented).toBe(true)
    expect(range.intersectsNode(reader)).toBe(true)
    expect(range.intersectsNode(article)).toBe(false)
    expect(range.intersectsNode(document.head)).toBe(false)
    expect(range.intersectsNode(toolbar.shadowHost)).toBe(false)
    expect(range.intersectsNode(floatingButton.shadowHost)).toBe(false)
  })

  // jsdom keeps only the first range of a selection, as Chrome does.
  it("selects page content added after the Read Frog UI (#2563)", () => {
    const toolbar = createHost("read-frog-selection")
    const floatingButton = createHost("read-frog")
    protect(toolbar)
    protect(floatingButton)
    const banner = document.createElement("div")
    banner.textContent = "Banner text"
    document.body.insertBefore(banner, floatingButton.shadowHost)
    const loginPrompt = document.createElement("div")
    loginPrompt.textContent = "Login prompt text"
    document.body.append(loginPrompt)

    const event = pressSelectAll()

    const selection = window.getSelection()!
    const range = selection.getRangeAt(0)
    expect(event.defaultPrevented).toBe(true)
    expect(selection.rangeCount).toBe(1)
    expect(range.toString()).toBe("Article textBanner textLogin prompt text")
    expect(range.intersectsNode(toolbar.shadowHost)).toBe(false)
    expect(range.intersectsNode(floatingButton.shadowHost)).toBe(false)
    expect([...document.body.children].slice(-2)).toEqual([
      toolbar.shadowHost,
      floatingButton.shadowHost,
    ])
  })

  // moveBefore keeps a focused button in the card focused; a plain move drops the focus.
  it("moves the Read Frog UI with moveBefore when the browser has it", () => {
    const toolbar = createHost("read-frog-selection")
    const floatingButton = createHost("read-frog")
    protect(toolbar)
    protect(floatingButton)
    const loginPrompt = document.createElement("div")
    loginPrompt.textContent = "Login prompt text"
    document.body.append(loginPrompt)
    // jsdom has no moveBefore.
    const moveBefore = vi.fn<(node: Node, child: Node | null) => void>((node, child) => {
      document.body.insertBefore(node, child)
    })
    Object.assign(document.body, { moveBefore })

    pressSelectAll()
    delete (document.body as { moveBefore?: unknown }).moveBefore

    expect(moveBefore.mock.calls).toEqual([
      [toolbar.shadowHost, null],
      [floatingButton.shadowHost, null],
    ])
    expect(window.getSelection()!.toString()).toBe("Article textLogin prompt text")
  })

  // A reader mode's page with the side panel in it: the panel's own style element is between
  // the other UI and the panel, which makes a second range.
  function hiddenBodyWithSidePanel() {
    const readerStyle = document.createElement("style")
    readerStyle.textContent = ".simpread-hidden { display: none; }"
    document.head.append(readerStyle)
    document.body.classList.add("simpread-hidden")
    const reader = document.createElement("sr-read")
    reader.textContent = "Reader text"
    const toolbar = createHost("read-frog-selection")
    const floatingButton = createHost("read-frog")
    const space = document.createElement("style")
    const panel = createHost("read-frog-side-panel")
    panel.shadowHost.setAttribute(PROTECTED_HOST_ATTRIBUTE, PROTECTED_FRAME_HOST)
    document.documentElement.append(
      reader,
      toolbar.shadowHost,
      floatingButton.shadowHost,
      space,
      panel.shadowHost,
    )
    protect(toolbar)
    protect(floatingButton)
    return { reader, toolbar, floatingButton, space, panel }
  }

  // A plain move would load the panel's page anew, and what was typed in it would be gone.
  it("leaves the side panel where it is without moveBefore, and still selects the page", () => {
    const { reader, toolbar, floatingButton, space, panel } = hiddenBodyWithSidePanel()

    pressSelectAll()

    const selection = window.getSelection()!
    expect(selection.rangeCount).toBe(1)
    expect(selection.getRangeAt(0).intersectsNode(reader)).toBe(true)
    expect(selection.getRangeAt(0).intersectsNode(panel.shadowHost)).toBe(false)
    expect([...document.documentElement.children].slice(2)).toEqual([
      reader,
      space,
      panel.shadowHost,
      toolbar.shadowHost,
      floatingButton.shadowHost,
    ])
  })

  it("moves the side panel too with moveBefore, which keeps its page", () => {
    const { reader, toolbar, floatingButton, panel } = hiddenBodyWithSidePanel()
    const moveBefore = vi.fn<(node: Node, child: Node | null) => void>((node, child) => {
      document.documentElement.insertBefore(node, child)
    })
    Object.assign(document.documentElement, { moveBefore })

    pressSelectAll()
    delete (document.documentElement as { moveBefore?: unknown }).moveBefore

    expect(moveBefore.mock.calls).toEqual([
      [toolbar.shadowHost, null],
      [floatingButton.shadowHost, null],
      [panel.shadowHost, null],
    ])
    expect(window.getSelection()!.getRangeAt(0).intersectsNode(reader)).toBe(true)
  })

  it("leaves the Read Frog UI in place when nothing follows it", () => {
    const toolbar = createHost("read-frog-selection")
    const floatingButton = createHost("read-frog")
    protect(toolbar)
    protect(floatingButton)
    const observer = new MutationObserver(() => {})
    observer.observe(document.body, { childList: true })

    pressSelectAll()

    expect(observer.takeRecords()).toEqual([])
    observer.disconnect()
  })

  it("leaves Ctrl+A to a text field in Read Frog UI", () => {
    const toolbar = createHost("read-frog-selection")
    const floatingButton = createHost("read-frog")
    protect(toolbar)
    protect(floatingButton)
    toolbar.input.focus()

    expect(pressSelectAll().defaultPrevented).toBe(false)
  })

  it("leaves Ctrl+A to a text field on the page", () => {
    const toolbar = createHost("read-frog-selection")
    protect(toolbar)
    hover(toolbar)
    const input = document.createElement("input")
    document.body.prepend(input)
    input.focus()

    expect(pressSelectAll().defaultPrevented).toBe(false)
  })
})
