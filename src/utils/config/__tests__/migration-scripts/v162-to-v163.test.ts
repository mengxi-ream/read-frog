import { describe, expect, it } from "vitest"
import { migrate } from "../../migration-scripts/v162-to-v163"

const START = { enabled: true, buttonsVisible: true, buttonsHiddenPatterns: [] }

describe("v162-to-v163 migration", () => {
  it("adds picture translation, on, with its tool off the column above the frog", () => {
    expect(
      migrate({
        floatingButton: { order: ["translate", "sidePanel"], unpinned: ["difficultWords"] },
      }),
    ).toEqual({
      floatingButton: {
        order: ["translate", "sidePanel"],
        unpinned: ["difficultWords", "imageTranslation"],
      },
      imageTranslation: START,
    })
    // The lists came with a default of their own, and may not be stored yet.
    expect(migrate({ floatingButton: {} }).floatingButton).toEqual({
      unpinned: ["imageTranslation"],
    })
  })

  it("keeps what a newer page stored ahead of the migration", () => {
    const imageTranslation = {
      enabled: false,
      buttonsVisible: false,
      buttonsHiddenPatterns: ["*.shop.example"],
    }
    const pinned = { order: ["imageTranslation", "sidePanel"], unpinned: [] }

    expect(migrate({ imageTranslation, floatingButton: pinned })).toEqual({
      imageTranslation,
      floatingButton: pinned,
    })
    expect(migrate({ imageTranslation: { enabled: false } }).imageTranslation).toEqual({
      ...START,
      enabled: false,
    })
  })

  it("changes nothing when it runs again", () => {
    const once = migrate({ floatingButton: { order: [], unpinned: [] } })
    expect(migrate(once)).toEqual(once)
  })
})
