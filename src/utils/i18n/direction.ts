import { getLanguageDirection, resolveLanguage } from "@read-frog/definitions"
import { getUiLocale } from "./index"

/** The direction of the interface: that of its language, never the page's. */
export function getUiDirection(): "ltr" | "rtl" {
  const language = resolveLanguage(getUiLocale())
  return language ? getLanguageDirection(language) : "ltr"
}
