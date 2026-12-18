import { ALL_PROVIDER_TYPES, PROVIDER_INFO } from "@read-frog/providers"
import { describe, expect, it } from "vitest"
import { PROVIDER_ITEMS } from "../providers"

describe("provider items", () => {
  it("adds a logo to every provider's shared info", () => {
    for (const provider of ALL_PROVIDER_TYPES) {
      const info = PROVIDER_INFO[provider]
      expect(PROVIDER_ITEMS[provider]).toEqual(
        expect.objectContaining({
          ...info,
          sponsor: provider === "jalapenocloud" ? undefined : info.sponsor,
          logo: expect.any(Function),
        }),
      )
    }
  })

  it("shows Jalapeno Cloud like any provider, and IF API as the sponsor", () => {
    expect(PROVIDER_ITEMS.jalapenocloud.sponsor).toBeUndefined()
    expect(PROVIDER_ITEMS.ifapi.sponsor).toEqual(PROVIDER_INFO.ifapi.sponsor)
    expect(PROVIDER_ITEMS.ifapi.sponsor?.sponsoring).toBe(true)
  })

  it("uses the original custom provider SVG shape for both custom protocols", () => {
    expect(PROVIDER_ITEMS["openai-compatible"].logo("light")).toContain("custom-provider.svg")
    expect(PROVIDER_ITEMS["openai-compatible"].logo("dark")).toContain("custom-provider.svg")
    expect(PROVIDER_ITEMS["open-responses"].logo("light")).toContain("custom-responses.svg")
    expect(PROVIDER_ITEMS["open-responses"].logo("dark")).toContain("custom-responses.svg")
  })

  it("uses the LobeHub color icon for Azure", () => {
    expect(PROVIDER_ITEMS.azure.logo("light")).toContain("/light/azure-color.webp")
    expect(PROVIDER_ITEMS.azure.logo("dark")).toContain("/dark/azure-color.webp")
  })
})
