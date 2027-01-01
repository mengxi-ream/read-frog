// @vitest-environment jsdom
import { renderHook } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { useKeyboardUp } from "../use-keyboard-up"

const SCREEN_HEIGHT = 900

describe("useKeyboardUp", () => {
  beforeEach(() => {
    vi.stubGlobal("screen", { height: SCREEN_HEIGHT })
    // A split screen leaves the page as little as a keyboard does.
    vi.stubGlobal(
      "visualViewport",
      Object.assign(new EventTarget(), { height: SCREEN_HEIGHT * 0.4, scale: 1 }),
    )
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
})
