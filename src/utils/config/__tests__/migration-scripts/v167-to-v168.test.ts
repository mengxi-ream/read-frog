import { describe, expect, it } from "vitest"
import { configSchema } from "@/types/config/config"
import { DEFAULT_CONFIG } from "@/utils/constants/config"
import { migrate } from "../../migration-scripts/v167-to-v168"

describe("v167-to-v168 migration", () => {
  it("changes nothing: v168 only allows one more gesture for the page", () => {
    const config = {
      pageTranslation: { gestures: { paragraph: "doubleTap", page: "fourFingerTap" } },
    }
    expect(migrate(config)).toBe(config)
  })

  it("accepts the gesture a v168 config can hold", () => {
    const config = structuredClone(DEFAULT_CONFIG)
    config.pageTranslation.gestures.page = "twoFingerDoubleTap"

    const parsed = configSchema.safeParse(migrate(config))

    expect(parsed.data?.pageTranslation.gestures.page).toBe("twoFingerDoubleTap")
  })
})
