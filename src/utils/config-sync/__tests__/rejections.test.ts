import type { ConfigSyncPushOutput } from "@read-frog/api-contract"
import { describe, expect, it } from "vitest"
import { applyPushResponse, preparePushChanges, trackConfigChange } from "../changes"
import { createConfigSyncState } from "../state"
import { customAction, defaultConfig, findAction } from "./harness"

// What the device does with the cloud's refusal of a change, read as the
// contract says, for a reason this build has no case of.

describe("a refusal for a reason this build does not know", () => {
  it("leaves the record as it is, and sends the change again only once the record changes", () => {
    const state = createConfigSyncState()
    const before = defaultConfig()
    const config = structuredClone(before)
    config.selectionToolbar.customActions.push(customAction("x", "Explain"))
    trackConfigChange(state, before, config, 1_000)
    const sent = preparePushChanges(state, config, 2_000)
    expect(sent.map((change) => change.key)).toEqual(["ai_action/x"])

    // A newer server names a reason this build has no case of.
    const response = {
      datasetId: "00000000-0000-4000-8000-000000000099",
      previousRev: 0,
      rev: 0,
      records: [],
      deleted: [],
      rejected: [{ kind: "ai_action", id: "x", reason: "added_later" }],
    } as unknown as ConfigSyncPushOutput
    applyPushResponse(state, config, sent, response, 3_000)

    expect(state.parked["ai_action/x"]).toEqual({ reason: "added_later", at: 3_000 })
    expect(state.pending["ai_action/x"]).toBeDefined()
    expect(findAction(config, "x")!.name).toBe("Explain")
    expect(preparePushChanges(state, config, 4_000)).toEqual([])

    // The user changes it: the change goes again.
    const renamed = structuredClone(config)
    findAction(renamed, "x")!.name = "Explain, renamed"
    trackConfigChange(state, config, renamed, 5_000)
    expect(state.parked["ai_action/x"]).toBeUndefined()
    expect(preparePushChanges(state, renamed, 6_000).map((change) => change.key)).toEqual([
      "ai_action/x",
    ])
  })
})
