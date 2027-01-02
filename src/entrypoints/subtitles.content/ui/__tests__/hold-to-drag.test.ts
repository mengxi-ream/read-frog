// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { holdToDrag } from "../hold-to-drag"

const HOLD_MS = 350

const handlers = {
  onStart: vi.fn<(y: number) => void>(),
  onMove: vi.fn<(y: number) => void>(),
  onEnd: vi.fn<() => void>(),
}

type Point = [x: number, y: number]

/** Lifted long ago, and still in every list of Edge's: see `createFingersDown`. */
let leftOver: Touch[] = []

/** What the browser's zoom makes of a screen px. */
let zoom = 1

/** `points` are the fingers down after it, the first with the number 0, and the last of them is new. */
function touch(target: Element, type: string, points: Point[]) {
  const event = new Event(type, { bubbles: true, cancelable: true, composed: true })
  const down = points.map(([screenX, screenY], identifier) => ({
    identifier,
    screenX,
    screenY,
    clientY: screenY / zoom,
  }))
  const changed =
    type === "touchstart" || type === "touchmove" ? down.slice(-1) : [{ identifier: 0 }]
  Object.defineProperty(event, "touches", { value: [...leftOver, ...down] })
  Object.defineProperty(event, "changedTouches", { value: changed })
  target.dispatchEvent(event)
  return event
}

describe("holdToDrag", () => {
  let box: HTMLElement
  let word: HTMLElement
  let stop: () => void

  beforeEach(() => {
    vi.useFakeTimers()
    vi.clearAllMocks()
    leftOver = []
    zoom = 1
    box = document.createElement("div")
    word = document.createElement("span")
    box.append(word)
    document.body.append(box)
    stop = holdToDrag(box, handlers)
  })

  afterEach(() => {
    stop()
    box.remove()
    vi.useRealTimers()
  })

  it("drags once the finger has held still, and keeps the page and the words out of it", () => {
    touch(word, "touchstart", [[100, 500]])
    // Never quite still.
    touch(word, "touchmove", [[103, 504]])
    vi.advanceTimersByTime(HOLD_MS)
    expect(handlers.onStart).toHaveBeenCalledExactlyOnceWith(500)

    const move = touch(word, "touchmove", [[100, 440]])
    expect(handlers.onMove).toHaveBeenLastCalledWith(440)
    // Or the page scrolls.
    expect(move.defaultPrevented).toBe(true)

    const end = touch(word, "touchend", [])
    expect(handlers.onEnd).toHaveBeenCalledOnce()
    // Or the word under the finger is looked up.
    expect(end.defaultPrevented).toBe(true)
  })

  it("leaves a finger that moves at once to the page", () => {
    touch(word, "touchstart", [[100, 500]])
    const move = touch(word, "touchmove", [[100, 480]])
    vi.advanceTimersByTime(HOLD_MS * 2)
    touch(word, "touchmove", [[100, 400]])
    const end = touch(word, "touchend", [])

    expect(handlers.onStart).not.toHaveBeenCalled()
    expect(handlers.onMove).not.toHaveBeenCalled()
    expect(handlers.onEnd).not.toHaveBeenCalled()
    expect(move.defaultPrevented).toBe(false)
    expect(end.defaultPrevented).toBe(false)
  })

  it("leaves a tap alone", () => {
    touch(word, "touchstart", [[100, 500]])
    vi.advanceTimersByTime(100)
    const end = touch(word, "touchend", [])
    vi.advanceTimersByTime(HOLD_MS)

    expect(handlers.onStart).not.toHaveBeenCalled()
    expect(end.defaultPrevented).toBe(false)
  })

  it("goes on when the next line takes the word away", () => {
    touch(word, "touchstart", [[100, 500]])
    vi.advanceTimersByTime(HOLD_MS)
    word.remove()

    touch(word, "touchmove", [[100, 450]])
    expect(handlers.onMove).toHaveBeenLastCalledWith(450)
    touch(word, "touchend", [])
    expect(handlers.onEnd).toHaveBeenCalledOnce()
  })

  it("ends with a second finger, and starts nothing with two", () => {
    touch(word, "touchstart", [[100, 500]])
    vi.advanceTimersByTime(HOLD_MS)
    touch(word, "touchstart", [
      [100, 500],
      [200, 500],
    ])
    expect(handlers.onEnd).toHaveBeenCalledOnce()

    vi.advanceTimersByTime(HOLD_MS)
    touch(word, "touchmove", [
      [100, 450],
      [200, 550],
    ])
    expect(handlers.onStart).toHaveBeenCalledOnce()
    expect(handlers.onMove).not.toHaveBeenCalled()
  })

  it("starts nothing once another finger comes down beside the subtitles", () => {
    touch(word, "touchstart", [[100, 500]])
    vi.advanceTimersByTime(HOLD_MS / 2)
    touch(document.body, "touchstart", [
      [100, 500],
      [300, 900],
    ])
    vi.advanceTimersByTime(HOLD_MS)
    const move = touch(word, "touchmove", [[100, 530]])

    expect(handlers.onStart).not.toHaveBeenCalled()
    expect(move.defaultPrevented).toBe(false)
  })

  it("stays under the finger on a page that is zoomed in", () => {
    zoom = 1.5
    touch(word, "touchstart", [[100, 600]])
    vi.advanceTimersByTime(HOLD_MS)
    touch(word, "touchmove", [[100, 540]])

    expect(handlers.onStart).toHaveBeenCalledExactlyOnceWith(400)
    expect(handlers.onMove).toHaveBeenLastCalledWith(360)
  })

  it("starts nothing while another finger is on the page", () => {
    touch(document.body, "touchstart", [[300, 900]])
    touch(word, "touchstart", [
      [300, 900],
      [100, 500],
    ])
    vi.advanceTimersByTime(HOLD_MS)

    expect(handlers.onStart).not.toHaveBeenCalled()
  })

  it("follows its own finger where the browser still lists one that lifted", () => {
    leftOver = [{ identifier: 7, screenX: 300, screenY: 900, clientY: 900 } as Touch]
    touch(word, "touchstart", [[100, 500]])
    vi.advanceTimersByTime(HOLD_MS)
    expect(handlers.onStart).toHaveBeenCalledExactlyOnceWith(500)

    touch(word, "touchmove", [[100, 440]])
    expect(handlers.onMove).toHaveBeenLastCalledWith(440)
    touch(word, "touchend", [])
    expect(handlers.onEnd).toHaveBeenCalledOnce()
  })

  it.each(["touchcancel", "stop"])("ends the drag on %s", (how) => {
    touch(word, "touchstart", [[100, 500]])
    vi.advanceTimersByTime(HOLD_MS)
    if (how === "stop") stop()
    else touch(word, how, [])

    expect(handlers.onEnd).toHaveBeenCalledOnce()
    touch(word, "touchmove", [[100, 400]])
    expect(handlers.onMove).not.toHaveBeenCalled()
  })
})
