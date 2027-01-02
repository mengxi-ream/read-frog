import { afterEach, describe, expect, it, vi } from "vitest"
import { readAndroidBrowserBrand } from "../browser-brand"

afterEach(() => vi.unstubAllGlobals())

function brandOf(platform: string, brands: string[]) {
  vi.stubGlobal("navigator", {
    userAgentData: { platform, brands: brands.map((brand) => ({ brand, version: "158" })) },
  })
  return readAndroidBrowserBrand()
}

describe("readAndroidBrowserBrand", () => {
  it.each([
    [["Not/A)Brand", "Chromium", "Microsoft Edge"], "Microsoft Edge"],
    [["Chromium", " Not A;Brand", "Google Chrome"], "Google Chrome"],
    [["Not_A Brand", "Chromium"], "Chromium"],
    [["Not?A_Brand"], undefined],
    [["Notable Brand", "Chromium"], "Notable Brand"],
  ])("reads %j as %s", (brands, name) => {
    expect(brandOf("Android", brands)).toBe(name)
  })

  it("says nothing on a computer, or where the browser doesn't", () => {
    expect(brandOf("macOS", ["Chromium", "Google Chrome"])).toBeUndefined()
    vi.stubGlobal("navigator", { userAgent: "Mozilla/5.0 (Android 16; Mobile) Firefox/162.0" })
    expect(readAndroidBrowserBrand()).toBeUndefined()
  })
})
