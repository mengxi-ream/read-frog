import { describe, expect, it } from "vitest"
import { migrate } from "../../migration-scripts/v134-to-v135"

describe("v134-to-v135 migration", () => {
  it("shows the floating button and the selection toolbar", () => {
    const oldConfig = {
      floatingButton: { enabled: true, position: 0.5 },
      selectionToolbar: { enabled: true, opacity: 100 },
    }
    const snapshot = structuredClone(oldConfig)

    const migrated = migrate(oldConfig)

    expect(migrated).toEqual({
      floatingButton: { enabled: true, position: 0.5, visible: true },
      selectionToolbar: { enabled: true, opacity: 100, visible: true },
    })
    expect(oldConfig).toEqual(snapshot)
    expect(migrate(migrated)).toBe(migrated)
  })

  it("leaves a control switched off as a feature off", () => {
    const migrated = migrate({
      floatingButton: { enabled: false },
      selectionToolbar: { enabled: false },
    })

    expect(migrated.floatingButton).toEqual({ enabled: false, visible: true })
    expect(migrated.selectionToolbar).toEqual({ enabled: false, visible: true })
  })

  it("keeps a value already stored", () => {
    const config = {
      floatingButton: { enabled: true, visible: false },
      selectionToolbar: { enabled: true, visible: false },
    }
    expect(migrate(config)).toBe(config)
  })

  it("leaves a config without the controls to the schema", () => {
    const config = { translate: {} }
    expect(migrate(config)).toBe(config)
    expect(migrate(null)).toBeNull()
  })
})
