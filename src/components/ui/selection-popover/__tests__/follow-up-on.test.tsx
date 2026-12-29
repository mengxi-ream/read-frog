// @vitest-environment jsdom
import { renderHook } from "@testing-library/react"
import { afterEach, describe, expect, it, vi } from "vitest"
import { useSelectionFollowUpOn } from "../follow-up"

afterEach(() => {
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
})

describe("useSelectionFollowUpOn", () => {
  it.each(["chrome", "firefox", "safari"])(
    "offers Ask follow-up in %s, where the panel opens beside the page or in it",
    (target) => {
      vi.stubEnv("BROWSER", target)
      const { result } = renderHook(() => useSelectionFollowUpOn())
      expect(result.current).toBe(true)
    },
  )

  it("offers none on a phone, which has no side panel", () => {
    vi.stubGlobal("navigator", {
      userAgent: "Mozilla/5.0 (Android 15; Mobile; rv:146.0) Gecko/146.0 Firefox/146.0",
    })
    const { result } = renderHook(() => useSelectionFollowUpOn())
    expect(result.current).toBe(false)
  })
})
