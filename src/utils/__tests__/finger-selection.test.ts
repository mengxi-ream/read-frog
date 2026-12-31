// @vitest-environment jsdom

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { SELECTION_SETTLE_MS, watchFingerSelection } from "../finger-selection"

const RECT = { left: 100, top: 200, width: 60, height: 20 } as DOMRect

let stop: () => void
const onSettled = vi.fn<Parameters<typeof watchFingerSelection>[0]>()

beforeEach(() => {
  vi.useFakeTimers()
  // jsdom lays nothing out.
  Range.prototype.getClientRects = () => [RECT] as unknown as DOMRectList
  document.body.innerHTML = `<p id="text">if past events could not be remembered</p>
    <button id="copy">Copy</button><textarea id="reply">I have take this train</textarea>`
  stop = watchFingerSelection(onSettled)
})

afterEach(() => {
  stop()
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

describe("watchFingerSelection", () => {
  it("settles once for a selection still being changed, and again after a handle is dragged", () => {
    select(28, 38)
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

  it("leaves out what a page selects itself as its button is tapped", () => {
    byId("copy").addEventListener("click", () => select(0, 10))
    byId("copy").click()
    vi.advanceTimersByTime(1000)
    expect(onSettled).not.toHaveBeenCalled()

    select(3, 7)
    vi.advanceTimersByTime(SELECTION_SETTLE_MS)
    expect(onSettled).toHaveBeenCalledOnce()
  })

  it("places a selection in a text box, which has no boxes of its own, by the finger", () => {
    const reply = textBox()
    reply.getBoundingClientRect = () =>
      ({ left: 20, top: 400, bottom: 520, width: 300, height: 120 }) as DOMRect
    reply.focus()
    reply.setSelectionRange(7, 11)
    document.dispatchEvent(new MouseEvent("pointerdown", { clientX: 90, clientY: 430 }))
    document.dispatchEvent(new Event("selectionchange"))
    vi.advanceTimersByTime(SELECTION_SETTLE_MS)

    expect(onSettled).toHaveBeenCalledExactlyOnceWith({ isInTextBox: true, x: 90, y: 430 })
  })

  it("has nothing for a caret in a text box", () => {
    textBox().focus()
    textBox().setSelectionRange(3, 3)
    document.dispatchEvent(new Event("selectionchange"))
    vi.advanceTimersByTime(SELECTION_SETTLE_MS)

    expect(onSettled).not.toHaveBeenCalled()
  })
})
