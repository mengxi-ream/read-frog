import { describe, expect, it } from "vitest"
import { migrate } from "../../migration-scripts/v150-to-v151"

describe("v150-to-v151 migration", () => {
  it("lets Chat read the web", () => {
    const oldConfig = { chat: { providerId: "read-frog-ai:gpt-6-luna", toolPermissions: {} } }
    const snapshot = structuredClone(oldConfig)

    const migrated = migrate(oldConfig)

    expect(migrated).toEqual({
      chat: { providerId: "read-frog-ai:gpt-6-luna", toolPermissions: {}, webAccess: true },
    })
    expect(oldConfig).toEqual(snapshot)
    expect(migrate(migrated)).toBe(migrated)
  })

  it("keeps a choice the user already made", () => {
    const config = { chat: { providerId: "openai-default", webAccess: false } }

    expect(migrate(config)).toBe(config)
  })

  it("leaves malformed config shapes unchanged", () => {
    expect(migrate(null)).toBeNull()
    expect(migrate([])).toEqual([])
    expect(migrate({})).toEqual({})
    expect(migrate({ chat: null })).toEqual({ chat: null })
    expect(migrate({ chat: [] })).toEqual({ chat: [] })
  })
})
