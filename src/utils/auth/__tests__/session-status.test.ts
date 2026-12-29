import { describe, expect, it } from "vitest"
import { getSessionStatus } from "../session-status"

describe("getSessionStatus", () => {
  it("is ready with a user, and loading until the session answers", () => {
    expect(getSessionStatus({ hasUser: true, isPending: false, error: null })).toBe("ready")
    expect(getSessionStatus({ hasUser: false, isPending: true, error: null })).toBe("loading")
  })

  it("is a guest only when signed out, not when the session request fails", () => {
    expect(getSessionStatus({ hasUser: false, isPending: false, error: null })).toBe("guest")
    expect(getSessionStatus({ hasUser: false, isPending: false, error: { status: 401 } })).toBe(
      "guest",
    )
    expect(getSessionStatus({ hasUser: false, isPending: false, error: { status: 503 } })).toBe(
      "error",
    )
  })

  it("stays ready when a session refresh fails and keeps the user", () => {
    expect(getSessionStatus({ hasUser: true, isPending: false, error: { status: 503 } })).toBe(
      "ready",
    )
  })
})
