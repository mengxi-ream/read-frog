import { describe, expect, it } from "vitest"
import { migrate } from "../../migration-scripts/v156-to-v157"

describe("v156-to-v157 migration", () => {
  it("gives the side panel its keys", () => {
    const oldConfig = { sidePanel: { enabled: true, followSelection: false } }
    const snapshot = structuredClone(oldConfig)

    const migrated = migrate(oldConfig)

    expect(migrated).toEqual({
      sidePanel: {
        enabled: true,
        followSelection: false,
        shortcut: "Alt+Shift+S",
        translateShortcut: "Alt+Shift+L",
      },
    })
    expect(oldConfig).toEqual(snapshot)
    expect(migrate(migrated)).toBe(migrated)
  })

  it("leaves a key another shortcut has to it, however it is written", () => {
    const migrated = migrate({
      sidePanel: { enabled: true, followSelection: false },
      selectionToolbar: {
        customActions: [{ id: "a", shortcut: "Shift+Alt+s" }],
        builtInActions: { dictionary: { shortcut: "Alt+Shift+D" } },
      },
      inputTranslation: { hotkey: "custom", shortcut: "Option+Shift+L" },
    })

    expect(migrated.sidePanel).toEqual({
      enabled: true,
      followSelection: false,
      shortcut: "",
      translateShortcut: "",
    })
  })

  it("doesn't count a key a shortcut keeps but doesn't listen for", () => {
    const migrated = migrate({
      sidePanel: { enabled: true, followSelection: false },
      pageTranslation: { node: { hotkey: "shift", shortcut: "Alt+Shift+S" } },
      inputTranslation: { hotkey: "triple-space", shortcut: "Alt+Shift+L" },
    })

    expect(migrated.sidePanel.shortcut).toBe("Alt+Shift+S")
    expect(migrated.sidePanel.translateShortcut).toBe("Alt+Shift+L")
  })

  it("keeps a key already there", () => {
    const config = { sidePanel: { shortcut: "", translateShortcut: "Alt+Shift+K" } }

    expect(migrate(config)).toBe(config)
  })

  it("leaves malformed config shapes unchanged", () => {
    expect(migrate(null)).toBeNull()
    expect(migrate([])).toEqual([])
    expect(migrate({})).toEqual({})
    expect(migrate({ sidePanel: null })).toEqual({ sidePanel: null })
    expect(migrate({ sidePanel: [] })).toEqual({ sidePanel: [] })
  })
})
