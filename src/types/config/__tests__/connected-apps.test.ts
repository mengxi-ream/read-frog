import { describe, expect, it } from "vitest"
import {
  connectedAppsSchema,
  DEFAULT_ANKI_CONNECT_URL,
  normalizeAnkiConnectUrl,
} from "../connected-apps"

describe("normalizeAnkiConnectUrl", () => {
  it.each([
    ["", DEFAULT_ANKI_CONNECT_URL],
    ["  http://127.0.0.1:8765  ", "http://127.0.0.1:8765"],
    // Without a scheme, these would be a path in the extension and a scheme of their own.
    ["127.0.0.1:8765", "http://127.0.0.1:8765"],
    ["localhost:8765", "http://localhost:8765"],
    ["HTTPS://anki.example.com", "HTTPS://anki.example.com"],
  ])("takes %j as %j", (input, expected) => {
    expect(normalizeAnkiConnectUrl(input)).toBe(expected)
  })

  it.each([
    "http://",
    "file:///tmp/anki",
    "ftp://127.0.0.1:8765",
    "javascript:alert(1)",
    "127.0.0.1:port",
  ])("turns down %j", (input) => {
    expect(normalizeAnkiConnectUrl(input)).toBeNull()
  })
})

describe("connectedAppsSchema", () => {
  it("keeps an http(s) address and turns down any other", () => {
    expect(
      connectedAppsSchema.safeParse({ anki: { connected: true, url: "http://127.0.0.1:8765" } })
        .success,
    ).toBe(true)
    expect(
      connectedAppsSchema.safeParse({ anki: { connected: true, url: "127.0.0.1:8765" } }).success,
    ).toBe(false)
  })
})
