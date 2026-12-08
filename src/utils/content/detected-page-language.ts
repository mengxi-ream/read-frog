import type { LanguageTag } from "@read-frog/definitions"
import { isSamePageUrl } from "@/utils/url"

interface DetectedPageLanguage {
  url: string
  code: LanguageTag | "und"
}

// The language the content runtime detected for the page this frame shows,
// shared by its parts: page translation reads it, and so does reading aloud.
// Only the top frame detects one (content-runtime/host/runtime.ts).
let detected: DetectedPageLanguage | undefined

export function setDetectedPageLanguage(value: DetectedPageLanguage | undefined) {
  detected = value
}

/** Undefined until the page at `url` has been detected. */
export function getDetectedPageLanguage(url: string): LanguageTag | "und" | undefined {
  return detected?.url === url ? detected.code : undefined
}

/** The language of the page on screen, when it has been detected as one. */
export function getCurrentPageLanguage(): LanguageTag | null {
  // A hash or query change keeps the page, and the runtime detects again
  // only for another page.
  if (!detected || !isSamePageUrl(detected.url, window.location.href)) return null
  return detected.code === "und" ? null : detected.code
}
