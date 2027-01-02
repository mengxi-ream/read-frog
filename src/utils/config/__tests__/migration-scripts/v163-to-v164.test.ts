import { describe, expect, it } from "vitest"
import { migrate } from "../../migration-scripts/v163-to-v164"

const MANGA = { enabled: false, autoTranslatePatterns: ["*.reader.example"] }

describe("v163-to-v164 migration", () => {
  it("adds the key for the originals, once", () => {
    const oldConfig = { manga: MANGA }
    const migrated = migrate(oldConfig)

    expect(migrated).toEqual({ manga: { ...MANGA, originalShortcut: "Alt+W" } })
    expect(oldConfig).toEqual({ manga: MANGA })
    expect(migrate(migrated)).toBe(migrated)
  })

  it.each([
    ["an action", { selectionToolbar: { customActions: [{ id: "a", shortcut: "alt+w" }] } }],
    ["the side panel", { sidePanel: { translateShortcut: "Option+W" } }],
    ["hover translation", { pageTranslation: { node: { hotkey: "custom", shortcut: "Alt+W" } } }],
  ])("leaves the key to %s where the reader put it there", (_, config) => {
    expect(migrate({ ...config, manga: MANGA }).manga.originalShortcut).toBe("")
  })

  it("doesn't count a key a shortcut keeps but doesn't listen for", () => {
    const pageTranslation = { node: { hotkey: "shift", shortcut: "Alt+W" } }
    expect(migrate({ pageTranslation, manga: MANGA }).manga.originalShortcut).toBe("Alt+W")
  })

  it("keeps a key already there, and leaves malformed shapes unchanged", () => {
    for (const config of [{ manga: { originalShortcut: "" } }, null, [], {}, { manga: null }]) {
      expect(migrate(config)).toBe(config)
    }
  })
})
