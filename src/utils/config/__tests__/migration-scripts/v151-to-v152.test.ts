import { describe, expect, it } from "vitest"
import { migrate } from "../../migration-scripts/v151-to-v152"

describe("v151-to-v152 migration", () => {
  it("adds Chat's image settings with none set, and keeps everything else", () => {
    const config = {
      uiLanguage: "auto",
      chat: { providerId: "openai-default", toolPermissions: {}, webAccess: true },
    }

    expect(migrate(config)).toEqual({
      uiLanguage: "auto",
      chat: { providerId: "openai-default", toolPermissions: {}, webAccess: true, imageInput: {} },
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
  })

  it("leaves a config with no Chat part to the schema", () => {
    const config = { uiLanguage: "auto" }

    expect(migrate(config)).toBe(config)
  })
})
