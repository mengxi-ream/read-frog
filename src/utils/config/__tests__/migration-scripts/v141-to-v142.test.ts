import { describe, expect, it } from "vitest"
import { configSchema } from "@/types/config/config"
import { DEFAULT_CONFIG } from "@/utils/constants/config"
import { migrate } from "../../migration-scripts/v141-to-v142"

describe("v141-to-v142 migration", () => {
  it("enables sidePanel for users who previously enabled beta experience", () => {
    const oldConfig = {
      betaExperience: { enabled: true },
      uiLanguage: "en",
    }
    const snapshot = structuredClone(oldConfig)

    const migrated = migrate(oldConfig)

    expect(migrated).toEqual({
      betaExperience: { sidePanel: true },
      uiLanguage: "en",
    })
    expect(oldConfig).toEqual(snapshot)
    expect(migrate(migrated)).toBe(migrated)
  })

  it("keeps sidePanel off when beta experience was disabled", () => {
    const migrated = migrate({
      betaExperience: { enabled: false },
    })

    expect(migrated).toEqual({
      betaExperience: { sidePanel: false },
    })
    expect(migrate(migrated)).toBe(migrated)
  })

  it("preserves an existing sidePanel value while removing the legacy enabled key", () => {
    expect(
      migrate({
        betaExperience: { enabled: false, sidePanel: true },
      }),
    ).toEqual({
      betaExperience: { sidePanel: true },
    })
  })

  it("handles missing or non-object configs safely", () => {
    expect(migrate({})).toEqual({ betaExperience: { sidePanel: false } })
    expect(migrate(null)).toBeNull()
  })

  it("still parses a pre-v142 config with legacy betaExperience.enabled in UI contexts", () => {
    const legacyConfig = {
      ...structuredClone(DEFAULT_CONFIG),
      betaExperience: { enabled: true },
    }
    const parsed = configSchema.parse(legacyConfig)

    expect(parsed.betaExperience).toEqual({ sidePanel: false })
  })
})
