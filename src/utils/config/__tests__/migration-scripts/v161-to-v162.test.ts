import { describe, expect, it } from "vitest"
import { migrate } from "../../migration-scripts/v161-to-v162"

describe("v161-to-v162 migration", () => {
  it("adds manga translation, on, with no site that translates as it opens", () => {
    expect(migrate({ uiLanguage: "auto" })).toEqual({
      uiLanguage: "auto",
      manga: { enabled: true, autoTranslatePatterns: [] },
    })
  })

  it("keeps what a newer page stored ahead of the migration", () => {
    const manga = { enabled: false, autoTranslatePatterns: ["*.reader.example"] }

    expect(migrate({ manga })).toEqual({ manga })
    expect(migrate({ manga: { enabled: false } }).manga).toEqual({
      enabled: false,
      autoTranslatePatterns: [],
    })
  })
})
