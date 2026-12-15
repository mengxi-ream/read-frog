import { describe, expect, it } from "vitest"
import { DEFAULT_CONFIG } from "@/utils/constants/config"
import { redactSecrets } from "@/utils/logging/sanitize"
import { getObjectWithoutAPIKeys, hasAPIKey } from "../api"

// The Maimemo token and the AnkiConnect key are how the reader's own apps let
// Read Frog in: they sync and stay in an export "without API keys", which
// drops only AI provider keys. Diagnostics still hide them.
const config = {
  ...DEFAULT_CONFIG,
  providersConfig: [],
  connectedApps: {
    anki: { connected: true, url: "http://127.0.0.1:8765", secretKey: "anki-key" },
    maimemo: { token: "maimemo-token" },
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
    expect(redacted).not.toContain("maimemo-token")
  })
})
