import { readFile } from "node:fs/promises"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { SUPPORTED_UI_LOCALES } from "@/utils/i18n/locales"
import { formatDaysAgo, formatSignInDate } from "../format"

// i18n is mocked in tests, so the words are read from the locale file of the
// UI language each test sets: its `options.usage.signedInBrowsers` block.
const ui = vi.hoisted(() => ({ words: {} as Record<string, string> }))

vi.mock("@/utils/i18n", () => ({
  i18n: {
    t: (key: string, values: Array<string | number> = []) => {
      const text = ui.words[key.replace("options.usage.signedInBrowsers.", "")] ?? ""
      return text.replace(/\$(\d)/g, (_match, digit: string) => String(values[Number(digit) - 1]))
    },
  },
}))

async function readSignedInBrowserWords(locale: string): Promise<Record<string, string>> {
  const text = await readFile(
    new URL(`../../../../../../locales/${locale}.yml`, import.meta.url),
    "utf8",
  )
  const block = /^ {4}signedInBrowsers:\n((?: {6}.*\n)+)/m.exec(text)?.[1] ?? ""
  return Object.fromEntries(
    [...block.matchAll(/^ {6}(\w+): "?(.*?)"?$/gm)].map(([, key, value]) => [key, value]),
  )
}

describe.each(SUPPORTED_UI_LOCALES)("signed-in browser dates in %s", (locale) => {
  beforeEach(async () => {
    ui.words = await readSignedInBrowserWords(locale)
  })

  it("words the days from the locale file", () => {
    const days = [formatDaysAgo(0), formatDaysAgo(1), formatDaysAgo(3)]

    expect(days).toEqual([ui.words.today, ui.words.yesterday, ui.words.daysAgo?.replace("$1", "3")])
    expect(new Set(days).size).toBe(3)
    expect(days.every(Boolean)).toBe(true)
  })
})

describe("sign-in date", () => {
  afterEach(() => {
    vi.restoreAllMocks()
  })

  /** Intl as in a browser whose own language is `locale`. */
  function useBrowserLocale(locale: string) {
    const DateTimeFormat = Intl.DateTimeFormat
    vi.spyOn(Intl, "DateTimeFormat").mockImplementation(function (locales, options) {
      return new DateTimeFormat(locales ?? locale, options)
    })
  }

  // The UI's "en" stands for every English reader, so the browser gives the
  // order: 8 November reads as 11 August to anyone who writes the day first.
  it.each([
    ["en-US", "11/8/2026"],
    ["en-GB", "08/11/2026"],
    ["de", "8.11.2026"],
    ["ja", "2026/11/8"],
  ])("follows the order of a browser in %s", (locale, written) => {
    useBrowserLocale(locale)

    expect(formatSignInDate(new Date(2026, 10, 8, 12))).toBe(written)
  })

  // Digits are all Chromium writes right for a language it has no date data
  // for; a month name there comes out as "M11".
  it("writes the date in digits only", () => {
    expect(formatSignInDate(new Date(2026, 10, 8, 12))).toMatch(/^[\d\s./-]+$/)
  })
})

// Chromium has no Azerbaijani date data: the browser's own words came out as
// "today | yesterday | -2 d" in an Azerbaijani interface.
it("words the days in Azerbaijani", async () => {
  ui.words = await readSignedInBrowserWords("az")

  expect([formatDaysAgo(0), formatDaysAgo(1), formatDaysAgo(2)]).toEqual([
    "bu gün",
    "dünən",
    "2 gün öncə",
  ])
})
