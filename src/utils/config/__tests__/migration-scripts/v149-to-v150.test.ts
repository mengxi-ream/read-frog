import { describe, expect, it } from "vitest"
import { migrate } from "../../migration-scripts/v149-to-v150"

describe("v149-to-v150 migration", () => {
  it("adds Chat's image settings with none set, and keeps everything else", () => {
    const config = { uiLanguage: "auto", chat: { providerId: "openai-default" } }

    expect(migrate(config)).toEqual({
      uiLanguage: "auto",
      chat: { providerId: "openai-default", imageInput: {} },
    })
    // The stored config is not changed in place.
    expect(config.chat).not.toHaveProperty("imageInput")
  })

  it("returns a config that already has them, or is not a config, as it is", () => {
    const set = { chat: { providerId: "openai-default", imageInput: { "openai-default": false } } }

    expect(migrate(set)).toBe(set)
    expect(migrate(null)).toBeNull()
  })

  it("replaces image settings that are not a record", () => {
    expect(migrate({ chat: { providerId: "openai-default", imageInput: [] } })).toEqual({
      chat: { providerId: "openai-default", imageInput: {} },
    })
    expect(migrate({})).toEqual({ chat: { imageInput: {} } })
  })
})
