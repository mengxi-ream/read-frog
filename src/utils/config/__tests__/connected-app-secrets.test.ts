import { describe, expect, it } from "vitest"
import { DEFAULT_CONFIG } from "@/utils/constants/config"
import { redactSecrets } from "@/utils/logging/sanitize"
import { getObjectWithoutAPIKeys, hasAPIKey } from "../api"

// The AnkiConnect key is how the reader's own Anki lets Read Frog in: it syncs
// and stays in an export "without API keys", which drops only AI provider
// keys. Diagnostics still hide it. Maimemo's connection is kept with the
// reader's Read Frog account, so no config holds it.
const config = {
  ...DEFAULT_CONFIG,
  providersConfig: [],
  connectedApps: {
    anki: { connected: true, url: "http://127.0.0.1:8765", secretKey: "anki-key" },
  },
}

describe("connected app secrets", () => {
  it("stay in a config exported without API keys", () => {
    expect(getObjectWithoutAPIKeys(config).connectedApps).toEqual(config.connectedApps)
    expect(hasAPIKey(config)).toBe(false)
  })

  it("are hidden from diagnostics", () => {
    const redacted = JSON.stringify(redactSecrets(config.connectedApps))
    expect(redacted).not.toContain("anki-key")
  })

  it("leave Maimemo out of the config, and so out of every export", () => {
    expect(Object.keys(DEFAULT_CONFIG.connectedApps)).toEqual(["anki"])
  })
})
