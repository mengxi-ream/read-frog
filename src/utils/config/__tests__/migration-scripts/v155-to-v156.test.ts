import { describe, expect, it } from "vitest"
import { migrate } from "../../migration-scripts/v155-to-v156"

describe("v155-to-v156 migration", () => {
  it("adds the hub's note suggestion switch, off", () => {
    const oldConfig = { translationHub: { enabled: true, promptId: "default" } }
    const snapshot = structuredClone(oldConfig)

    const migrated = migrate(oldConfig)

    expect(migrated).toEqual({
      translationHub: { enabled: true, promptId: "default", noteSuggestion: false },
    })
    expect(oldConfig).toEqual(snapshot)
    expect(migrate(migrated)).toBe(migrated)
  })

  it("keeps a choice the reader already made", () => {
    const config = { translationHub: { noteSuggestion: true } }

    expect(migrate(config)).toBe(config)
  })

  it("leaves malformed config shapes unchanged", () => {
    expect(migrate(null)).toBeNull()
    expect(migrate([])).toEqual([])
    expect(migrate({})).toEqual({})
    expect(migrate({ translationHub: null })).toEqual({ translationHub: null })
    expect(migrate({ translationHub: [] })).toEqual({ translationHub: [] })
  })
})
