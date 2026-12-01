import { describe, expect, it } from "vitest"
import { migrate } from "../../migration-scripts/v135-to-v136"

describe("v135-to-v136 migration", () => {
  it("shows the button in the browser's own PDF viewer", () => {
    const oldConfig = { floatingButton: { enabled: true } }
    const snapshot = structuredClone(oldConfig)

    const migrated = migrate(oldConfig)

    expect(migrated).toEqual({ floatingButton: { enabled: true }, pdf: { viewerButton: true } })
    expect(oldConfig).toEqual(snapshot)
    expect(migrate(migrated)).toBe(migrated)
  })

  it("keeps a value already stored", () => {
    const config = { pdf: { viewerButton: false } }
    expect(migrate(config)).toBe(config)
  })

  it("replaces a malformed pdf section", () => {
    expect(migrate({ pdf: "on" })).toEqual({ pdf: { viewerButton: true } })
  })

  it("leaves anything but a config alone", () => {
    expect(migrate(null)).toBeNull()
    expect(migrate([])).toEqual([])
  })
})
