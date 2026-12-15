import { describe, expect, it } from "vitest"
import { migrate } from "../../migration-scripts/v149-to-v150"

describe("v149-to-v150 migration", () => {
  it("adds no choice for any of Chat's tools, and keeps everything else", () => {
    const config = { uiLanguage: "auto", chat: { providerId: "openai-default" } }

    expect(migrate(config)).toEqual({
      uiLanguage: "auto",
      chat: { providerId: "openai-default", toolPermissions: {} },
    })
    // The stored config is not changed in place.
    expect(config.chat).not.toHaveProperty("toolPermissions")
  })

  it("returns a config that has choices already, or is not a config, as it is", () => {
    const chosen = {
      chat: { providerId: "openai-default", toolPermissions: { delete_notes: "allow" } },
    }

    expect(migrate(chosen)).toBe(chosen)
    expect(migrate(null)).toBeNull()
  })

  it("leaves a config with no Chat part to the schema", () => {
    const config = { uiLanguage: "auto" }

    expect(migrate(config)).toBe(config)
  })
})
