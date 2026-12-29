import { describe, expect, it } from "vitest"
import { defaultToolPermission, toolEffect, toolPermission } from "../permissions"

describe("toolEffect", () => {
  it("reads what a tool says of itself", () => {
    expect(toolEffect({ readOnlyHint: true })).toBe("read")
    expect(toolEffect({ readOnlyHint: false, destructiveHint: false })).toBe("create")
    expect(toolEffect({ readOnlyHint: false, destructiveHint: true })).toBe("change")
  })

  // MCP's defaults: not read-only, and destructive.
  it("takes a tool that says nothing for one that may change or delete", () => {
    expect(toolEffect(undefined)).toBe("change")
    expect(toolEffect({})).toBe("change")
    expect(toolEffect({ destructiveHint: false })).toBe("create")
  })
})

describe("toolPermission", () => {
  it("asks first only for a tool that may change or delete, until the user says otherwise", () => {
    expect(defaultToolPermission("read")).toBe("allow")
    expect(defaultToolPermission("create")).toBe("allow")
    expect(defaultToolPermission("change")).toBe("ask")
    expect(toolPermission("delete_notes", "change", {})).toBe("ask")
    expect(toolPermission("create_notes", "create", {})).toBe("allow")
  })

  it("goes by what the user chose for the tool, whatever its default", () => {
    const choices = { delete_notes: "allow", read_page: "off", create_notes: "ask" } as const
    expect(toolPermission("delete_notes", "change", choices)).toBe("allow")
    expect(toolPermission("read_page", "read", choices)).toBe("off")
    expect(toolPermission("create_notes", "create", choices)).toBe("ask")
    expect(toolPermission("update_notes", "change", choices)).toBe("ask")
  })
})
