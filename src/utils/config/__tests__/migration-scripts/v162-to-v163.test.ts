import { describe, expect, it } from "vitest"
import { migrate } from "../../migration-scripts/v162-to-v163"

describe("v162-to-v163 migration", () => {
  it("adds the gestures, on, and leaves the computer's hotkey as it is", () => {
    const node = { enabled: false, hotkey: "control" }

    expect(migrate({ uiLanguage: "auto", pageTranslation: { node } })).toEqual({
      uiLanguage: "auto",
      pageTranslation: {
        node,
        gestures: { paragraph: "twoFingerTap", page: "fourFingerTap" },
      },
    })
  })

  it("keeps what a newer page stored ahead of the migration", () => {
    expect(
      migrate({ pageTranslation: { gestures: { paragraph: "none" } } }).pageTranslation.gestures,
    ).toEqual({ paragraph: "none", page: "fourFingerTap" })
  })
})
