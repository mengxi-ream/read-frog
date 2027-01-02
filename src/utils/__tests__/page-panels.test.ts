// @vitest-environment jsdom
import { act, cleanup, fireEvent, renderHook } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from "vitest"
import { IN_PAGE_PANEL_PAGE } from "../in-page-panel"
import { markPagePanelOpen, usePagePanelOpen, watchPagePanelsOpening } from "../page-panels"

const postToTop = vi.fn<(message: unknown, origin: string) => void>()
/** The frame's own copy of the code, as each document has one. */
let markOpenInFrame: () => () => void

beforeEach(async () => {
  vi.spyOn(navigator, "userAgent", "get").mockReturnValue(
    "Mozilla/5.0 (Android 16; Mobile; rv:162.0) Gecko/162.0 Firefox/162.0",
  )
  postToTop.mockClear()
  vi.resetModules()
  const inFrame = await import("../page-panels")
  markOpenInFrame = () => inFrame.markPagePanelOpen("selectionWindow")
})

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

/** Runs as a frame of the page does, and gives back the messages it sent to the top page. */
function asFrame(run: () => void): unknown[] {
  const top = vi.spyOn(window, "top", "get")
  top.mockReturnValue({ postMessage: postToTop } as unknown as Window)
  run()
  top.mockRestore()
  return postToTop.mock.calls.splice(0).map(([message]) => message)
}

/** With no `source`, as the last message of a frame that goes to another page has none. */
function arriveFromFrame(messages: unknown[]) {
  act(() => {
    for (const data of messages) window.dispatchEvent(new MessageEvent("message", { data }))
  })
}

describe("a selection window in a frame", () => {
  it("counts in the top page from when it opens until it closes", () => {
    const { result } = renderHook(() => usePagePanelOpen("selectionWindow"))
    expect(result.current).toBe(false)

    let closeFirst = () => {}
    arriveFromFrame(asFrame(() => (closeFirst = markOpenInFrame())))
    expect(result.current).toBe(true)

    // Another word's window opens before the one before it is gone.
    let close = () => {}
    arriveFromFrame(
      asFrame(() => {
        close = markOpenInFrame()
        closeFirst()
      }),
    )
    expect(result.current).toBe(true)

    arriveFromFrame(asFrame(() => close()))
    expect(result.current).toBe(false)
  })

  it("stops counting once its frame goes, or the page beside the frame is pressed", () => {
    const { result } = renderHook(() => usePagePanelOpen("selectionWindow"))

    const opened = asFrame(() => markOpenInFrame())
    arriveFromFrame(opened)
    arriveFromFrame(asFrame(() => window.dispatchEvent(new Event("pagehide"))))
    expect(result.current).toBe(false)

    arriveFromFrame(opened)
    expect(result.current).toBe(true)
    act(() => void fireEvent.pointerDown(document.body))
    expect(result.current).toBe(false)
  })

  // The page would have our page's window to send elsewhere.
  it("says nothing from a page of ours in a frame", () => {
    const page = window.location.pathname
    window.history.replaceState(null, "", IN_PAGE_PANEL_PAGE)
    onTestFinished(() => window.history.replaceState(null, "", page))

    expect(asFrame(() => markOpenInFrame()())).toEqual([])
  })

  it("says nothing on a computer, where the floating button stays", () => {
    vi.spyOn(navigator, "userAgent", "get").mockReturnValue("Mozilla/5.0 (Macintosh) Chrome/158.0")
    expect(asFrame(() => markOpenInFrame()())).toEqual([])
  })
})

it("tells of each of the panels that opens from then on, also beside one that is open", () => {
  const closeFirst = markPagePanelOpen("selectionWindow")
  const onOpen = vi.fn<() => void>()
  const stop = watchPagePanelsOpening(["selectionToolbar", "selectionWindow"], onOpen)
  const closePill = markPagePanelOpen("annotationMode")
  expect(onOpen).not.toHaveBeenCalled()

  const closeSecond = markPagePanelOpen("selectionWindow")
  expect(onOpen).toHaveBeenCalledTimes(1)
  for (const close of [closeFirst, closeSecond, closePill]) close()
  stop()
  markPagePanelOpen("selectionToolbar")()
  expect(onOpen).toHaveBeenCalledTimes(1)
})
