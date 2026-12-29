// @vitest-environment jsdom
import type { AnimatedIconDef } from "../engine"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { defineAnimatedIcon, isIconPlaying } from "../engine"
import { playOnRestOrActivation } from "../triggers"

const icon: AnimatedIconDef = defineAnimatedIcon({
  parts: { dot: ["M12 12h.01"] },
  duration: 600,
  pose: (t) => ({ dot: { y: -Math.sin((Math.PI * t) / 600) } }),
})

let frames: FrameRequestCallback[] = []
let cleanups: (() => void)[] = []

function setup() {
  const control = document.createElement("a")
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg")
  svg.innerHTML = '<g data-part="dot"><path d="M12 12h.01"/></g>'
  control.append(svg)
  document.body.append(control)
  cleanups.push(playOnRestOrActivation(control, svg, icon))
  return { control, svg }
}

const pointer = (control: Element, type: string, x = 0, y = 0) =>
  control.dispatchEvent(new MouseEvent(type, { clientX: x, clientY: y }))

/** Lets `ms` of time pass, running animation frames on the way. */
function advance(ms: number) {
  for (let left = ms; left > 0; left -= 16) {
    vi.advanceTimersByTime(Math.min(16, left))
    const due = frames
    frames = []
    for (const frame of due) frame(performance.now())
  }
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "performance", "Date"] })
  vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => frames.push(callback))
  vi.stubGlobal("matchMedia", () => ({ matches: false }))
})

afterEach(() => {
  advance(5000) // let any run finish, so the next test starts with none playing
  for (const cleanup of cleanups) cleanup()
  cleanups = []
  document.body.innerHTML = ""
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

describe("playOnRestOrActivation", () => {
  it("doesn't play while the pointer sweeps across the control", () => {
    const { control, svg } = setup()
    pointer(control, "pointerenter")
    for (let i = 0; i < 20; i++) {
      pointer(control, "pointermove", 10, i * 8)
      advance(30)
    }
    expect(isIconPlaying(svg)).toBe(false)
  })

  it("plays once the pointer comes to rest, even if it trembles a little", () => {
    const { control, svg } = setup()
    pointer(control, "pointerenter")
    pointer(control, "pointermove", 10, 10)
    advance(100)
    pointer(control, "pointermove", 12, 11)
    advance(60)
    expect(isIconPlaying(svg)).toBe(true)
  })

  it("plays once per visit, and not again right after", () => {
    const { control, svg } = setup()
    pointer(control, "pointerenter")
    pointer(control, "pointermove", 10, 10)
    advance(1000)
    expect(isIconPlaying(svg)).toBe(false)

    pointer(control, "pointermove", 40, 10)
    advance(300)
    expect(isIconPlaying(svg)).toBe(false)

    pointer(control, "pointerleave")
    pointer(control, "pointerenter")
    pointer(control, "pointermove", 10, 10)
    advance(300)
    expect(isIconPlaying(svg)).toBe(false)

    advance(2000)
    pointer(control, "pointerleave")
    pointer(control, "pointerenter")
    pointer(control, "pointermove", 10, 10)
    advance(200)
    expect(isIconPlaying(svg)).toBe(true)
  })

  it("plays when its control becomes active without a hover", async () => {
    const { control, svg } = setup()
    control.setAttribute("data-active", "")
    await Promise.resolve()
    expect(isIconPlaying(svg)).toBe(true)
  })

  it("doesn't play again for a click that follows the hover which played it", async () => {
    const { control, svg } = setup()
    pointer(control, "pointerenter")
    pointer(control, "pointermove", 10, 10)
    advance(800)
    expect(isIconPlaying(svg)).toBe(false)

    control.setAttribute("data-active", "")
    await Promise.resolve()
    expect(isIconPlaying(svg)).toBe(false)
  })

  it("never plays when the system asks for less motion", async () => {
    vi.stubGlobal("matchMedia", () => ({ matches: true }))
    const { control, svg } = setup()
    pointer(control, "pointerenter")
    pointer(control, "pointermove", 10, 10)
    advance(300)
    control.setAttribute("data-active", "")
    await Promise.resolve()
    expect(isIconPlaying(svg)).toBe(false)
  })

  it("moves one icon at a time: the one already playing hurries to its end", () => {
    const first = setup()
    const second = setup()
    pointer(first.control, "pointerenter")
    pointer(first.control, "pointermove", 10, 10)
    advance(200)
    pointer(second.control, "pointerenter")
    pointer(second.control, "pointermove", 10, 40)
    // The second starts at 340 ms. Left alone, the first would run until 740 ms; hurried, it
    // ends at 420 ms.
    advance(300)

    expect(isIconPlaying(second.svg)).toBe(true)
    expect(isIconPlaying(first.svg)).toBe(false)
  })
})
