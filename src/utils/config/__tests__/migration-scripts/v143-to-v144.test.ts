import { describe, expect, it } from "vitest"
import { configSchema } from "@/types/config/config"
import { DEFAULT_CONFIG } from "@/utils/constants/config"
import { migrate } from "../../migration-scripts/v143-to-v144"

describe("v143-to-v144 migration", () => {
  it("adds the theme and the side panel's follow-selection switch at their defaults", () => {
    const oldConfig = { uiLanguage: "en" }
    const snapshot = structuredClone(oldConfig)

    const migrated = migrate(oldConfig)

    expect(migrated).toEqual({
      uiLanguage: "en",
      theme: "system",
      sidePanel: { followSelection: false },
    })
    expect(oldConfig).toEqual(snapshot)
    expect(migrate(migrated)).toBe(migrated)
  })

  it("keeps what a UI context that loaded ahead of the migration already stored", () => {
    expect(migrate({ theme: "dark", sidePanel: { followSelection: true } })).toEqual({
      theme: "dark",
      sidePanel: { followSelection: true },
    })
    expect(migrate({ theme: "dark" })).toEqual({
      theme: "dark",
      sidePanel: { followSelection: false },
    })
    expect(migrate({ sidePanel: { followSelection: true } })).toEqual({
      theme: "system",
      sidePanel: { followSelection: true },
    })
  })

  it("leaves a value that is not a config alone", () => {
    expect(migrate(null)).toBeNull()
    expect(migrate([])).toEqual([])
  })

  it("parses a pre-v144 config as the migration leaves it", () => {
    const { theme: _theme, sidePanel: _sidePanel, ...v143 } = structuredClone(DEFAULT_CONFIG)

    const parsed = configSchema.parse(v143)

    expect(parsed.theme).toBe("system")
    expect(parsed.sidePanel).toEqual({ enabled: true, followSelection: false })
    expect(configSchema.parse(migrate(v143))).toEqual(parsed)
  })
})
