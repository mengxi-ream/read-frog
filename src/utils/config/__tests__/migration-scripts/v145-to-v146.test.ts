import { describe, expect, it } from "vitest"
import { migrate } from "../../migration-scripts/v145-to-v146"

describe("v145-to-v146 migration", () => {
  it("adds the model Chat runs on, and keeps everything else", () => {
    const config = { uiLanguage: "auto", sidePanel: { followSelection: true } }

    expect(migrate(config)).toEqual({
      uiLanguage: "auto",
      sidePanel: { followSelection: true },
      chat: { providerId: "read-frog-ai:claude-haiku-5-5" },
    })
    // The stored config is not changed in place.
    expect(config).not.toHaveProperty("chat")
  })

  it("returns a config that already names a model, or is not a config, as it is", () => {
    const chosen = { chat: { providerId: "openai-default" } }

    expect(migrate(chosen)).toBe(chosen)
    expect(migrate(null)).toBeNull()
  })

  it("replaces a model that is not a provider id", () => {
    expect(migrate({ chat: { providerId: "" } })).toEqual({
      chat: { providerId: "read-frog-ai:claude-haiku-5-5" },
    })
    expect(migrate({ chat: "haiku" })).toEqual({
      chat: { providerId: "read-frog-ai:claude-haiku-5-5" },
    })
  })
})
