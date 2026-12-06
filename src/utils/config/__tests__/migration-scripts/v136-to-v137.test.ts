import { describe, expect, it } from "vitest"
import { migrate } from "../../migration-scripts/v136-to-v137"

describe("v136-to-v137 migration", () => {
  it("turns on the cards that introduce features on websites", () => {
    const oldConfig = { pdf: { viewerButton: true } }
    const snapshot = structuredClone(oldConfig)

    const migrated = migrate(oldConfig)

    expect(migrated).toEqual({ pdf: { viewerButton: true }, siteIntros: { enabled: true } })
    expect(oldConfig).toEqual(snapshot)
    expect(migrate(migrated)).toBe(migrated)
  })

  it("keeps a value already stored", () => {
    const config = { siteIntros: { enabled: false } }
    expect(migrate(config)).toBe(config)
  })

  it("replaces a malformed siteIntros section", () => {
    expect(migrate({ siteIntros: "on" })).toEqual({ siteIntros: { enabled: true } })
  })

  it("leaves anything but a config alone", () => {
    expect(migrate(null)).toBeNull()
    expect(migrate([])).toEqual([])
  })
})
