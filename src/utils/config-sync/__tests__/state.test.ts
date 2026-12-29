import { describe, expect, it } from "vitest"
import { createConfigSyncState, readConfigSyncState } from "../state"

describe("reading a stored sync state", () => {
  it("drops keys it does not know, such as a development build's leftovers", () => {
    const stored = {
      ...createConfigSyncState(),
      accountId: "alice",
      fromAnotherBuild: { keys: ["ai_action/x"], at: 1 },
    }

    const state = readConfigSyncState(stored)

    expect(state).toEqual({ ...createConfigSyncState(), accountId: "alice" })
    expect(state).not.toHaveProperty("fromAnotherBuild")
  })

  it("drops a notice it does not know, such as the first-sync notice of a development build", () => {
    const stored = {
      ...createConfigSyncState(),
      notices: { accountSwitchedAt: 5, fromAnotherBuild: "pending" },
    }

    const state = readConfigSyncState(stored)

    expect(state.notices).toEqual({ accountSwitchedAt: 5 })
  })
})
