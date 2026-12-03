import { i18n } from "@/utils/i18n"

// The words come from the extension's own locale files, not the browser's date
// data: Chromium has none for some UI languages, Azerbaijani among them, and
// there falls back to ICU's root locale, which writes "-2 d" and "M11 8".

/** "today", "yesterday", "3 days ago", in the UI language. */
export function formatDaysAgo(days: number): string {
  if (days === 0) return i18n.t("options.usage.signedInBrowsers.today")
  if (days === 1) return i18n.t("options.usage.signedInBrowsers.yesterday")
  return i18n.t("options.usage.signedInBrowsers.daysAgo", [days])
}

/**
 * "8/11/2026" in a British browser, "11/8/2026" in an American one: the date
 * in digits only, in the browser's own order, like the extension's other
 * dates. The UI language can't give the order: "en" also stands for every
 * English reader and every language without a UI of its own.
 */
export function formatSignInDate(date: Date): string {
  return new Intl.DateTimeFormat(undefined, {
    year: "numeric",
    month: "numeric",
    day: "numeric",
  }).format(date)
}
