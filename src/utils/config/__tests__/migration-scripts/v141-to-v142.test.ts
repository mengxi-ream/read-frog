import { describe, expect, it } from "vitest"
import { configSchema } from "@/types/config/config"
import { buildAllBetaFeaturesConfig } from "@/utils/beta-features"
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

  // The side panel, the one feature of the beta then, left the beta in v154 and is on for
  // everyone: the legacy switch says nothing about the beta features there are now.
  it("parses a pre-v142 config's legacy betaExperience.enabled as every beta feature off", () => {
    for (const enabled of [true, false]) {
      const legacyConfig = {
        ...structuredClone(DEFAULT_CONFIG),
        betaExperience: { enabled },
      }

      expect(configSchema.parse(legacyConfig).betaExperience).toEqual(
        buildAllBetaFeaturesConfig(false),
      )
    }
  })

  it("parses a missing betaExperience as every beta feature off", () => {
    const { betaExperience: _betaExperience, ...withoutBeta } = structuredClone(DEFAULT_CONFIG)

    expect(configSchema.parse(withoutBeta).betaExperience).toEqual(
      buildAllBetaFeaturesConfig(false),
    )
  })
})
