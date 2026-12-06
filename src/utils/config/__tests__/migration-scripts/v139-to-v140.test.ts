import { describe, expect, it } from "vitest"
import { migrate } from "../../migration-scripts/v139-to-v140"

describe("v139-to-v140 migration", () => {
  it("keeps the triple-space trigger and adds the custom shortcut's starting keys", () => {
    const oldConfig = { inputTranslation: { enabled: true, timeThreshold: 450 } }
    const snapshot = structuredClone(oldConfig)

    const migrated = migrate(oldConfig)

    expect(migrated).toEqual({
      inputTranslation: {
        enabled: true,
        timeThreshold: 450,
        hotkey: "tripleSpace",
        shortcut: "Alt+Shift+I",
      },
    })
    expect(oldConfig).toEqual(snapshot)
    expect(migrate(migrated)).toBe(migrated)
  })

  it("keeps values already stored", () => {
    const config = { inputTranslation: { hotkey: "custom", shortcut: "Mod+Shift+K" } }
    expect(migrate(config)).toBe(config)

    expect(migrate({ inputTranslation: { hotkey: "custom" } })).toEqual({
      inputTranslation: { hotkey: "custom", shortcut: "Alt+Shift+I" },
    })
    expect(migrate({ inputTranslation: { shortcut: "" } })).toEqual({
      inputTranslation: { hotkey: "tripleSpace", shortcut: "" },
    })
  })

  it("leaves a config without an input translation section for the schema to fill", () => {
    const config = { floatingButton: { enabled: true } }
    expect(migrate(config)).toBe(config)
  })

  it("leaves anything but a config alone", () => {
    expect(migrate(null)).toBeNull()
    expect(migrate([])).toEqual([])
  })
})
