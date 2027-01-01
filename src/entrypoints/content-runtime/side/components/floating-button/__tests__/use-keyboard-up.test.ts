// @vitest-environment jsdom
import { renderHook } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { useKeyboardUp } from "../use-keyboard-up"

const SCREEN_HEIGHT = 900
const WIDTH = 412

describe("useKeyboardUp", () => {
  beforeEach(() => {
    vi.stubGlobal("screen", { height: SCREEN_HEIGHT })
    // A split screen leaves the page as little as a keyboard does.
    vi.stubGlobal(
      "visualViewport",
      Object.assign(new EventTarget(), { width: WIDTH, height: SCREEN_HEIGHT * 0.4, scale: 1 }),
    )
    vi.stubGlobal("innerWidth", WIDTH)
    vi.stubGlobal("innerHeight", SCREEN_HEIGHT * 0.4)
  })

  afterEach(() => {
    vi.unstubAllGlobals()
    document.body.replaceChildren()
  })

  it.each([
    [`<input>`, true],
    [`<input type="search">`, true],
    [`<textarea></textarea>`, true],
    [`<input readonly>`, false],
    [`<textarea readonly></textarea>`, false],
    [`<input type="checkbox">`, false],
    [`<input type="radio">`, false],
    [`<input type="submit">`, false],
    [`<input type="date">`, false],
  ])("with little height and the focus in %s: %s", (html, isUp) => {
    document.body.innerHTML = html
    ;(document.body.firstElementChild as HTMLElement).focus()
    expect(document.activeElement).toBe(document.body.firstElementChild)
    expect(renderHook(() => useKeyboardUp(true)).result.current).toBe(isUp)
  })

  it.each([
    ["all of a split screen's window", SCREEN_HEIGHT * 0.4, false],
    ["part of the window", SCREEN_HEIGHT * 0.67, true],
  ])("with the focus in a frame and %s in sight (innerHeight %s): %s", (_, innerHeight, isUp) => {
    vi.stubGlobal("innerHeight", innerHeight)
    const frame = document.body.appendChild(document.createElement("iframe"))
    frame.focus()
    expect(document.activeElement).toBe(frame)
    expect(renderHook(() => useKeyboardUp(true)).result.current).toBe(isUp)
  })
})
