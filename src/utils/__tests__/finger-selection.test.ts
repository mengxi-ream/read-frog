// @vitest-environment jsdom

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { SELECTION_SETTLE_MS, watchFingerSelection } from "../finger-selection"

const RECT = { left: 100, right: 160, top: 200, bottom: 220, width: 60, height: 20 } as DOMRect
const ON_TEXT = { clientX: 120, clientY: 210 }

let watcher: ReturnType<typeof watchFingerSelection>
const onSettled = vi.fn<Parameters<typeof watchFingerSelection>[0]>()

beforeEach(() => {
  vi.useFakeTimers()
  // jsdom lays nothing out.
  Range.prototype.getClientRects = () => [RECT] as unknown as DOMRectList
  document.body.innerHTML = `<p id="text">if past events could not be remembered</p>
    <button id="copy">Copy</button><textarea id="reply">I have take this train</textarea>`
  watcher = watchFingerSelection(onSettled)
})

afterEach(() => {
  watcher.stop()
  window.getSelection()?.removeAllRanges()
  onSettled.mockReset()
  vi.useRealTimers()
})

const byId = (id: string) => document.querySelector<HTMLElement>(`#${id}`)!
const textBox = () => document.querySelector("textarea")!

function select(start: number, end: number) {
  const text = byId("text").firstChild!
  window.getSelection()!.setBaseAndExtent(text, start, text, end)
  // jsdom queues this one as a task, which fake timers hold back.
  document.dispatchEvent(new Event("selectionchange"))
}

const point = (type: string, at: { clientX: number; clientY: number }) =>
  document.dispatchEvent(new MouseEvent(type, at))

function longPress(start: number, end: number) {
  point("pointerdown", ON_TEXT)
  select(start, end)
  point("pointerup", ON_TEXT)
}

describe("watchFingerSelection", () => {
  it("settles once for a selection still being changed, and again after a handle is dragged", () => {
    longPress(28, 38)
    vi.advanceTimersByTime(SELECTION_SETTLE_MS - 50)
    select(20, 38)
    vi.advanceTimersByTime(SELECTION_SETTLE_MS - 50)
    expect(onSettled).not.toHaveBeenCalled()

    vi.advanceTimersByTime(50)
    expect(onSettled).toHaveBeenCalledExactlyOnceWith({ isInTextBox: false, x: 130, y: 210 })

    select(3, 38)
    vi.advanceTimersByTime(SELECTION_SETTLE_MS)
    expect(onSettled).toHaveBeenCalledTimes(2)
  })

  it.each([
    ["Firefox", "contextmenu", ON_TEXT],
    ["Edge", "dragend", { clientX: 0, clientY: 0 }],
  ])("settles again for a hold on what is still selected, in %s", (_, endOfHold, endsAt) => {
    longPress(3, 7)
    vi.advanceTimersByTime(SELECTION_SETTLE_MS)
    onSettled.mockReset()

    const beside = { clientX: 120, clientY: 600 }
    point("pointerdown", beside)
    point(endOfHold, beside)
    vi.advanceTimersByTime(SELECTION_SETTLE_MS)
    expect(onSettled).not.toHaveBeenCalled()

    point("pointerdown", ON_TEXT)
    point(endOfHold, endsAt)
    vi.advanceTimersByTime(SELECTION_SETTLE_MS)
    expect(onSettled).toHaveBeenCalledOnce()
  })

  it("knows a finger by its touch events alone, as in Edge after a zoom", () => {
    const touch = (type: string) =>
      document.dispatchEvent(Object.assign(new Event(type), { changedTouches: [ON_TEXT] }))
    touch("touchstart")
    select(3, 7)
    touch("touchcancel")
    vi.advanceTimersByTime(SELECTION_SETTLE_MS)
    expect(onSettled).toHaveBeenCalledOnce()

    // It has lifted: what comes now is the page's.
    vi.advanceTimersByTime(1000)
    select(12, 18)
    vi.advanceTimersByTime(1000)
    expect(onSettled).toHaveBeenCalledOnce()
  })

  it("leaves out what a page selects itself as its button is tapped", () => {
    byId("copy").addEventListener("click", () => select(0, 10))
    byId("copy").click()
    vi.advanceTimersByTime(1000)
    expect(onSettled).not.toHaveBeenCalled()

    longPress(3, 7)
    vi.advanceTimersByTime(SELECTION_SETTLE_MS)
    expect(onSettled).toHaveBeenCalledOnce()
  })

  it("leaves out what a page selects with no finger on it", () => {
    select(0, 10)
    vi.advanceTimersByTime(1000)

    // A "Share" button whose dialog comes up later with its link selected.
    point("pointerdown", ON_TEXT)
    point("pointerup", ON_TEXT)
    vi.advanceTimersByTime(600)
    select(3, 7)
    vi.advanceTimersByTime(1000)

    // A tap beside a field that the page then selects.
    point("pointerdown", { clientX: 120, clientY: 600 })
    point("pointerup", { clientX: 120, clientY: 600 })
    select(12, 18)
    vi.advanceTimersByTime(1000)
    expect(onSettled).not.toHaveBeenCalled()
  })

  it("places a selection in a text box, which has no boxes of its own, by the finger", () => {
    const reply = textBox()
    reply.getBoundingClientRect = () =>
      ({ left: 20, right: 320, top: 400, bottom: 520, width: 300, height: 120 }) as DOMRect
    reply.focus()
    reply.setSelectionRange(7, 11)
    point("pointerdown", { clientX: 90, clientY: 430 })
    document.dispatchEvent(new Event("selectionchange"))
    vi.advanceTimersByTime(SELECTION_SETTLE_MS)

    expect(onSettled).toHaveBeenCalledExactlyOnceWith({ isInTextBox: true, x: 90, y: 430 })
  })

  it("finds the page's selection while a text box keeps the focus, as in Edge", () => {
    textBox().focus()
    textBox().setSelectionRange(3, 3)
    longPress(3, 7)
    vi.advanceTimersByTime(SELECTION_SETTLE_MS)
    expect(onSettled).toHaveBeenCalledExactlyOnceWith({ isInTextBox: false, x: 130, y: 210 })
  })

  it("follows a handle of a selection made before the watch, once it is given that", () => {
    select(0, 2)
    watcher.adopt()
    select(0, 10)
    vi.advanceTimersByTime(SELECTION_SETTLE_MS)
    expect(onSettled).toHaveBeenCalledOnce()
  })

  it("has nothing for a caret in a text box", () => {
    textBox().focus()
    textBox().setSelectionRange(3, 3)
    document.dispatchEvent(new Event("selectionchange"))
    vi.advanceTimersByTime(SELECTION_SETTLE_MS)

    expect(onSettled).not.toHaveBeenCalled()
  })
})
