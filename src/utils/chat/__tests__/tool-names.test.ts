import { describe, expect, it } from "vitest"
import { sendableToolName } from "../tool-names"

describe("sendableToolName", () => {
  it("leaves the tools' own names as they are", () => {
    for (const name of ["read_page", "list_notes", "create-notes", "undo_review2"]) {
      expect(sendableToolName(name)).toBe(name)
    }
  })

  it.each([
    ["functions.read_page", "functions_read_page"],
    ["multi_tool_use.parallel", "multi_tool_use_parallel"],
    ["read page", "read_page"],
    ["x".repeat(70), "x".repeat(64)],
    ["", "_"],
  ])("makes of %j a name a request may carry", (called, sent) => {
    expect(sendableToolName(called)).toBe(sent)
  })
})
