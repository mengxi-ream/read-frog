import { defineContentScript } from "#imports"
import { runContentLoader } from "@/utils/content-runtime/loader"
import { takeRequestedParts } from "@/utils/content-runtime/parts"

export default defineContentScript({
  matches: ["*://*/*", "file:///*"],
  async main() {
    const isTopFrame = window === window.top
    const parts = takeRequestedParts(globalThis, isTopFrame)

    if (!isTopFrame) {
      // Nothing can show in an iframe without a size, and a news page has hundreds
      // of those: trackers, at 0x0 or 1x1. A resize listener would not do, as
      // document.open() removes it.
      const size = window.matchMedia("(min-width: 2px) and (min-height: 2px)")
      if (!size.matches) {
        // Not awaited: the background's executeScript() lasts as long as main().
        size.addEventListener("change", () => void runContentLoader(parts), { once: true })
        return
      }
    }
    await runContentLoader(parts)
  },
})
