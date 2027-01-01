import type { SelectionRangeSnapshot } from "../utils"
import { useCallback, useEffect, useState } from "react"
import { PageHighlight } from "@/utils/page-highlight"
import { isPhoneOrTabletBrowser } from "@/utils/side-panel"
import { clearPageSelection } from "../clear-page-selection"
import { toLiveRange } from "../utils"

/**
 * The selection a window is open for, on a phone. The page's own selection has to go, or the
 * system would draw its handles and menu over the window: its text is painted instead, for as long
 * as the window is open, and `lookedUpRange` is where it is.
 *
 * `kind` keeps the two kinds of window apart: as one takes over from the other, the new text is
 * painted before the old window closes and takes its own away.
 */
export function useLookedUpText(kind: "action" | "translation", isOpen: boolean) {
  const [highlight] = useState(
    () =>
      new PageHighlight(
        `read-frog-looked-up-${kind}`,
        "color-mix(in srgb, Highlight 40%, transparent)",
      ),
  )
  const [lookedUpRange, setLookedUpRange] = useState<Range | null>(null)

  /** As the window opens, or takes the next selection. */
  const takeSelection = useCallback(
    (ranges: SelectionRangeSnapshot[]) => {
      if (!isPhoneOrTabletBrowser()) return
      let range: Range | null = null
      try {
        if (ranges[0]) range = toLiveRange(ranges[0])
      } catch {
        // Its text has left the page since.
      }
      setLookedUpRange(range)
      clearPageSelection()
      if (range) highlight.paint(range)
      else highlight.clear()
    },
    [highlight],
  )

  useEffect(() => {
    if (!isOpen) return undefined
    return () => {
      highlight.clear()
      setLookedUpRange(null)
    }
  }, [highlight, isOpen])

  return { takeSelection, lookedUpRange }
}
