import { describe, expect, it } from "vitest"
import { configSchema } from "@/types/config/config"
import { DEFAULT_CONFIG } from "@/utils/constants/config"
import { migrate } from "../../migration-scripts/v153-to-v154"

function v153({ beta, clickAction }: { beta: boolean; clickAction: "panel" | "translate" }) {
  return {
    uiLanguage: "auto",
    floatingButton: { enabled: true, clickAction, locked: false },
    betaExperience: { sidePanel: beta, cloudSync: true, toolkit: false },
    pdf: { viewerButton: false },
    sidePanel: { followSelection: true },
  }
}

describe("v153-to-v154 migration", () => {
  it("turns the side panel and File Translation on, and drops the side panel's beta switch", () => {
    for (const beta of [true, false]) {
      expect(migrate(v153({ beta, clickAction: "translate" }))).toEqual({
        uiLanguage: "auto",
        floatingButton: { enabled: true, clickAction: "translate", locked: false },
        betaExperience: { cloudSync: true, toolkit: false },
        pdf: { viewerButton: false },
        sidePanel: { enabled: true, followSelection: true },
        fileTranslation: { enabled: true },
      })
    }
  })

  it("keeps a frog that translated on a click translating", () => {
    const config = v153({ beta: false, clickAction: "panel" })

    expect(migrate(config).floatingButton.clickAction).toBe("translate")
    // The stored config is not changed in place.
    expect(config.floatingButton.clickAction).toBe("panel")
  })

  it("keeps a frog that opened the side panel opening it", () => {
    expect(migrate(v153({ beta: true, clickAction: "panel" })).floatingButton.clickAction).toBe(
      "panel",
    )
  })

  it("keeps switches a newer page stored ahead of the migration", () => {
    const config = {
      ...v153({ beta: false, clickAction: "translate" }),
      sidePanel: { enabled: false, followSelection: false },
      fileTranslation: { enabled: false },
    }

    const migrated = migrate(config)
    expect(migrated.sidePanel).toEqual({ enabled: false, followSelection: false })
    expect(migrated.fileTranslation).toEqual({ enabled: false })
  })

  it("keeps the beta's answer in a config read before the migration and written back", () => {
    // The guide page reads the config, waits, then writes `{ ...config, language }`.
    for (const beta of [true, false]) {
      const stored = structuredClone(DEFAULT_CONFIG) as any
      stored.betaExperience = { sidePanel: beta, cloudSync: false, toolkit: false }
      stored.floatingButton.clickAction = "panel"
      const readBeforeMigration = configSchema.parse(stored)
      const writtenBack = { ...readBeforeMigration, language: { ...readBeforeMigration.language } }

      expect(migrate(writtenBack).floatingButton.clickAction).toBe(beta ? "panel" : "translate")
    }
  })

  it("returns what is not a config as it is", () => {
    expect(migrate(null)).toBeNull()
    expect(migrate("config")).toBe("config")
  })
})
