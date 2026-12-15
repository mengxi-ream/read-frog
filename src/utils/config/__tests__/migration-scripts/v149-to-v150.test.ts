import { describe, expect, it } from "vitest"
import { migrate } from "../../migration-scripts/v149-to-v150"

describe("v149-to-v150 migration", () => {
  it("adds the connected apps, neither connected, and keeps everything else", () => {
    const config = { uiLanguage: "auto", chat: { providerId: "read-frog-ai:gpt-6-luna" } }

    expect(migrate(config)).toEqual({
      uiLanguage: "auto",
      chat: { providerId: "read-frog-ai:gpt-6-luna" },
      connectedApps: {
        anki: { connected: false, url: "http://127.0.0.1:8765" },
        maimemo: {},
      },
    })
    // The stored config is not changed in place.
    expect(config).not.toHaveProperty("connectedApps")
  })

  it("returns a config that has them already, or is not a config, as it is", () => {
    const connected = {
      connectedApps: {
        anki: { connected: true, url: "http://127.0.0.1:9000", secretKey: "k" },
        maimemo: { token: "t" },
      },
    }

    expect(migrate(connected)).toBe(connected)
    expect(migrate(null)).toBeNull()
  })
})
