import { defineContentScript } from "#imports"
import { runContentLoader } from "@/utils/content-runtime/loader"
import { takeRequestedParts } from "@/utils/content-runtime/parts"
import { whenFrameIsReadable } from "@/utils/content-runtime/readable-frame"

export default defineContentScript({
  matches: ["*://*/*", "file:///*"],
  async main() {
    const isTopFrame = window === window.top
    const parts = takeRequestedParts(globalThis, isTopFrame)
    // The host part alone is for page translation, which asks for it in every
    // iframe of the page.
    const isForPageTranslation = parts.length === 1 && parts[0] === "host"
    if (!isTopFrame && isForPageTranslation) {
      // Not awaited: the background's executeScript() lasts as long as main(),
      // and most iframes are never readable.
      void whenFrameIsReadable(window).then(() => runContentLoader(parts))
      return
    }
    await runContentLoader(parts)
  },
})
