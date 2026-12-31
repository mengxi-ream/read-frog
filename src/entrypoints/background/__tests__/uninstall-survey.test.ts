import type { SupportedUiLocale } from "@/utils/i18n/resources"
import { afterEach, describe, expect, it, vi } from "vitest"
import { browser } from "#imports"
import { env } from "@/env"
import { EXTENSION_VERSION } from "@/utils/constants/app"
import { setupUninstallSurvey } from "../uninstall-survey"

const { getUiLocaleMock } = vi.hoisted(() => ({
  getUiLocaleMock: vi.fn<() => SupportedUiLocale>(),
}))

vi.mock("@/utils/i18n", () => ({ getUiLocale: getUiLocaleMock }))

describe("setupUninstallSurvey", () => {
  afterEach(() => {
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
  })

  // The website reads these parameters by name and saves them with the answer.
  it.each([
    { uiLocale: "zh-CN", path: "/zh/survey/uninstall" },
    { uiLocale: "zh-TW", path: "/zh-TW/survey/uninstall" },
    // The website isn't in Azerbaijani.
    { uiLocale: "az", path: "/en/survey/uninstall" },
  ] as const)("opens $path for $uiLocale and says what it ran on", async ({ uiLocale, path }) => {
    getUiLocaleMock.mockReturnValue(uiLocale)
    vi.spyOn(browser.i18n, "getUILanguage").mockReturnValue("fr-CA")
    vi.stubGlobal("navigator", {
      platform: "Win32",
      userAgent:
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/158.0.0.0 Safari/537.36",
    })
    const setUninstallURL = vi
      .spyOn(browser.runtime, "setUninstallURL")
      .mockImplementation(async () => {})

    await setupUninstallSurvey()

    const url = new URL(setUninstallURL.mock.lastCall![0])
    expect(url.origin + url.pathname).toBe(env.WXT_WEBSITE_URL + path)
    expect(Object.fromEntries(url.searchParams)).toEqual({
      from: "uninstall",
      rf_version: EXTENSION_VERSION,
      browser_type: "chrome",
      browser_version: "158.0.0.0",
      os: "Windows",
      ui_lang: "fr-CA",
    })
  })
})
