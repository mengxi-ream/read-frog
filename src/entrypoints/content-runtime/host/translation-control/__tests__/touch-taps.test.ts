// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { OVERLAY_HOST_ATTRIBUTE } from "@/utils/constants/dom-labels"
import { type TapOrder, watchTaps } from "../touch-taps"

interface FingerAt {
  id: number
  x: number
  y: number
  /** On the screen, when the page moved under the finger. */
  screenY?: number
}

function toTouch({ id, x, y, screenY = y }: FingerAt): Touch {
  return { identifier: id, clientX: x, clientY: y, screenX: x, screenY } as Touch
}

/** jsdom has no `Touch`, so the lists are put on a plain event. */
function send(
  type: "touchstart" | "touchmove" | "touchend" | "touchcancel",
  changed: FingerAt[],
  still: FingerAt[] = [],
  target: Element = document.body,
): Event {
  const event = new Event(type, { bubbles: true, cancelable: true, composed: true })
  const changedTouches = changed.map(toTouch)
  const isUp = type === "touchend" || type === "touchcancel"
  const touches = [...still.map(toTouch), ...(isUp ? [] : changedTouches)]
  Object.assign(event, { changedTouches, touches })
  target.dispatchEvent(event)
  return event
}

const LEFT = { id: 0, x: 100, y: 200 }
const RIGHT = { id: 1, x: 180, y: 210 }

describe("watchTaps", () => {
  const onTap = vi.fn<(fingers: { x: number; y: number }[], order: TapOrder) => void>()
  const onDoubleTap = vi.fn<(point: { x: number; y: number }) => boolean>()
  let stop: () => void

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["performance", "setTimeout", "clearTimeout"] })
    onDoubleTap.mockReturnValue(true)
    stop = watchTaps({ onTap, takesDoubleTap: () => true, onDoubleTap })
  })

  afterEach(() => {
    stop()
    vi.useRealTimers()
    vi.clearAllMocks()
    document.body.replaceChildren()
  })

  function tapOnce(finger: FingerAt, target?: Element): Event {
    send("touchstart", [finger], [], target)
    vi.advanceTimersByTime(60)
    return send("touchend", [finger], [], target)
  }

  it("takes two fingers that land and lift at slightly different times as one tap", () => {
    send("touchstart", [LEFT])
    vi.advanceTimersByTime(40)
    send("touchstart", [RIGHT], [LEFT])
    vi.advanceTimersByTime(80)
    send("touchend", [LEFT], [RIGHT])
    expect(onTap).not.toHaveBeenCalled()
    send("touchend", [RIGHT])
    expect(onTap).toHaveBeenCalledOnce()
    expect(onTap.mock.calls[0]![0]).toEqual([
      { x: 100, y: 200 },
      { x: 180, y: 210 },
    ])
  })

  it("counts no finger that lifted before, which Edge has in every list after a zoom", () => {
    send("touchstart", [LEFT, RIGHT])
    vi.advanceTimersByTime(600)
    send("touchend", [LEFT, RIGHT])

    for (let taps = 0; taps < 2; taps++) {
      send("touchstart", [LEFT], [RIGHT])
      vi.advanceTimersByTime(60)
      send("touchend", [LEFT], [RIGHT])
    }
    expect(onTap).not.toHaveBeenCalled()
    expect(onDoubleTap).toHaveBeenCalledOnce()

    const second = { ...RIGHT, id: 2 }
    send("touchstart", [LEFT, second], [RIGHT])
    send("touchend", [LEFT, second], [RIGHT])
    expect(onTap).toHaveBeenCalledOnce()
    expect(onTap.mock.calls[0]![0]).toHaveLength(2)
  })

  it("starts anew after a finger whose end it was not told of", () => {
    send("touchstart", [LEFT])
    send("touchstart", [
      { ...LEFT, id: 1 },
      { ...RIGHT, id: 2 },
    ])
    send("touchend", [
      { ...LEFT, id: 1 },
      { ...RIGHT, id: 2 },
    ])
    expect(onTap).toHaveBeenCalledOnce()
  })

  it("takes four fingers that slide a little as a tap", () => {
    const fingers = [0, 1, 2, 3].map((id) => ({ id, x: 60 + id * 70, y: 300 }))
    send("touchstart", fingers)
    send(
      "touchmove",
      fingers.map((finger) => ({ ...finger, y: 320 })),
    )
    send(
      "touchend",
      fingers.map((finger) => ({ ...finger, y: 320 })),
    )
    expect(onTap).toHaveBeenCalledOnce()
    expect(onTap.mock.calls[0]![0]).toHaveLength(4)
  })

  it("leaves a scroll alone, whose fingers stay at the same place of the page", () => {
    send("touchstart", [LEFT, RIGHT])
    send("touchmove", [
      { ...LEFT, screenY: 170 },
      { ...RIGHT, screenY: 180 },
    ])
    send("touchend", [
      { ...LEFT, screenY: 170 },
      { ...RIGHT, screenY: 180 },
    ])
    expect(onTap).not.toHaveBeenCalled()
  })

  it("leaves alone a flick that ends without a move, and a pinch that comes back", () => {
    send("touchstart", [LEFT, RIGHT])
    send("touchend", [
      { ...LEFT, screenY: 140 },
      { ...RIGHT, screenY: 150 },
    ])
    send("touchstart", [LEFT, RIGHT])
    send("touchmove", [{ ...LEFT, x: 60 }, RIGHT])
    send("touchmove", [LEFT, RIGHT])
    send("touchend", [LEFT, RIGHT])
    expect(onTap).not.toHaveBeenCalled()
  })

  it("leaves alone fingers held down, one after another, or called off by the browser", () => {
    send("touchstart", [LEFT, RIGHT])
    vi.advanceTimersByTime(600)
    send("touchend", [LEFT, RIGHT])

    send("touchstart", [LEFT])
    send("touchstart", [RIGHT], [LEFT])
    send("touchend", [RIGHT], [LEFT])
    send("touchstart", [{ ...RIGHT, id: 2 }], [LEFT])
    send("touchend", [LEFT, { ...RIGHT, id: 2 }])

    send("touchstart", [LEFT, RIGHT])
    send("touchcancel", [LEFT], [RIGHT])
    send("touchend", [RIGHT])
    expect(onTap).not.toHaveBeenCalled()
  })

  it("leaves alone a tap with a finger on one of our own buttons", () => {
    const host = document.body.appendChild(document.createElement("div"))
    host.setAttribute(OVERLAY_HOST_ATTRIBUTE, "")
    const tapWithOneFingerGivenToHost = () => {
      send("touchstart", [LEFT], [], host)
      send("touchstart", [RIGHT], [LEFT])
      send("touchend", [LEFT, RIGHT])
    }
    document.elementFromPoint = () => host
    tapWithOneFingerGivenToHost()
    expect(onTap).not.toHaveBeenCalled()

    // Firefox gives it a finger beside it too.
    document.elementFromPoint = () => document.body
    tapWithOneFingerGivenToHost()
    expect(onTap).toHaveBeenCalledOnce()
  })

  it("keeps the second tap from the browser, which would select the word or zoom in", () => {
    const first = tapOnce(LEFT)
    vi.advanceTimersByTime(120)
    const second = tapOnce({ ...LEFT, x: 108 })
    expect(first.defaultPrevented).toBe(false)
    expect(second.defaultPrevented).toBe(true)
    expect(onDoubleTap).toHaveBeenCalledExactlyOnceWith({ x: 108, y: 200 })
  })

  it("leaves the second tap to the page where nothing comes of it", () => {
    onDoubleTap.mockReturnValue(false)
    tapOnce(LEFT)
    vi.advanceTimersByTime(120)
    expect(tapOnce(LEFT).defaultPrevented).toBe(false)
    expect(onDoubleTap).toHaveBeenCalledOnce()
  })

  it("wants the second tap soon, close by, and off links", () => {
    tapOnce(LEFT)
    vi.advanceTimersByTime(400)
    tapOnce(LEFT)
    vi.advanceTimersByTime(400)
    tapOnce(LEFT)
    vi.advanceTimersByTime(100)
    tapOnce({ ...LEFT, y: 260 })
    vi.advanceTimersByTime(400)
    const link = document.body.appendChild(document.createElement("a"))
    link.href = "https://example.com/"
    tapOnce(LEFT, link)
    vi.advanceTimersByTime(100)
    expect(tapOnce(LEFT, link).defaultPrevented).toBe(false)
    expect(onDoubleTap).not.toHaveBeenCalled()
  })

  it("leaves two quick taps on a web component's button to the page", () => {
    const component = document.body.appendChild(document.createElement("div"))
    const button = component
      .attachShadow({ mode: "open" })
      .appendChild(document.createElement("button"))
    tapOnce(LEFT, button)
    vi.advanceTimersByTime(100)
    expect(tapOnce(LEFT, button).defaultPrevented).toBe(false)
    expect(onDoubleTap).not.toHaveBeenCalled()
  })

  describe("with two fingers, twice", () => {
    const PAIR = [LEFT, RIGHT]
    const at = (dy: number) => PAIR.map((finger) => ({ ...finger, y: finger.y + dy }))

    function tapTwoFingers(fingers = PAIR) {
      send("touchstart", fingers)
      vi.advanceTimersByTime(80)
      send("touchend", fingers)
    }

    /** Of each tap so far: whether it is a second one, and whether it has one, if that is told. */
    async function readOrder() {
      return Promise.all(
        onTap.mock.calls.map(async ([, { isSecond, hasSecond }]) => [
          isSecond,
          await Promise.race([hasSecond, Promise.resolve("waiting")]),
        ]),
      )
    }

    it("tells the two apart, and a third one from them", async () => {
      tapTwoFingers()
      expect(await readOrder()).toEqual([[false, "waiting"]])
      vi.advanceTimersByTime(250)
      tapTwoFingers(at(30))
      vi.advanceTimersByTime(250)
      tapTwoFingers()
      expect(await readOrder()).toEqual([
        [false, true],
        [true, false],
        [false, "waiting"],
      ])
    })

    it("says after a third of a second that there was one only", async () => {
      tapTwoFingers()
      vi.advanceTimersByTime(299)
      expect(await readOrder()).toEqual([[false, "waiting"]])
      vi.advanceTimersByTime(1)
      expect(await readOrder()).toEqual([[false, false]])
      tapTwoFingers()
      expect(await readOrder()).toEqual([
        [false, false],
        [false, "waiting"],
      ])
    })

    it.each<[string, () => void]>([
      [
        "a scroll",
        () => {
          send("touchstart", PAIR)
          send("touchmove", at(40))
          send("touchend", at(40))
        },
      ],
      [
        "fingers held down",
        () => {
          send("touchstart", PAIR)
          vi.advanceTimersByTime(500)
        },
      ],
      [
        "fingers the phone took for itself",
        () => {
          send("touchstart", PAIR)
          send("touchcancel", PAIR)
        },
      ],
      ["one finger", () => tapOnce(LEFT)],
      ["a tap at another paragraph", () => tapTwoFingers(at(200))],
    ])("takes %s right after it for no second one", async (_, doNext) => {
      tapTwoFingers()
      vi.advanceTimersByTime(150)
      doNext()
      const [[isSecond, hasSecond] = [], next] = await readOrder()
      expect([isSecond, hasSecond]).toEqual([false, false])
      expect(next?.[0] ?? false).toBe(false)
    })
  })
})
