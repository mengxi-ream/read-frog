// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { isKeyboardOverPage } from "../use-selection-popover-layout"

describe("isKeyboardOverPage", () => {
  beforeEach(() => {
    vi.stubGlobal("navigator", {
      userAgent: "Mozilla/5.0 (Android 15; Mobile; rv:146.0) Gecko/146.0 Firefox/146.0",
    })
  })
  afterEach(() => vi.unstubAllGlobals())

  it.each([
    ["the keyboard up", true, { scale: 1, width: 412, height: 430 }, [412, 780]],
    ["no keyboard", false, { scale: 1, width: 412, height: 780 }, [412, 780]],
    ["the reader zoomed in", false, { scale: 2, width: 206, height: 215 }, [412, 780]],
    [
      "the keyboard up on a page made for computers",
      true,
      { scale: 0.42, width: 980, height: 1104 },
      [980, 1848],
    ],
    [
      "that page zoomed in on the field by Firefox",
      true,
      { scale: 0.83, width: 496.47, height: 559.45 },
      [980, 1848],
    ],
    [
      "that page zoomed in by the reader, with no keyboard",
      false,
      { scale: 0.83, width: 496.47, height: 936.4 },
      [980, 1848],
    ],
    [
      "the keyboard up on a page with something wider than the screen on it",
      true,
      { scale: 1, width: 412, height: 430 },
      [600, 1136],
    ],
  ])("with %s: %s", (_, isUp, viewport, [width, height]) => {
    vi.stubGlobal("visualViewport", viewport)
    vi.stubGlobal("innerWidth", width)
    vi.stubGlobal("innerHeight", height)
    expect(isKeyboardOverPage()).toBe(isUp)
  })
})
