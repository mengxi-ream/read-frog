// @vitest-environment jsdom
import type { ActivityElsewhere } from "../use-user-settled"
import { act, cleanup, renderHook } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { SETTLE_VISIBLE_MS, useUserSettled } from "../use-user-settled"

const notAvoided = () => false

/** A frame of the page the window does not hear, as the ebook reader's book is. */
function createElsewhere() {
  const listeners = new Set<(activity: ActivityElsewhere) => void>()
  return {
    subscribe: (listener: (activity: ActivityElsewhere) => void) => {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
    tell: (activity: ActivityElsewhere) => {
      for (const listener of listeners) listener(activity)
    },
    get listening() {
      return listeners.size
    },
  }
}

beforeEach(() => {
  vi.useFakeTimers()
  vi.spyOn(document, "visibilityState", "get").mockReturnValue("visible")
})

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  vi.useRealTimers()
})

async function pass(ms: number) {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms)
  })
}

describe("useUserSettled", () => {
  it("waits for the reader to scroll or click on the page, however long it is on screen", async () => {
    const { result } = renderHook(() => useUserSettled(true, notAvoided))
    await pass(SETTLE_VISIBLE_MS * 2)
    expect(result.current).toBe(false)

    window.dispatchEvent(new Event("scroll"))
    await pass(500)
    expect(result.current).toBe(true)
  })

  it("counts reading where the window does not hear it, as in the ebook reader's book", async () => {
    const elsewhere = createElsewhere()
    const { result } = renderHook(() => useUserSettled(true, notAvoided, elsewhere.subscribe))
    await pass(SETTLE_VISIBLE_MS)
    expect(result.current).toBe(false)

    elsewhere.tell({ pointer: { x: 200, y: 300 }, selecting: false, interacted: true })
    await pass(500)
    expect(result.current).toBe(true)
    // Settled for good: nothing more to hear.
    expect(elsewhere.listening).toBe(0)
  })

  it("waits while text is selected there, which has the selection toolbar up", async () => {
    const elsewhere = createElsewhere()
    const { result } = renderHook(() => useUserSettled(true, notAvoided, elsewhere.subscribe))
    elsewhere.tell({ pointer: null, selecting: true, interacted: true })
    await pass(SETTLE_VISIBLE_MS * 2)
    expect(result.current).toBe(false)

    elsewhere.tell({ pointer: null, selecting: false, interacted: true })
    await pass(500)
    expect(result.current).toBe(true)
  })

  it("keeps its card off a pointer that only moved there, the move counting as no reading", async () => {
    const elsewhere = createElsewhere()
    const isAvoided = (x: number) => x > 1000
    const { result } = renderHook(() => useUserSettled(true, isAvoided, elsewhere.subscribe))
    elsewhere.tell({ pointer: { x: 300, y: 400 }, selecting: false, interacted: false })
    await pass(SETTLE_VISIBLE_MS * 2)
    expect(result.current).toBe(false)

    elsewhere.tell({ pointer: { x: 300, y: 400 }, selecting: false, interacted: true })
    // Then rests where the card would go.
    elsewhere.tell({ pointer: { x: 1100, y: 40 }, selecting: false, interacted: false })
    await pass(SETTLE_VISIBLE_MS)
    expect(result.current).toBe(false)

    elsewhere.tell({ pointer: { x: 300, y: 400 }, selecting: false, interacted: false })
    await pass(500)
    expect(result.current).toBe(true)
  })

  it("keeps where it heard the pointer itself while none is seen there", async () => {
    const elsewhere = createElsewhere()
    const isAvoided = (x: number) => x > 1000
    const { result } = renderHook(() => useUserSettled(true, isAvoided, elsewhere.subscribe))
    window.dispatchEvent(new MouseEvent("pointermove", { clientX: 1100, clientY: 40 }))
    // A key pressed there, the pointer having left.
    elsewhere.tell({ pointer: null, selecting: false, interacted: true })
    await pass(SETTLE_VISIBLE_MS * 2)
    expect(result.current).toBe(false)

    window.dispatchEvent(new MouseEvent("pointermove", { clientX: 300, clientY: 400 }))
    await pass(500)
    expect(result.current).toBe(true)
  })

  it("waits while the pointer there is where the card would go", async () => {
    const elsewhere = createElsewhere()
    const isAvoided = (x: number) => x > 1000
    const { result } = renderHook(() => useUserSettled(true, isAvoided, elsewhere.subscribe))
    elsewhere.tell({ pointer: { x: 1100, y: 40 }, selecting: false, interacted: true })
    await pass(SETTLE_VISIBLE_MS * 2)
    expect(result.current).toBe(false)

    elsewhere.tell({ pointer: { x: 300, y: 400 }, selecting: false, interacted: true })
    await pass(500)
    expect(result.current).toBe(true)
  })
})
