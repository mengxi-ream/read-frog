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
})
